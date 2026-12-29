import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

test.each([
  [["--json"], "Usage: is-skill-ok"],
  [["--agent", "codex"], "Unknown option '--agent'"],
  [["--jobs"], "Option '--jobs"],
  [["first-skill", "second-skill"], "second-skill"],
] as const)("rejects invalid arguments before reading any skill: %j", (args, problem) => {
  const result = spawnSync(process.execPath, ["dist/cli.mjs", ...args], { encoding: "utf8" });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain(problem);
  expect(result.stderr).not.toContain("    at ");
});

test("bare invocation asks which workspace skill to check", () => {
  const cwd = mkdtempSync(join(tmpdir(), "is-skill-ok-"));
  try {
    writeFileSync(join(cwd, "package.json"), "{}");
    const folders = ["packages/app/.agents/skills/alpha", "packages/web/.agents/skills/beta"];
    for (const folder of [
      ...folders,
      "node_modules/pkg/.agents/skills/ignored",
      ".git/.agents/skills/ignored",
    ]) {
      mkdirSync(join(cwd, folder), { recursive: true });
      writeFileSync(join(cwd, folder, "SKILL.md"), "# Test skill");
    }
    const cli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [cli], { cwd, encoding: "utf8" });
    expect(result.status).toBe(1);
    const commands = result.stderr.trim().split(/\r?\n/).slice(1);
    expect(commands).toHaveLength(folders.length);
    for (const [index, folder] of folders.entries())
      expect(commands[index]).toContain(`npx is-skill-ok ${folder}`);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});

test.runIf(process.platform !== "win32")(
  "bare invocation announces the eval before the first result",
  () => {
    const home = mkdtempSync(join(tmpdir(), "is-skill-ok-"));
    const cwd = join(home, "project");
    try {
      const skill = join(cwd, ".agents/skills/sample");
      const bin = join(cwd, "bin");
      mkdirSync(join(skill, "evals"), { recursive: true });
      mkdirSync(bin);
      const git = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      symlinkSync(resolve(git), join(bin, "git"));
      writeFileSync(join(skill, "SKILL.md"), "# Test skill");
      writeFileSync(join(skill, "evals/triggers.yaml"), "skip: [Say hello]\n");
      writeFileSync(join(bin, "claude"), "#!/bin/sh\nprintf '%s\\n' '{\"type\":\"result\"}'\n", {
        mode: 0o755,
      });

      const cli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
      const result = spawnSync(process.execPath, [cli], {
        cwd,
        encoding: "utf8",
        env: { ...process.env, HOME: home, PATH: bin },
      });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(result.stdout.split("\n")[0]).toBe("Checking sample with 1 prompt on Claude Code.");
      expect(result.stdout).toContain("Say hello");
    } finally {
      rmSync(home, { force: true, recursive: true });
    }
  },
);
