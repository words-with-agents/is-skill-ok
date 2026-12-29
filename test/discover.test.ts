import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vite-plus/test";
import { discoverSkill } from "../src/discover.ts";
import { readProjectEvals } from "../src/evals.ts";

function workspace() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "discovery-")));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "work");
  mkdirSync(cwd);
  function skill(folder: string) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "# Test");
    return folder;
  }
  return { home, cwd, skill };
}

test("discovery stops before global skills and finds the README layout", () => {
  const { home, cwd, skill } = workspace();
  skill(join(home, ".claude/skills/global"));
  expect(() => discoverSkill(cwd, [], home)).toThrow("Pass a folder");
  const folder = skill(join(cwd, "skills/pit-stop"));
  expect(discoverSkill(cwd, [], home)).toEqual({ folder, project: cwd });
  skill(join(cwd, ".agents/skills/another"));
  expect(() => discoverSkill(cwd, [], home)).toThrow(
    /claude auth login[\s\S]*skills\/pit-stop --agents claude-code/,
  );
});

test
  .runIf(process.platform !== "win32")
  .each(["evals", "evals/sample/prompt.md", "evals/triggers.yaml", "SKILL.md"])(
  "blocks external %s in automatic runs",
  async (file) => {
    const { home, cwd, skill } = workspace();
    const folder = skill(join(cwd, "skills/example"));
    const outside = join(home, "external");
    if (file === "evals") mkdirSync(outside);
    else writeFileSync(outside, "skip: [hello]");
    mkdirSync(join(folder, "evals/sample"), { recursive: true });
    rmSync(join(folder, file), { recursive: true, force: true });
    symlinkSync(outside, join(folder, file));
    const discovered = discoverSkill(folder, [], home);
    await expect(readProjectEvals(discovered.folder, discovered.project)).rejects.toThrow(
      "outside the project",
    );
  },
);

test("automatic runs keep skill copies under the agent project", async () => {
  const { home, cwd, skill } = workspace();
  const folder = skill(join(cwd, ".agents/skills/example"));
  mkdirSync(join(folder, "evals"));
  writeFileSync(join(folder, "evals/triggers.yaml"), "skip: [hello]");
  const discovered = discoverSkill(cwd, ["codex"], home);
  expect((await readProjectEvals(discovered.folder, discovered.project)).cases).toHaveLength(1);
  writeFileSync(join(folder, "SKILL.md"), "---\nname: ../../other\n---\n");
  await expect(readProjectEvals(discovered.folder, discovered.project)).rejects.toThrow(
    "single directory name",
  );
});
