import { readFileSync } from "node:fs";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { agents, type Agent } from "../src/agents.ts";
import { readSkillEvals } from "../src/evals.ts";
import { type CaseResult, runCase, runEvals, score } from "../src/run.ts";

async function skill(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "is-skill-ok-run-test-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    // Cleanup should leave the path missing. Other access failures are unexpected.
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    return false;
  }
}

const skillFile =
  "---\nname: pit-stop\ndescription: Use when the user wants to tune their agents.\n---\n\n# Pit stop\n";

test("runCase initializes git, forwards default or override model, and removes its temp root", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]\n",
  });
  const evals = await readSkillEvals(dir);
  const seen: Array<{
    root: string;
    hasGit: boolean;
    hasHome: boolean;
    model: string | undefined;
  }> = [];

  const agent: Agent = {
    ...agents.codex,
    defaultModel: "default-test-model",
    async launch({ work, home, model }) {
      seen.push({
        root: dirname(work),
        hasGit: await exists(join(work, ".git")),
        hasHome: await exists(home),
        model,
      });
      return {
        command: process.execPath,
        args: ["-e", 'console.log(JSON.stringify({ type: "thread.started" }))'],
        env: {},
      };
    },
  };

  const first = await runCase(agent, evals, evals.cases[0]!, 1, { timeoutMs: 5000 });
  const second = await runCase(agent, evals, evals.cases[0]!, 2, {
    timeoutMs: 5000,
    model: "override-model",
  });

  expect(first.pass).toBe(true);
  expect(second.pass).toBe(true);
  expect(seen).toHaveLength(2);
  expect(seen[0]).toMatchObject({
    hasGit: true,
    hasHome: true,
    model: "default-test-model",
  });
  expect(seen[1]?.model).toBe("override-model");
  expect(await exists(seen[0]!.root)).toBe(false);
  expect(await exists(seen[1]!.root)).toBe(false);

  let failedRoot = "";
  const broken: Agent = {
    ...agents.codex,
    async launch({ work }) {
      failedRoot = dirname(work);
      throw new Error("launch failed");
    },
  };
  await expect(runCase(broken, evals, evals.cases[0]!, 1, { timeoutMs: 5000 })).rejects.toThrow(
    "launch failed",
  );
  expect(failedRoot).not.toBe("");
  expect(await exists(failedRoot)).toBe(false);
});

test("runCase stops early on target skill hit across chunked stdout and distinguishes other skills", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "trigger: [tune]\nskip: [hello]\n",
  });
  const evals = await readSkillEvals(dir);
  const triggerCase = evals.cases[0]!;
  const skipCase = evals.cases[1]!;

  const hitEvent = JSON.stringify({
    type: "item.started",
    item: { type: "command_execution", command: "cat .agents/skills/pit-stop/SKILL.md" },
  });
  const otherEvent = hitEvent.replace("pit-stop", "other-skill");
  const half = Math.floor(hitEvent.length / 2);

  const hangingOnHit: Agent = {
    ...agents.codex,
    async launch() {
      return {
        command: process.execPath,
        args: [
          "-e",
          [
            "console.log(process.argv[3]);",
            "process.stdout.write(process.argv[1]);",
            "setTimeout(() => process.stdout.write(process.argv[2] + '\\n'), 15);",
            "setInterval(() => {}, 1000);",
          ].join(" "),
          hitEvent.slice(0, half),
          hitEvent.slice(half),
          otherEvent,
        ],
        env: {},
      };
    },
  };

  const triggerHit = await runCase(hangingOnHit, evals, triggerCase, 1, { timeoutMs: 10_000 });
  expect(triggerHit).toMatchObject({
    hit: true,
    pass: true,
    loaded: ["other-skill", "pit-stop"],
  });
  expect(triggerHit.error).toBeUndefined();

  const skipHit = await runCase(hangingOnHit, evals, skipCase, 1, { timeoutMs: 10_000 });
  expect(skipHit).toMatchObject({
    hit: true,
    pass: false,
    loaded: ["other-skill", "pit-stop"],
  });
  expect(skipHit.error).toBeUndefined();

  const otherSkill: Agent = {
    ...agents.codex,
    async launch() {
      return {
        command: process.execPath,
        args: ["-e", "console.log(process.argv[1]);", otherEvent],
        env: {},
      };
    },
  };

  const triggerMiss = await runCase(otherSkill, evals, triggerCase, 1, { timeoutMs: 5000 });
  expect(triggerMiss).toMatchObject({ hit: false, pass: false, loaded: ["other-skill"] });
  expect(triggerMiss.error).toBeUndefined();

  const skipMiss = await runCase(otherSkill, evals, skipCase, 1, { timeoutMs: 5000 });
  expect(skipMiss).toMatchObject({ hit: false, pass: true, loaded: ["other-skill"] });
  expect(skipMiss.error).toBeUndefined();
});

