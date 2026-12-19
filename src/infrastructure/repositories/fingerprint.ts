import { isMissingFile } from "../utils/missing-file";
import { lstat, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gitText, splitNullSeparated } from "./git";

export async function fingerprintWorktree(
  path: string,
  excluded: string[] = [],
  sourceCommit?: string,
): Promise<string> {
  const base = sourceCommit ?? (await gitText(path, ["rev-parse", "HEAD"]));
  const original = splitNullSeparated(
    await gitText(path, ["ls-tree", "-r", "--name-only", "-z", base]),
  );
  const tracked = splitNullSeparated(await gitText(path, ["ls-files", "-z"]));
  const untracked = splitNullSeparated(
    await gitText(path, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ).filter((currentPath) => !excluded.includes(currentPath));
  const hash = createHash("sha256");
  hash.update(base);

  for (const file of [
    ...new Set([...original, ...tracked, ...untracked]),
  ].sort()) {
    hash.update(JSON.stringify(file));

    try {
      const info = await lstat(join(path, file));
      hash.update(JSON.stringify([info.mode & 0o111, info.isSymbolicLink()]));
      if (info.isSymbolicLink()) hash.update(await readlink(join(path, file)));
      else if (info.isFile()) hash.update(await readFile(join(path, file)));
      else hash.update("directory");
    } catch (error) {
      if (!isMissingFile(error)) throw error;
      hash.update("deleted");
    }
  }

  return hash.digest("hex");
}
