#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { agents, availableAgents, toAgentId } from "./agents.ts";
import { discoverSkill, login, skillCommand } from "./discover.ts";
import { OutsideProjectError, readProjectEvals } from "./evals.ts";
import { type CaseResult, runEvals, score } from "./run.ts";

const output = new AbortController();
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
  process.exitCode = 141;
  output.abort();
});

const help = `Usage: is-skill-ok <skill-dir> [options]

Runs every prompt in <skill-dir>/evals through each agent CLI signed in on
this machine, in a fresh project whose only skill is this one, and reports
which should-trigger prompts loaded the skill and which should-not prompts
stayed out.

With no arguments, finds a skill in the current project and uses available
agent CLIs.

Options:
  --agents <list>   Comma-separated: claude-code, codex, antigravity-cli
                    (default: all three)
  --runs <n>        Runs per prompt (default: 1)
  --jobs <n>        Agent processes at once, 1 to 3 (default: 3)
  --model <model>   Model for every agent run (default: sonnet for Claude
                    Code, the CLI's own for the others)
  --timeout <s>     Stop a run that has not loaded the skill after this many
                    seconds (default: 240)
  --logs <dir>      Keep each run's JSON events in
                    <dir>/<agent>/<index>-<case>.run<n>.jsonl
  --json            Print the results as JSON
  -h, --help        Show this help`;

function wantsJson(argv: readonly string[]): boolean {
  const stop = argv.indexOf("--");
  const head = stop === -1 ? argv : argv.slice(0, stop);
  return head.includes("--json");
}

function formatError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = "code" in error ? error.code : undefined;
  if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    const first = error.message.split(". To specify a positional argument")[0] ?? error.message;
    return `${first}. Run is-skill-ok --help for options.`;
  }
  if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") {
    return `${error.message.replace(/\.$/, "")}. Run is-skill-ok --help for options.`;
  }
  if (error.message.endsWith("has no SKILL.md.")) {
    return `${error.message} Pass a skill folder with SKILL.md, or run is-skill-ok --help.`;
  }
  return error.message;
}

function count(name: string, value: string, max = Infinity): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max)
    throw new Error(
      `--${name} must be a whole number from 1${max === Infinity ? "" : ` to ${max}`}.`,
    );
  return number;
}

function line(result: CaseResult): string {
  const label = result.error ? "ERROR" : result.pass ? "pass " : "FAIL ";
  const expected = result.case.expected === "trigger" ? "trigger" : "skip   ";
  const loaded = result.loaded.length ? `  [${result.loaded.join(", ")}]` : "";
  const error = result.error ? `  ${result.error.replaceAll("\n", " ")}` : "";
  return `${label}  ${result.agent.padEnd(11)}  ${expected}  ${result.case.prompt.split("\n")[0]}${loaded}${error}`;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      agents: { type: "string", default: Object.keys(agents).join(",") },
      runs: { type: "string", default: "1" },
      jobs: { type: "string", default: "3" },
      model: { type: "string" },
      timeout: { type: "string", default: "240" },
      logs: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const firstRun = process.argv.length === 2;
  const available = firstRun ? await availableAgents() : [];
  const discovered = firstRun ? discoverSkill(process.cwd(), available) : undefined;
  const dir = discovered?.folder ?? positionals[0];
  if (values.help || !dir) {
    if (!values.help && values.json) throw new Error(help);
    console.log(help);
    return values.help ? 0 : 1;
  }
  if (positionals.length > 1)
    throw new Error(`Expected one skill directory. Unexpected argument: ${positionals[1]}.`);
  const names = values.agents.split(",").map((id) => id.trim());
  const requested = names.flatMap((name) => toAgentId(name) ?? []);
  if (requested.length < names.length)
    throw new Error(
      `Unknown agent ${names.filter((name) => !toAgentId(name)).join(", ")}. Use ${Object.keys(agents).join(", ")}.`,
    );
  const evals = await readProjectEvals(resolve(dir), discovered?.project).catch(
    (error: unknown) => {
      if (!firstRun || !(error instanceof Error) || error instanceof OutsideProjectError)
        throw error;
      if (!available.length)
        throw new Error(`${error.message} ${login}, then rerun npx is-skill-ok`, { cause: error });
      const command = skillCommand(resolve(dir), process.cwd(), available);
      throw new Error(`${error.message} Fix the file, then run ${command}`, { cause: error });
    },
  );
  const ids = firstRun ? available : requested;
  if (!ids.length) throw new Error(`${login}, then rerun npx is-skill-ok`);
  if (firstRun) {
    const prompts = evals.cases.length;
    const labels = ids.map((id) => agents[id].label).join(", ");
    console.log(
      `Checking ${evals.skill} with ${prompts} prompt${prompts === 1 ? "" : "s"} on ${labels}.`,
    );
  }
  const results = await runEvals(evals, {
    project: discovered?.project,
    signal: output.signal,
    agents: ids.map((id) => agents[id]),
    runs: count("runs", values.runs),
    jobs: count("jobs", values.jobs, 3),
    model: values.model,
    timeoutMs: count("timeout", values.timeout) * 1000,
    logDir: values.logs && resolve(values.logs),
    onResult: values.json ? undefined : (result) => console.log(line(result)),
  });
  if (output.signal.aborted) return 141;
  const scores = ids.map((id) => score(results, id));
  if (values.json) console.log(JSON.stringify({ skill: evals.skill, scores, results }, null, 2));
  else {
    console.log("");
    for (const { agent, trigger, skip, errors } of scores)
      console.log(
        `${agents[agent].label}: loaded ${evals.skill} on ${trigger.passed}/${trigger.total} should-trigger prompts, stayed out of ${skip.passed}/${skip.total} should-not prompts${errors ? `, ${errors} runs failed` : ""}`,
      );
  }
  return results.every((result) => result.pass) ? 0 : 1;
}

main().then(
  (code) => {
    if (!output.signal.aborted) process.exitCode = code;
  },
  (error: unknown) => {
    if (output.signal.aborted) return;
    const message = formatError(error);
    if (wantsJson(process.argv.slice(2))) {
      console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    } else {
      console.error(message);
    }
    process.exitCode = 1;
  },
);