test("runCase surfaces the last three stderr lines when a run exits without JSON events", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]\n",
  });
  const evals = await readSkillEvals(dir);
  const agent: Agent = {
    ...agents.codex,
    async launch() {
      return {
        command: process.execPath,
        args: [
          "-e",
          'process.stderr.write("line 1\\nline 2\\nline 3\\nline 4\\nline 5\\n"); process.exitCode = 2;',
        ],
        env: {},
      };
    },
  };

  const result = await runCase(agent, evals, evals.cases[0]!, 1, { timeoutMs: 5000 });
  expect(result.hit).toBe(false);
  expect(result.pass).toBe(false);
  expect(result.error).toBe("line 3\nline 4\nline 5");
});

test("runEvals enforces jobs concurrency, isolates per-case errors, and streams onResult", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "trigger: [tune]\nskip: [hello]\n",
  });
  const evals = await readSkillEvals(dir);

  let active = 0;
  let maxActive = 0;
  const bothStarted = Promise.withResolvers<void>();

  function makeAgent(id: "codex" | "claude-code"): Agent {
    return {
      ...agents[id],
      async launch({ prompt }) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (active === 2) bothStarted.resolve();
        await bothStarted.promise;
        if (id === "claude-code" && prompt === "tune") {
          throw new Error("simulated launch failure");
        }
        return {
          command: process.execPath,
          args: ["-e", 'console.log(JSON.stringify({ type: "thread.started" }))'],
          env: {},
        };
      },
    };
  }

  const streamed: CaseResult[] = [];
  const results = await runEvals(evals, {
    agents: [makeAgent("codex"), makeAgent("claude-code")],
    runs: 2,
    jobs: 2,
    timeoutMs: 5000,
    onResult: (result) => {
      active -= 1;
      streamed.push(result);
    },
  });

  expect(maxActive).toBe(2);
  expect(results).toHaveLength(8);
  expect(streamed).toEqual(results);

  const failures = results.filter((result) => result.error === "simulated launch failure");
  expect(failures).toHaveLength(2);
  expect(failures.map((result) => result.run).sort((a, b) => a - b)).toEqual([1, 2]);
  expect(
    failures.every((result) => !result.hit && !result.pass && result.loaded.length === 0),
  ).toBe(true);

  const codexSkips = results.filter(
    (result) => result.agent === "codex" && result.case.expected === "skip",
  );
  expect(codexSkips).toHaveLength(2);
  expect(codexSkips.every((result) => result.pass && !result.error)).toBe(true);
});

test("score tallies trigger, skip, and error counts per agent without cross-agent leakage", () => {
  const triggerCase = { id: "t1", prompt: "tune", expected: "trigger" as const };
  const skipCase = { id: "s1", prompt: "hello", expected: "skip" as const };
  const results: CaseResult[] = [
    { agent: "codex", case: triggerCase, run: 1, loaded: ["pit-stop"], hit: true, pass: true },
    { agent: "codex", case: triggerCase, run: 2, loaded: [], hit: false, pass: false },
    { agent: "codex", case: skipCase, run: 1, loaded: [], hit: false, pass: true },
    { agent: "codex", case: skipCase, run: 2, loaded: ["pit-stop"], hit: true, pass: false },
    {
      agent: "codex",
      case: skipCase,
      run: 3,
      loaded: [],
      hit: false,
      pass: false,
      error: "Codex timed out after 10s.",
    },
    {
      agent: "claude-code",
      case: triggerCase,
      run: 1,
      loaded: ["pit-stop"],
      hit: true,
      pass: true,
    },
    {
      agent: "claude-code",
      case: skipCase,
      run: 1,
      loaded: [],
      hit: false,
      pass: false,
      error: "login required",
    },
  ];

  expect(score(results, "codex")).toEqual({
    agent: "codex",
    trigger: { passed: 1, total: 2 },
    skip: { passed: 1, total: 3 },
    errors: 1,
  });
  expect(score(results, "claude-code")).toEqual({
    agent: "claude-code",
    trigger: { passed: 1, total: 1 },
    skip: { passed: 0, total: 1 },
    errors: 1,
  });
  expect(score(results, "antigravity-cli")).toEqual({
    agent: "antigravity-cli",
    trigger: { passed: 0, total: 0 },
    skip: { passed: 0, total: 0 },
    errors: 0,
  });
});

