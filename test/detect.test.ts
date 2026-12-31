import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import {
  antigravityConnection,
  antigravitySkills,
  claudeCodeConnection,
  claudeCodeSkills,
  codexConnection,
  codexSkills,
  type ConnectionDetector,
  type SkillDetector,
} from "../src/detect.ts";

// Real runs of pit-stop's evals: one should-trigger prompt (stopped at the first hit) and one should-not prompt.
function events(fixture: string): unknown[] {
  const text = readFileSync(new URL(`fixtures/${fixture}.jsonl`, import.meta.url), "utf8");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function loaded(detector: SkillDetector, fixture: string): string[] {
  return events(fixture).flatMap((event) => detector(event));
}

function connection(detector: ConnectionDetector, fixture: string): Set<string> {
  return new Set(events(fixture).flatMap((event) => detector(event) ?? []));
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

// The offline logs are real runs behind a proxy that refuses every connection.
test.each([
  ["claude-code", claudeCodeConnection],
  ["codex", codexConnection],
] as const)("%s: tells a lost connection from a working one", (agent, detector) => {
  expect(connection(detector, `${agent}-offline`)).toEqual(new Set(["lost"]));
  expect(connection(detector, `${agent}-trigger`)).toEqual(new Set(["ok"]));
  expect(connection(detector, `${agent}-skip`)).toEqual(new Set(["ok"]));
});

test("Antigravity: a login prompt is a lost connection until the stream starts", () => {
  expect(antigravityConnection("Authentication required. Please visit the URL to log in:")).toBe(
    "lost",
  );
  expect(connection(antigravityConnection, "antigravity-skip")).toEqual(new Set(["ok"]));
});

test("Claude Code: a retry after an HTTP error is not a lost connection", () => {
  const event = { type: "system", subtype: "api_retry", attempt: 1, error_status: 529 };
  expect(claudeCodeConnection(event)).toBe("ok");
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

test.each(["AbsolutePath", "Path"])("Antigravity: %s names the exact skill file", (key) => {
  function read(file: string) {
    return antigravitySkills({
      event: "step_update",
      step_update: {
        step_type: "tool",
        tool_info: { parameters: { [key]: `/w/.agents/skills/pit-stop/${file}` } },
      },
    });
  }

  expect(read("SKILL.md")).toEqual(["pit-stop"]);
  expect(read("SKILL.md~")).toEqual([]);
  expect(read("SKILL.md (copy)")).toEqual([]);
});
