import { test, expect } from "vitest";
import { cp, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveBundle } from "../../src/infrastructure/context/skills";
import { aiStages } from "../../src/domain/contracts";
test("copied runtime skills need no installed plugin roots on another machine", async () => {
  const root = await mkdtemp(join(tmpdir(), "portable-skills-"));

  try {
    await cp("skills", join(root, "skills"), { recursive: true });
    await cp("AGENTS.md", join(root, "AGENTS.md"));
    await cp("agents", join(root, "agents"), { recursive: true });
    const repo = join(root, "repo");
    await mkdir(repo);
    await writeFile(join(repo, "AGENTS.md"), "Target repo convention");

    for (const stage of aiStages) {
      const bundle = await resolveBundle(stage, repo, [], false, root);
      expect(
        bundle.files.some((file) =>
          file.content.includes("Target repo convention"),
        ),
      ).toBe(true);
      const skillFiles = bundle.files.filter((file) =>
        file.id.startsWith("skill:"),
      );
      if (stage !== "discover") expect(skillFiles.length).toBeGreaterThan(0);

      for (const skillFile of skillFiles) {
        expect(skillFile.path).toContain(join(root, "skills"));
        expect(skillFile.path).not.toContain(".codex/plugins");
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