const lost = '{"type":"error","message":"Reconnecting... waiting for network (Connection failed)"}';
const hit =
  '{"type":"item.started","item":{"type":"command_execution","command":"cat pit-stop/SKILL.md"}}';
const reply = '{"type":"item.completed","item":{"type":"agent_message","text":"Hi"}}';

function printing(outputs: string[][], hang = true): Agent {
  let launches = 0;
  return {
    ...agents.codex,
    async launch() {
      const lines = outputs[launches++] ?? [];
      return {
        command: process.execPath,
        args: [
          "-e",
          `for (const line of ${JSON.stringify(lines)}) console.log(line);${hang ? "setInterval(() => {}, 1000);" : ""}`,
        ],
        env: {},
      };
    },
  };
}

async function skips(count: number) {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": `skip: [${Array.from({ length: count }, (_, i) => `hello ${i}`).join(", ")}]\n`,
  });
  return readSkillEvals(dir);
}

test("runEvals reports an offline agent and stops its next runs at their first lost connection", async () => {
  const schedule = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (callback: () => void, ms: number) =>
    schedule(callback, ms === 30_000 ? 10 : ms),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const agent = printing([[lost], [lost, reply], [lost, reply]]);
  const results = await runEvals(await skips(3), {
    agents: [agent],
    runs: 1,
    jobs: 1,
    timeoutMs: 20_000,
  });
  expect(results.map((result) => [result.pass, result.error])).toEqual(
    Array.from({ length: 3 }, () => [
      false,
      "Codex got no answer from its API. Check the connection, its sign-in and its usage limit, then run it again.",
    ]),
  );
});

test("runCase stops an agent that waits for a browser login on stderr", async () => {
  const wait = `process.stderr.write("Authentication ");
setTimeout(() => process.stderr.write("required. Please visit the URL to log in:"), 100);
setTimeout(() => {}, 20_000);`;
  const agent: Agent = {
    ...agents["antigravity-cli"],
    launch: async () => ({ command: process.execPath, args: ["-e", wait], env: {} }),
  };
  const offline = new Set([agent.id]);
  const evals = await skips(1);
  const result = await runCase(agent, evals, evals.cases[0]!, 1, { timeoutMs: 15_000 }, offline);
  expect(result.pass).toBe(false);
  expect(result.error).toContain("got no answer from its API");
});

test("runEvals keeps a run whose connection comes back, and later runs recover after an outage", async () => {
  const agent = printing(
    [[lost, reply, lost, reply], [lost, lost, lost], [hit], [lost, reply]],
    false,
  );
  const results = await runEvals(await skips(4), {
    agents: [agent],
    runs: 1,
    jobs: 1,
    timeoutMs: 20_000,
  });
  expect(results.map((result) => result.pass)).toEqual([true, false, false, true]);
  expect(results.map((result) => Boolean(result.error))).toEqual([false, true, false, false]);
});

