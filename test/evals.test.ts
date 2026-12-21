import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test } from "vite-plus/test";
import { agents, type Agent } from "../src/agents.ts";
import { readSkillEvals } from "../src/evals.ts";
import { runCase, runEvals } from "../src/run.ts";

async function skill(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "is-skill-ok-test-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

const skillFile =
  "---\nname: pit-stop\ndescription: Use when the user wants to tune their agents.\n---\n\n# Pit stop\n";

test("reads triggers.yaml and the claude plugin eval cases that grade the Skill tool", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml":
      "trigger:\n  - why does my agent spend so many tokens?\nskip:\n  - what is the capital of Australia?\n",
    "evals/loads/prompt.md":
      "---\nmax_turns: 3\nallowed_tools: [Read, Skill]\n---\n\nset up my skills on the new laptop\n",
    "evals/loads/graders/skill.md": "---\ntype: tool_used\ntool: Skill\n---\n",
    "evals/stays-out/prompt.md":
      "---\nmax_turns: 3\nallowed_tools: [Skill]\n---\n\nreverse a linked list\n",
    "evals/stays-out/graders/no-skill.md":
      "---\ntype: tool_used\ntool: Skill\nmin: 0\nmax: 0\narm: both\n---\n",
    // The `claude plugin eval init --bare` template: an outcome case, not a trigger case.
    "evals/x/prompt.md":
      "---\nmax_turns: 10\nallowed_tools: [Read, Glob, Grep, Skill]\n---\n\nTODO: describe what the agent should do\n",
    "evals/x/graders/criteria.md": "---\ntype: llm\nweight: 1\n---\n\nTODO\n",
  });
  expect(await readSkillEvals(dir)).toEqual({
    skill: "pit-stop",
    dir,
    cases: [
      {
        id: "triggers.yaml:trigger:1",
        prompt: "why does my agent spend so many tokens?",
        expected: "trigger",
      },
      { id: "triggers.yaml:skip:1", prompt: "what is the capital of Australia?", expected: "skip" },
      { id: "loads", prompt: "set up my skills on the new laptop", expected: "trigger" },
      { id: "stays-out", prompt: "reverse a linked list", expected: "skip" },
    ],
  });
});

test("reports a prompt read failure even when triggers.yaml provides other cases", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]",
    "evals/loads/prompt.md/nested": "",
  });
  await expect(readSkillEvals(dir)).rejects.toMatchObject({ code: "EISDIR" });
});

test("reports a graders file instead of silently skipping the case", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]",
    "evals/loads/prompt.md": "Use the skill",
    "evals/loads/graders": "",
  });
  await expect(readSkillEvals(dir)).rejects.toMatchObject({ code: "ENOTDIR" });
});

test("takes the skill's name from the folder when SKILL.md has none", async () => {
  const dir = await skill({
    "SKILL.md": "# No frontmatter\n",
    "evals/triggers.yaml": "trigger:\n  - hi\n",
  });
  expect((await readSkillEvals(dir)).skill).toBe(dir.split("/").at(-1));
});

test("keeps a multi-line prompt whole", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml":
      "skip:\n  - |-\n    add a healthcheck to this Dockerfile: FROM node:22\n    CMD node server.js\n",
  });
  expect((await readSkillEvals(dir)).cases[0]?.prompt).toBe(
    "add a healthcheck to this Dockerfile: FROM node:22\nCMD node server.js",
  );
});

test("rejects a triggers.yaml list that is not prompts", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "trigger: one prompt\n",
  });
  await expect(readSkillEvals(dir)).rejects.toThrow("`trigger` must be a list of prompts");
});

test("says how to add cases when evals/ has none", async () => {
  const dir = await skill({ "SKILL.md": skillFile });
  await expect(readSkillEvals(dir)).rejects.toThrow("has no trigger cases");
});

test("needs a SKILL.md", async () => {
  const dir = await skill({ "evals/triggers.yaml": "trigger:\n  - hi\n" });
  await expect(readSkillEvals(dir)).rejects.toThrow("has no SKILL.md");
});

test("copies skill references next to evals but leaves out the test cases", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]",
    "evals.md": "Evaluation guide",
    "evals-extra/reference.md": "Reference",
  });
  const evals = await readSkillEvals(dir);
  const agent: Agent = {
    ...agents.codex,
    async launch({ work }) {
      const copy = join(work, this.skillsDir, evals.skill);
      expect((await readdir(copy, { recursive: true })).sort()).toEqual([
        "SKILL.md",
        "evals-extra",
        join("evals-extra", "reference.md"),
        "evals.md",
      ]);
      return { command: process.execPath, args: ["-e", 'console.log("{}")'], env: {} };
    },
  };
  await runCase(agent, evals, evals.cases[0]!, 1, { timeoutMs: 5000 });
});

