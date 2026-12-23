import { spawnSync } from "node:child_process";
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
