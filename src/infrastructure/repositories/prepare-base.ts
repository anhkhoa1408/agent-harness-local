import { isMissingFile } from "../utils/missing-file";
import { contained } from "../utils/contained-path";
import { RepositoriesErrorCode } from "./constants/repositories-error-code";
import { readFile, writeFile, mkdir, lstat, readlink } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Repository, Task } from "../../domain/contracts";
import { gitText, splitNullSeparated } from "./git";

import { fingerprintWorktree } from "./fingerprint";

// Durable state in <worktrees>/<taskId>.prepare.json; lets a crashed prepare resume.
type PrepareState = {
  source: string;
  baseCommit: string;
  before: string;
  conflicts?: string[];
  untouchedHash?: string;
  index?: string;
  sourceCommit?: string;
  resolvedFingerprint?: string;
};

async function untouched(path: string, conflicts: string[]) {
  const files = new Set(
    splitNullSeparated(
      await gitText(path, [
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
      ]),
    ),
  );
  const hash = createHash("sha256");

  for (const file of [...files]
    .sort()
    .filter((file) => !conflicts.includes(file))) {
    hash.update(JSON.stringify(file));

    try {
      const full = await contained(path, file);
      const info = await lstat(full);
      hash.update(String(info.mode));
      hash.update(
        info.isSymbolicLink() ? await readlink(full) : await readFile(full),
      );
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      hash.update("deleted");
    }
  }

  return hash.digest("hex");
}

async function readPrepareState(statePath: string) {
  try {
    return JSON.parse(await readFile(statePath, "utf8")) as PrepareState;
  } catch (error) {
    if (!isMissingFile(error)) throw error;

    return undefined;
  }
}

async function pendingMergeHead(path: string) {
  try {
    return await gitText(path, ["rev-parse", "--verify", "MERGE_HEAD"]);
  } catch {
    // No merge in progress: fast-forward, clean merge or nothing started.
    return null;
  }
}

// Starts the merge of the base commit; returns MERGE_HEAD if the merge stopped on conflicts.
async function startBaseMerge(
  path: string,
  state: PrepareState,
  signal: AbortSignal,
) {
  if (await gitText(path, ["status", "--porcelain"]))
    throw new Error(RepositoriesErrorCode.PREPARE_DIRTY_WORKTREE);

  try {
    await gitText(path, ["merge", "--no-edit", state.baseCommit], signal);
  } catch (error) {
    if (!(await gitText(path, ["diff", "--name-only", "--diff-filter=U"])))
      throw error;
  }

  return pendingMergeHead(path);
}

// Lets the agent resolve conflicts, then checks it touched nothing else and
// left no conflict markers. Records the resolved fingerprint for resume.
async function resolveConflicts(
  path: string,
  state: PrepareState & { conflicts: string[] },
  resolve: ((files: string[]) => Promise<void>) | undefined,
  signal: AbortSignal,
  save: () => Promise<void>,
) {
  if (state.conflicts.length) {
    if (!resolve)
      throw new Error(RepositoriesErrorCode.PREPARE_CONFLICTS_NEED_RESOLUTION);
    await resolve(state.conflicts);
  }

  signal.throwIfAborted();

  if (
    (await untouched(path, state.conflicts)) !== state.untouchedHash ||
    (await gitText(path, ["ls-files", "--stage", "-z"])) !== state.index ||
    (await gitText(path, ["rev-parse", "HEAD"])) !== state.before
  )
    throw new Error(RepositoriesErrorCode.CONFLICT_SCOPE_CHANGED);

  for (const file of state.conflicts) {
    try {
      const text = await readFile(await contained(path, file), "utf8");

      if (/^(?:<{7}|={7}|>{7})(?: |$)/m.test(text))
        throw new Error(RepositoriesErrorCode.CONFLICT_MARKERS_REMAINING);
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }
  }

  state.resolvedFingerprint = await fingerprintWorktree(path, [], state.source);
  await save();
}

async function commitResolvedMerge(
  path: string,
  conflicts: string[],
  signal: AbortSignal,
) {
  if (
    splitNullSeparated(await gitText(path, ["diff", "--name-only", "-z"])).some(
      (file) => !conflicts.includes(file),
    )
  )
    throw new Error(RepositoriesErrorCode.CONFLICT_SCOPE_CHANGED);
  signal.throwIfAborted();

  if (conflicts.length) await gitText(path, ["add", "--", ...conflicts]);

  if (await gitText(path, ["diff", "--name-only", "--diff-filter=U"]))
    throw new Error(RepositoriesErrorCode.PREPARE_CONFLICTS_UNRESOLVED);
  await gitText(path, ["commit", "--no-edit"], signal);
}