test("keeps each prompt's log when a folder and a YAML case share a filename", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]",
    "evals/triggers.yaml-skip-1/prompt.md": "goodbye",
    "evals/triggers.yaml-skip-1/graders/skill.md":
      "---\ntype: tool_used\ntool: Skill\nmax: 0\n---\n",
  });
  const agent: Agent = {
    ...agents.codex,
    async launch({ prompt }) {
      return {
        command: process.execPath,
        args: ["-e", "console.log(JSON.stringify(process.argv[1]))", prompt],
        env: {},
      };
    },
  };
  const evals = await readSkillEvals(dir);
  const options = { timeoutMs: 5000, logDir: join(dir, "evals", "logs") };
  const results = await runEvals(evals, { ...options, agents: [agent], runs: 1, jobs: 2 });
  expect(results).toHaveLength(2);
  const copies = await Promise.all(
    evals.cases.map((item) => runCase(agent, evals, { ...item }, 2, options)),
  );
  for (const result of [...results, ...copies]) {
    expect(await readFile(result.log!, "utf8")).toBe(JSON.stringify(result.case.prompt) + "\n");
  }
});

test("logging needs the original case when two entries have identical fields", async () => {
  const dir = await skill({ "SKILL.md": skillFile, "evals/triggers.yaml": "skip: [hello]" });
  const evals = await readSkillEvals(dir);
  const item = evals.cases[0]!;
  evals.cases.push({ ...item });
  let launches = 0;
  const agent: Agent = {
    ...agents.codex,
    async launch() {
      return { command: process.execPath, args: ["-e", `console.log(${++launches})`], env: {} };
    },
  };
  const options = { logDir: join(dir, "evals", "logs"), timeoutMs: 5000 };
  const first = await runCase(agent, evals, item, 1, options);
  const second = await runCase(agent, evals, evals.cases[1]!, 1, options);
  expect(await readFile(first.log!, "utf8")).toBe("1\n");
  expect(await readFile(second.log!, "utf8")).toBe("2\n");
  await expect(runCase(agent, evals, { ...item }, 1, options)).rejects.toThrow("original case");
  await expect(runCase(agent, evals, { ...item, prompt: "other" }, 1, options)).rejects.toThrow(
    "Logging requires a case from the supplied evals.",
  );
  expect(launches).toBe(2);
});

test("detects and logs a final stdout event without a trailing newline", async () => {
  const dir = await skill({ "SKILL.md": skillFile, "evals/triggers.yaml": "trigger: [tune]\n" });
  const evals = await readSkillEvals(dir);
  const event = JSON.stringify({
    type: "item.started",
    item: { type: "command_execution", command: "cat .agents/skills/pit-stop/SKILL.md" },
  });
  const agent: Agent = {
    ...agents.codex,
    async launch() {
      return {
        command: process.execPath,
        args: ["-e", "process.stdout.write(process.argv[1])", event],
        env: {},
      };
    },
  };
  const result = await runCase(agent, evals, evals.cases[0]!, 1, {
    timeoutMs: 5000,
    logDir: join(dir, "evals", "logs"),
  });
  expect(result.hit).toBe(true);
  expect(result.pass).toBe(true);
  expect(result.loaded).toEqual(["pit-stop"]);
  expect(result.error).toBeUndefined();
  expect(await readFile(result.log!, "utf8")).toBe(`${event}\n`);
});

test("reports a timed-out skip run as an error even after startup events", async () => {
  const dir = await skill({ "SKILL.md": skillFile, "evals/triggers.yaml": "skip: [hello]\n" });
  const evals = await readSkillEvals(dir);
  const agent: Agent = {
    ...agents.codex,
    async launch() {
      return {
        command: process.execPath,
        args: [
          "-e",
          'console.log(JSON.stringify({ type: "thread.started" })); setInterval(() => {}, 1000)',
        ],
        env: {},
      };
    },
  };
  const result = await runCase(agent, evals, evals.cases[0]!, 1, {
    timeoutMs: 1000,
    logDir: join(dir, "evals", "logs"),
  });
  expect(result.hit).toBe(false);
  expect(result.pass).toBe(false);
  expect(await readFile(result.log!, "utf8")).toBe('{"type":"thread.started"}\n');
  expect(result.error).toMatch(/timed out/i);
});

test("logs an unterminated diagnostic without counting it as a successful skip", async () => {
  const dir = await skill({ "SKILL.md": skillFile, "evals/triggers.yaml": "skip: [hello]\n" });
  const evals = await readSkillEvals(dir);
  const agent: Agent = {
    ...agents.codex,
    async launch() {
      return {
        command: process.execPath,
        args: ["-e", 'process.stdout.write("login required"); process.exitCode = 1'],
        env: {},
      };
    },
  };
  const result = await runCase(agent, evals, evals.cases[0]!, 1, {
    timeoutMs: 5000,
    logDir: join(dir, "evals", "logs"),
  });
  expect(result.pass).toBe(false);
  expect(result.error).toMatch(/no JSON events/i);
  expect(await readFile(result.log!, "utf8")).toBe("login required\n");
});
