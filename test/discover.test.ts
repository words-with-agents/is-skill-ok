import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vite-plus/test";
import { agents } from "../src/agents.ts";
import { runCase } from "../src/run.ts";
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
  expect(() => discoverSkill(home, [], home)).toThrow("explicit skill folder");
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
  await expect(readProjectEvals(folder)).rejects.toThrow("single directory name");
  await expect(readProjectEvals(discovered.folder, discovered.project)).rejects.toThrow(
    "single directory name",
  );
});

test.runIf(process.platform !== "win32")(
  "rejects linked external references before launching",
  async () => {
    const { home, cwd, skill } = workspace();
    const folder = skill(join(cwd, "skills/example"));
    mkdirSync(join(folder, "references"));
    writeFileSync(join(home, "private"), "private");
    symlinkSync(join(home, "private"), join(folder, "references/example"));
    const item = { id: "test", prompt: "hello", expected: "skip" as const };
    const agent = {
      ...agents.codex,
      launch: async () => {
        throw new Error("unexpected launch");
      },
    };
    await expect(
      runCase(agent, { dir: folder, skill: "example", cases: [item] }, item, 1, {
        project: cwd,
        timeoutMs: 1000,
      }),
    ).rejects.toThrow("outside the project");
  },
);

test.runIf(process.platform !== "win32")("recognizes an aliased home boundary", () => {
  const { home, cwd, skill } = workspace();
  skill(join(home, ".agents/skills/global"));
  const alias = join(home, "alias");
  symlinkSync(home, alias);
  expect(() => discoverSkill(cwd, [], alias)).toThrow("Pass a folder");
  expect(() => discoverSkill(alias, [], home)).toThrow("explicit skill folder");
});

test.runIf(process.platform !== "win32")("discovers a linked project skill only once", () => {
  const { home, cwd, skill } = workspace();
  const folder = skill(join(cwd, "library/example"));
  const root = join(cwd, "skills");
  mkdirSync(root);
  symlinkSync(folder, join(root, "first"));
  symlinkSync(folder, join(root, "second"));
  symlinkSync(skill(join(home, "outside")), join(root, "outside"));
  symlinkSync(skill(join(cwd, "node_modules/vendor")), join(root, "vendor"));
  symlinkSync("missing", join(root, "broken"));
  symlinkSync("loop", join(root, "loop"));
  expect(discoverSkill(cwd, ["codex"], home)).toEqual({ folder, project: cwd });
});

test.runIf(process.platform !== "win32")("keeps separate eval folders sharing a skill file", () => {
  const { home, cwd, skill } = workspace();
  const folder = skill(join(cwd, "skills/first"));
  const other = join(cwd, "skills/second");
  mkdirSync(other);
  symlinkSync(join(folder, "SKILL.md"), join(other, "SKILL.md"));
  expect(() => discoverSkill(cwd, ["codex"], home)).toThrow(
    /skills\/first --agents codex\nnpx is-skill-ok skills\/second --agents codex/,
  );
});

test.runIf(process.platform !== "win32")("follows a linked root only inside another root", () => {
  const { home, cwd, skill } = workspace();
  skill(join(cwd, "library/example"));
  skill(join(cwd, ".hidden/skills/example"));
  symlinkSync(join(cwd, "library"), join(cwd, "skills"));
  symlinkSync(join(cwd, ".hidden"), join(cwd, "linked"));
  symlinkSync(cwd, join(cwd, "cycle"));
  expect(() => discoverSkill(cwd, ["codex"], home)).toThrow("Pass a folder");
  mkdirSync(join(cwd, ".claude"));
  symlinkSync(join(cwd, "library"), join(cwd, ".claude/skills"));
  const folder = join(cwd, ".claude/skills/example");
  expect(discoverSkill(cwd, ["codex"], home)).toEqual({ folder, project: cwd });
});