export async function synchronizeBase(
  repo: Repository,
  task: Task,
  path: string,
  root: string,
  signal: AbortSignal,
  resolve?: (files: string[]) => Promise<void>,
): Promise<{ sourceCommit: string; baseCommit: string }> {
  signal.throwIfAborted();

  if ((await gitText(path, ["branch", "--show-current"])) !== task.branch)
    throw new Error(RepositoriesErrorCode.WORKTREE_COLLISION);

  if (!repo.remote)
    return { sourceCommit: task.sourceCommit, baseCommit: task.sourceCommit };
  await mkdir(root, { recursive: true });
  const statePath = join(root, `${task.id}.prepare.json`);
  let state = await readPrepareState(statePath);
  const save = () =>
    writeFile(statePath, JSON.stringify(state), { mode: 0o600 });

  if (state?.sourceCommit && state.source === task.sourceCommit) {
    if ((await gitText(path, ["rev-parse", "HEAD"])) !== state.sourceCommit)
      throw new Error(RepositoriesErrorCode.PREPARE_HEAD_CHANGED);

    return { sourceCommit: state.sourceCommit, baseCommit: state.baseCommit };
  }

  if (!state || state.source !== task.sourceCommit) {
    if (state && !state.sourceCommit)
      throw new Error(RepositoriesErrorCode.PREPARE_SOURCE_CHANGED);
    await gitText(
      repo.root,
      [
        "fetch",
        "--no-tags",
        "--",
        repo.remote,
        `+refs/heads/${repo.baseBranch}:refs/remotes/${repo.remote}/${repo.baseBranch}`,
      ],
      signal,
    );
    const baseCommit = await gitText(repo.root, [
      "rev-parse",
      "--verify",
      `refs/remotes/${repo.remote}/${repo.baseBranch}^{commit}`,
    ]);
    const before = await gitText(path, ["rev-parse", "HEAD"]);
    const included =
      (await gitText(path, ["merge-base", before, baseCommit])) === baseCommit;

    if (included) return { sourceCommit: task.sourceCommit, baseCommit };

    if (await gitText(path, ["status", "--porcelain"]))
      throw new Error(RepositoriesErrorCode.PREPARE_DIRTY_WORKTREE);
    state = { source: task.sourceCommit, baseCommit, before };
    await save();
  }

  const head = await gitText(path, ["rev-parse", "HEAD"]);

  if (
    (await gitText(path, ["merge-base", head, state.baseCommit])) ===
    state.baseCommit
  ) {
    // Reconcile a merge completed before the durable result was saved.
    state.sourceCommit = head;
    await save();

    return { sourceCommit: head, baseCommit: state.baseCommit };
  }

  if (head !== state.before)
    throw new Error(RepositoriesErrorCode.PREPARE_HEAD_CHANGED);
  const mergeHead =
    (await pendingMergeHead(path)) ??
    (await startBaseMerge(path, state, signal));

  if (mergeHead) {
    if (mergeHead !== state.baseCommit)
      throw new Error(RepositoriesErrorCode.PREPARE_MERGE_COLLISION);
    state.conflicts ??= splitNullSeparated(
      await gitText(path, ["diff", "--name-only", "--diff-filter=U", "-z"]),
    );
    state.untouchedHash ??= await untouched(path, state.conflicts);
    state.index ??= await gitText(path, ["ls-files", "--stage", "-z"]);
    await save();

    if ((await untouched(path, state.conflicts)) !== state.untouchedHash)
      throw new Error(RepositoriesErrorCode.CONFLICT_SCOPE_CHANGED);

    if (state.resolvedFingerprint) {
      if (
        (await fingerprintWorktree(path, [], state.source)) !==
        state.resolvedFingerprint
      )
        throw new Error(RepositoriesErrorCode.CONFLICT_RESOLUTION_CHANGED);
    } else
      await resolveConflicts(
        path,
        state as PrepareState & { conflicts: string[] },
        resolve,
        signal,
        save,
      );

    await commitResolvedMerge(path, state.conflicts, signal);
  }

  state.sourceCommit = await gitText(path, ["rev-parse", "HEAD"]);
  await gitText(path, [
    "merge-base",
    "--is-ancestor",
    state.baseCommit,
    state.sourceCommit,
  ]);
  await save();

  return { sourceCommit: state.sourceCommit, baseCommit: state.baseCommit };
}
