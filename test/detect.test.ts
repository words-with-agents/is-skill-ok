import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import {
  antigravitySkills,
  claudeCodeSkills,
  codexSkills,
  type SkillDetector,
} from "../src/detect.ts";

// Real runs of pit-stop's evals: one should-trigger prompt (stopped at the first hit) and one should-not prompt.
function loaded(detector: SkillDetector, fixture: string): string[] {
  const lines = readFileSync(new URL(`fixtures/${fixture}.jsonl`, import.meta.url), "utf8").split(
    "\n",
  );
  return lines.filter(Boolean).flatMap((line) => detector(JSON.parse(line)));
}

describe.each([
  ["claude-code", claudeCodeSkills],
  ["codex", codexSkills],
  ["antigravity", antigravitySkills],
] as const)("%s", (agent, detector) => {
  test("finds the skill in a session that loaded it", () => {
    expect(new Set(loaded(detector, `${agent}-trigger`))).toEqual(new Set(["pit-stop"]));
  });

  test("finds nothing in a session that did not", () => {
    expect(loaded(detector, `${agent}-skip`)).toEqual([]);
  });

  test("ignores events of other agents", () => {
    const others = ["claude-code", "codex", "antigravity"].filter((other) => other !== agent);
    for (const other of others) expect(loaded(detector, `${other}-trigger`)).toEqual([]);
  });
});

test("Claude Code: another skill is reported under its own name", () => {
  const event = {
    type: "assistant",
    message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "code-review" } }] },
  };
  expect(claudeCodeSkills(event)).toEqual(["code-review"]);
});

test("Codex: a command that reads another file of the skill folder is not a load", () => {
  const event = {
    type: "item.started",
    item: {
      type: "command_execution",
      command: "/bin/bash -lc 'cat .agents/skills/pit-stop/references/loadsheet.md'",
    },
  };
  expect(codexSkills(event)).toEqual([]);
});

test("Antigravity: a step that views another skill's SKILL.md names that skill", () => {
  const event = {
    event: "step_update",
    step_update: {
      step_type: "tool",
      tool_name: "view_file",
      tool_info: { parameters: { AbsolutePath: "/w/.agents/skills/other/SKILL.md" } },
    },
  };
  expect(antigravitySkills(event)).toEqual(["other"]);
});

test("Codex: ignore backups and keep the real skill in a compound command", () => {
  const event = {
    type: "item.started",
    item: {
      type: "command_execution",
      command: "cat pit-stop/SKILL.md.bak; cat other/SKILL.md|head",
    },
  };
  expect(codexSkills(event)).toEqual(["other"]);
});

test("Antigravity: a backup next to SKILL.md does not load the skill", () => {
  const event = {
    event: "step_update",
    step_update: {
      step_type: "tool",
      tool_info: { parameters: { AbsolutePath: "/w/.agents/skills/pit-stop/SKILL.md~" } },
    },
  };
  expect(antigravitySkills(event)).toEqual([]);
});