test("runEvals reports a prompt that the agent's API refused instead of passing it", async () => {
  const refused = readFileSync(new URL("fixtures/codex-rejected.jsonl", import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean);
  const results = await runEvals(await skips(2), {
    agents: [printing([refused, [reply]], false)],
    runs: 1,
    jobs: 1,
    timeoutMs: 20_000,
  });
  expect(results.map((result) => [result.pass, result.error])).toEqual([
    [false, "Codex stopped with an error: You’ve hit your usage limit. Try again later."],
    [true, undefined],
  ]);
});

test("runEvals stops later runs at their first retry once an agent's retries have all failed", async () => {
  const refused = '{"type":"system","subtype":"api_retry","error_status":529}';
  const answer = '{"type":"assistant","message":{"model":"sonnet","content":[]}}';
  const agent: Agent = {
    ...printing([[refused, refused], [refused, answer], [answer], [refused, answer]], false),
    detect: agents["claude-code"].detect,
    connection: agents["claude-code"].connection,
    failure: undefined,
  };
  const results = await runEvals(await skips(4), {
    agents: [agent],
    runs: 1,
    jobs: 1,
    timeoutMs: 20_000,
  });
  expect(results.map((result) => result.pass)).toEqual([false, false, true, true]);
  expect(results.map((result) => Boolean(result.error))).toEqual([true, true, false, false]);
});

test("Codex keeps databases in its private home unless given scratch storage", async () => {
  const host = await skill({ "auth.json": "{}" });
  const home = await skill({});
  const scratch = await skill({});
  vi.stubEnv("CODEX_HOME", host);
  try {
    const input = { prompt: "hello", work: await skill({}), home };
    const direct = await agents.codex.launch(input);
    expect(direct.env.CODEX_SQLITE_HOME).toBe(join(home, ".codex"));
    const staged = await agents.codex.launch({ ...input, scratch });
    expect(staged.env.CODEX_SQLITE_HOME).toBe(scratch);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("runCase gives each run an empty scratch folder outside its project and removes it", async () => {
  const evals = await skips(1);
  const seen: string[] = [];
  const agent: Agent = {
    ...agents.codex,
    launch: async ({ work, scratch }) => {
      if (!scratch) throw new Error("Missing scratch folder");
      expect(await readdir(scratch)).toEqual([]);
      expect(scratch.startsWith(dirname(work))).toBe(false);
      seen.push(scratch);
      return {
        command: process.execPath,
        args: ["-e", `require("fs").writeFileSync(${JSON.stringify(join(scratch, "state"))}, "")`],
        env: {},
      };
    },
  };
  for (const run of [1, 2]) await runCase(agent, evals, evals.cases[0]!, run, { timeoutMs: 5000 });
  expect(new Set(seen).size).toBe(2);
  for (const folder of seen) expect(await exists(folder)).toBe(false);
});

test("runCase leaves dependencies and git history out of a skill at a repository root", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]\n",
    "scripts/tune.mjs": "",
    "scripts/node_modules/nested/index.js": "",
    "node_modules/.pnpm/yaml/index.js": "",
    ".git/HEAD": "ref: refs/heads/main\n",
  });
  await symlink(join(dir, "node_modules/.pnpm/yaml"), join(dir, "node_modules/yaml"));
  const evals = await readSkillEvals(dir);
  let staged: string[] = [];
  const agent: Agent = {
    ...agents.codex,
    async launch({ work }) {
      staged = await readdir(join(work, ".agents/skills/pit-stop"), { recursive: true });
      return { command: process.execPath, args: ["-e", "console.log('{}')"], env: {} };
    },
  };
  const project = await realpath(dir);
  const result = await runCase(agent, evals, evals.cases[0]!, 1, { timeoutMs: 5000, project });
  expect(result.error).toBeUndefined();
  expect(staged.sort()).toEqual(["SKILL.md", "scripts", join("scripts", "tune.mjs")]);
});

test("aborting during launch cleans up and skips queued runs", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]\n",
  });
  const controller = new AbortController();
  const folders: string[] = [];
  const agent: Agent = {
    ...agents.codex,
    async launch({ home, scratch }) {
      folders.push(home);
      if (scratch) folders.push(scratch);
      controller.abort(null);
      return { command: process.execPath, args: ["--version"], env: {} };
    },
  };
  const results = await runEvals(await readSkillEvals(dir), {
    agents: [agent],
    runs: 2,
    jobs: 1,
    timeoutMs: 1000,
    signal: controller.signal,
  });
  expect(results).toHaveLength(1);
  expect(results[0]?.error).toBe("Evaluation cancelled.");
  expect(folders).toHaveLength(2);
  for (const folder of folders) expect(await exists(folder)).toBe(false);
});

test("cancelling after the first event cannot pass a skip case", async () => {
  const dir = await skill({
    "SKILL.md": skillFile,
    "evals/triggers.yaml": "skip: [hello]\n",
  });
  const controller = new AbortController();
  const agent: Agent = {
    ...agents.codex,
    async launch() {
      return {
        command: process.execPath,
        args: [
          "-e",
          'process.on("SIGTERM", () => {}); console.log("{}"); setInterval(() => {}, 1000)',
        ],
        env: {},
      };
    },
    detect() {
      controller.abort();
      return [];
    },
  };
  const results = await runEvals(await readSkillEvals(dir), {
    agents: [agent],
    runs: 1,
    jobs: 1,
    timeoutMs: 2000,
    signal: controller.signal,
  });
  expect(results[0]).toMatchObject({ pass: false, error: "Evaluation cancelled." });
});
