import { test, expect } from "vitest";
import {
  writeFile,
  readFile,
  mkdir,
  symlink,
  mkdtemp,
  rm,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createTempRepo } from "../support/temp-repo";
import { taskFixture, planFixture } from "../support/task-fixture";
import { inspectRepository } from "../../src/infrastructure/repositories/inspect";
import { prepareWorktree } from "../../src/infrastructure/repositories/worktree";
import { fingerprintWorktree } from "../../src/infrastructure/repositories/fingerprint";
import { gitText } from "../../src/infrastructure/repositories/git";
test("fingerprint survives staging and committing a deletion or rename", async () => {
  const repository = await createTempRepo({
    "old.js": "original",
    "gone.js": "delete",
  });

  try {
    const base = await gitText(repository.root, ["rev-parse", "HEAD"]);
    await rm(join(repository.root, "gone.js"));
    await rm(join(repository.root, "old.js"));
    await writeFile(join(repository.root, "new.js"), "original");
    const before = await fingerprintWorktree(repository.root, [], base);
    await gitText(repository.root, ["add", "-A"]);
    expect(await fingerprintWorktree(repository.root, [], base)).toBe(before);
    await gitText(repository.root, ["commit", "-m", "rename and delete"]);
    expect(await fingerprintWorktree(repository.root, [], base)).toBe(before);
  } finally {
    await repository.dispose();
  }
});
import { runProcess } from "../../src/infrastructure/execution/process";
import { runChecks } from "../../src/bootstrap/verification";
test("isolates dirty source, retries same worktree, fingerprints untracked and ignored tracked files", async () => {
  const repository = await createTempRepo({
      "app.js": "original",
      ".gitignore": "build/\n",
    }),
    dir = await mkdtemp(join(tmpdir(), "worktrees"));

  try {
    const repo = await inspectRepository(repository.root, "main", null);
    await writeFile(join(repository.root, "app.js"), "dirty");
    const task = taskFixture({ sourceCommit: repo.head });
    const path = await prepareWorktree(repo, task, dir);
    expect(await prepareWorktree(repo, task, dir)).toBe(path);
    expect(await readFile(join(path, "app.js"), "utf8")).toBe("original");
    const hash = await fingerprintWorktree(path);
    await mkdir(join(path, "build"));
    await writeFile(join(path, "build/out"), "generated");
    expect(await fingerprintWorktree(path)).toBe(hash);
    await writeFile(join(path, "new.js"), "new");
    expect(await fingerprintWorktree(path)).not.toBe(hash);
    await writeFile(join(path, ".gitignore"), "build/\napp.js\n");
    const before = await fingerprintWorktree(path);
    await writeFile(join(path, "app.js"), "changed ignored tracked");
    expect(await fingerprintWorktree(path)).not.toBe(before);
    await symlink("/etc", join(path, "escape"));
    await expect(
      runProcess(
        { ...planFixture().checks[0], cwd: "escape" },
        path,
        join(dir, "logs"),
        new AbortController().signal,
      ),
    ).rejects.toThrow("path_outside_root");
  } finally {
    await repository.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
test("argv spaces survive and abort terminates process group; legacy test never runs", async () => {
  const repository = await createTempRepo({
      "feature.test.cjs":
        "const {test}=require('node:test'); test('feature',()=>{});",
      "legacy.test.cjs": "throw Error('legacy fails')",
    }),
    dir = await mkdtemp(join(tmpdir(), "logs"));

  try {
    const spec = planFixture().checks[0];
    const result = await runProcess(
      {
        ...spec,
        executable: process.execPath,
        args: ["-e", "console.log(process.argv[1])", "two words"],
      },
      repository.root,
      dir,
      new AbortController().signal,
    );
    expect((await readFile(result.stdoutPath, "utf8")).trim()).toBe(
      "two words",
    );
    const stop = new AbortController();
    const pending = runProcess(
      {
        ...spec,
        executable: process.execPath,
        args: ["-e", "setInterval(()=>{},1000)"],
      },
      repository.root,
      dir,
      stop.signal,
    );
    setTimeout(() => stop.abort(), 80);
    expect((await pending).exitCode).toBeNull();
    const checks = await runChecks(
      taskFixture({
        worktree: repository.root,
        sourceCommit: await gitText(repository.root, ["rev-parse", "HEAD"]),
      }),
      planFixture({
        checks: [
          {
            ...spec,
            executable: process.execPath,
            args: ["--test", "--test-reporter=tap", "feature.test.cjs"],
          },
        ],
      }),
      new AbortController().signal,
      dir,
    );
    expect(checks[0].status).toBe("passed");
    expect(checks).toHaveLength(1);
  } finally {
    await repository.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("each feature owns a different worktree while retries preserve its edits", async () => {
  const fixture = await createTempRepo({ "app.js": "original" });
  const dir = await mkdtemp(join(tmpdir(), "feature-worktrees-"));

  try {
    const repo = await inspectRepository(fixture.root, "main", null);
    const currentFixture = taskFixture({
      id: "feature-a",
      branch: "codex/feature-a",
      sourceCommit: repo.head,
    });
    const eachFixture = taskFixture({
      id: "feature-b",
      branch: "codex/feature-b",
      sourceCommit: repo.head,
    });
    const first = await prepareWorktree(repo, currentFixture, dir);
    const second = await prepareWorktree(repo, eachFixture, dir);
    expect(first).not.toBe(second);
    await writeFile(join(first, "app.js"), "feature A");
    expect(await prepareWorktree(repo, currentFixture, dir)).toBe(first);
    expect(await readFile(join(first, "app.js"), "utf8")).toBe("feature A");
    expect(await readFile(join(second, "app.js"), "utf8")).toBe("original");
    expect(await readFile(join(fixture.root, "app.js"), "utf8")).toBe(
      "original",
    );
  } finally {
    await fixture.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
