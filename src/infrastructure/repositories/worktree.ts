import { isMissingFile } from "../utils/missing-file";
import { RepositoriesErrorCode } from "./constants/repositories-error-code";
import { mkdir, writeFile, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Repository, Task } from "../../domain/contracts";
import { gitText } from "./git";

type WorktreeIntent = {
  taskId: string;
  repository: string;
  sourceCommit: string;
  branch: string;
  path: string;
};

// The intent file reserves <root>/<taskId> for one task and branch. A retry may
// reuse it only for the same task, repository, branch and a descendant source.
async function claimWorktreeIntent(
  repo: Repository,
  task: Task,
  intentPath: string,
  intent: WorktreeIntent,
) {
  try {
    const previous = JSON.parse(
      await readFile(intentPath, "utf8"),
    ) as WorktreeIntent;

    if (
      previous.taskId !== intent.taskId ||
      previous.repository !== intent.repository ||
      previous.branch !== intent.branch ||
      previous.path !== intent.path
    )
      throw new Error(RepositoriesErrorCode.WORKTREE_COLLISION);
    await gitText(repo.root, [
      "merge-base",
      "--is-ancestor",
      previous.sourceCommit,
      task.sourceCommit,
    ]);
  } catch (error) {
    if (!isMissingFile(error)) throw error;
    const existing = await gitText(repo.root, [
      "worktree",
      "list",
      "--porcelain",
    ]);

    if (
      existing.includes(`worktree ${intent.path}\n`) ||
      existing.includes(`branch refs/heads/${task.branch}\n`)
    )
      throw new Error(RepositoriesErrorCode.WORKTREE_COLLISION);
    await writeFile(intentPath, JSON.stringify(intent), {
      flag: "wx",
      mode: 0o600,
    });
  }
}

// Porcelain record of the worktree at `path`, if git already has one.
async function findWorktreeRecord(repositoryRoot: string, path: string) {
  const listing = await gitText(repositoryRoot, [
    "worktree",
    "list",
    "--porcelain",
  ]);

  return listing
    .split("\n\n")
    .find((record) => record.split("\n")[0] === `worktree ${path}`);
}

export async function prepareWorktree(
  repo: Repository,
  task: Task,
  root: string,
): Promise<string> {
  await mkdir(root, { recursive: true });
  root = await realpath(root);
  const path = join(root, task.id);
  await claimWorktreeIntent(repo, task, join(root, `${task.id}.intent.json`), {
    taskId: task.id,
    repository: repo.root,
    sourceCommit: task.sourceCommit,
    branch: task.branch,
    path,
  });
  const record = await findWorktreeRecord(repo.root, path);

  if (record) {
    if (!record.includes(`branch refs/heads/${task.branch}`))
      throw new Error(RepositoriesErrorCode.WORKTREE_COLLISION);
    await gitText(path, [
      "merge-base",
      "--is-ancestor",
      task.sourceCommit,
      "HEAD",
    ]);

    return path;
  }

  await gitText(repo.root, [
    "rev-parse",
    "--verify",
    `${task.sourceCommit}^{commit}`,
  ]);
  await gitText(repo.root, [
    "worktree",
    "add",
    "-b",
    task.branch,
    path,
    task.sourceCommit,
  ]);

  return path;
}
