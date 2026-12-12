import { isMissingFile } from "../utils/missing-file";
import { RepositoriesErrorCode } from "./constants/repositories-error-code";
import { mkdir, writeFile, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Repository, Task } from "../../domain/contracts";
import { gitText } from "./git";

export async function prepareWorktree(
  repo: Repository,
  task: Task,
  root: string,
): Promise<string> {
  await mkdir(root, { recursive: true });
  root = await realpath(root);
  const path = join(root, task.id);
  const intentPath = join(root, `${task.id}.intent.json`);
  const intent = {
    taskId: task.id,
    repository: repo.root,
    sourceCommit: task.sourceCommit,
    branch: task.branch,
    path,
  };

  try {
    const old = JSON.parse(await readFile(intentPath, "utf8"));
    if (
      old.taskId !== intent.taskId ||
      old.repository !== intent.repository ||
      old.branch !== intent.branch ||
      old.path !== intent.path
    )
      throw new Error(RepositoriesErrorCode.WORKTREE_COLLISION);
    await gitText(repo.root, [
      "merge-base",
      "--is-ancestor",
      old.sourceCommit,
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
      existing.includes(`worktree ${path}\n`) ||
      existing.includes(`branch refs/heads/${task.branch}\n`)
    )
      throw new Error(RepositoriesErrorCode.WORKTREE_COLLISION);
    await writeFile(intentPath, JSON.stringify(intent), {
      flag: "wx",
      mode: 0o600,
    });
  }

  const listing = await gitText(repo.root, ["worktree", "list", "--porcelain"]);
  const record = listing
    .split("\n\n")
    .find((x) => x.split("\n")[0] === `worktree ${path}`);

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
