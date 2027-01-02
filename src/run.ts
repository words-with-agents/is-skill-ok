import { execFile, spawn } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { Agent, AgentId } from "./agents.ts";
import type { ConnectionDetector } from "./detect.ts";
import { excluded } from "./discover.ts";
import { checkSkillName, projectInput, type SkillEvals, type TriggerCase } from "./evals.ts";

export interface CaseResult {
  agent: AgentId;
  case: TriggerCase;
  run: number;
  /** Every skill the agent loaded before it stopped or was stopped. */
  loaded: string[];
  hit: boolean;
  pass: boolean;
  /** Set when the agent timed out, lost its connection, got an error from its API or failed before it produced an event, so the result says nothing about the skill. */
  error?: string;
  /** The run's JSON events, when a log folder was given. */
  log?: string;
}

export interface RunOptions {
  /** Stop active agents and skip queued cases on abort. */
  signal?: AbortSignal;
  agents: Agent[];
  runs: number;
  /** Agent processes at once. */
  jobs: number;
  /** Restrict staged skill files to this canonical project root for automatic runs. */
  project?: string;
  model?: string;
  timeoutMs: number;
  /** Writes each run's events to `<logDir>/<agent>/<index>-<case>.run<n>.jsonl`. */
  logDir?: string;
  onResult?: (result: CaseResult) => void;
}

const run = promisify(execFile);

/** Long enough for a short drop to recover inside the run. */
const offlineMs = 30_000;

/** Linux keeps this folder in memory. Elsewhere, or where it is not writable, the disk has to do. */
async function scratchFolder(): Promise<string> {
  return mkdtemp("/dev/shm/is-skill-ok-").catch(() => mkdtemp(join(tmpdir(), "is-skill-ok-")));
}

function killGroup(pid: number | undefined, signal: NodeJS.Signals = "SIGTERM"): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // The group has already exited.
  }
}

function logName(evals: SkillEvals, item: TriggerCase, index: number): string {
  // Case names can collapse to the same filename, so number them in input order.
  let position = evals.cases.indexOf(item);
  if (position === -1) {
    for (const [i, entry] of evals.cases.entries()) {
      if (entry.id !== item.id || entry.prompt !== item.prompt || entry.expected !== item.expected)
        continue;
      if (position !== -1)
        throw new Error("Multiple cases match. Pass the original case from evals.cases to log it.");
      position = i;
    }
  }
  if (position === -1) throw new Error("Logging requires a case from the supplied evals.");
  const name = item.id.replace(/[^\w.-]+/g, "-").slice(0, 200);
  return `${position + 1}-${name}.run${index}.jsonl`;
}

/**
 * Runs one prompt in a fresh project whose only skill is the one under test.
 * With logging enabled, pass an original entry from `evals.cases` or a copy that matches exactly one entry.
 */
export async function runCase(
  agent: Agent,
  evals: SkillEvals,
  item: TriggerCase,
  index: number,
  options: Pick<RunOptions, "model" | "timeoutMs" | "logDir" | "project" | "signal">,
  /** Agents whose API gave an earlier run no reply. Their next run stops at its first failed request, or clears the entry. */
  offline = new Set<AgentId>(),
): Promise<CaseResult> {
  checkSkillName(evals.skill);
  const log = options.logDir && join(options.logDir, agent.id, logName(evals, item, index));
  const root = await mkdtemp(join(tmpdir(), "is-skill-ok-"));
  const work = join(root, "work");
  const home = join(root, "home");
  let scratch: string | undefined;
  const lines: string[] = [];
  let sawEvent = false;
  const loaded = new Set<string>();
  try {
    const checkCancellation = () => {
      if (options.signal?.aborted) throw new Error("Evaluation cancelled.");
    };
    checkCancellation();
    scratch = await scratchFolder();
    await cp(evals.dir, join(work, agent.skillsDir, evals.skill), {
      recursive: true,
      dereference: Boolean(options.project),
      filter: async (source) => {
        // A skill at the root of a repository sits next to its dependencies and history.
        if (source === join(evals.dir, "evals") || excluded.has(basename(source))) return false;
        if (options.project) {
          const target = await projectInput(source, options.project);
          // Following directory links can introduce cycles or stage unrelated project trees.
          if ((await lstat(source)).isSymbolicLink() && (await stat(target)).isDirectory())
            throw new Error(`${source}: automatic runs cannot copy linked directories.`);
        }
        return true;
      },
    });
    await mkdir(home);
    // Antigravity and Codex look for project files up to the repository root; this keeps them inside the project.
    await run("git", ["init", "-q"], { cwd: work });
    checkCancellation();
    const launch = await agent.launch({
      prompt: item.prompt,
      work,
      home,
      scratch,
      model: options.model ?? agent.defaultModel,
    });
    checkCancellation();
    const exit = await new Promise<{
      code: number | null;
      stderr: string;
      timedOut: boolean;
      lostConnection: boolean;
      failure: string | undefined;
    }>((resolve, reject) => {
      const child = spawn(launch.command, launch.args, {
        cwd: work,
        env: { ...process.env, ...launch.env },
        stdio: ["ignore", "pipe", "pipe"],
        // Its own process group, so a stop also ends the helpers it started.
        detached: true,
      });
      let buffer = "";
      let stderr = "";
      let pendingStderr = "";
      let killed = false;
      let timedOut = false;
      let lostConnection = false;
      let failure: string | undefined;
      /** The last word on the API was a failed request. */
      let unanswered = false;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        clearTimeout(deadline);
        killed = true;
        killGroup(child.pid);
      };
      let escalation: ReturnType<typeof setTimeout> | undefined;
      const cancel = () => {
        stop();
        escalation = setTimeout(() => killGroup(child.pid, "SIGKILL"), 1000);
      };
      options.signal?.addEventListener("abort", cancel, { once: true });
      const disconnect = () => {
        offline.add(agent.id);
        lostConnection = true;
        stop();
      };
      const consume = (line: string) => {
        if (!line.trim()) return;
        lines.push(line);
        let event: unknown;
        try {
          event = JSON.parse(line);
          sawEvent = true;
        } catch {
          // A CLI may print a plain-text line between events; it is kept in the log but holds no tool call.
          return;
        }
        if (lostConnection || timedOut) return;
        for (const skill of agent.detect(event)) loaded.add(skill);
        if (loaded.has(evals.skill) && !killed) stop();
        failure ??= agent.failure?.(event);
        track(agent.connection?.(event));
      };
      const track = (connection: ReturnType<ConnectionDetector>) => {
        if (!connection) return;
        unanswered = connection !== "ok";
        if (connection === "ok") offline.delete(agent.id);
        else if (connection !== "retrying" && offline.has(agent.id) && !killed) return disconnect();
        if (connection !== "lost") {
          clearTimeout(deadline);
          deadline = undefined;
        } else if (!killed) {
          deadline ??= setTimeout(disconnect, offlineMs);
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, options.timeoutMs);
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        const complete = buffer.split("\n");
        buffer = complete.pop() ?? "";
        for (const line of complete) consume(line);
      });
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-4000);
        // A login prompt can span writes and need not end in a newline.
        if (killed || !agent.connection) return;
        const text = pendingStderr + chunk;
        const connection = agent.connection(text);
        pendingStderr = connection ? "" : text.slice(text.lastIndexOf("\n") + 1).slice(-4000);
        track(connection);
      });
      child.on("error", reject);
      child.on("close", (code) => {
        options.signal?.removeEventListener("abort", cancel);
        clearTimeout(escalation);
        clearTimeout(timer);
        if (buffer) consume(buffer);
        clearTimeout(deadline);
        // The run got all of the agent's own retries, or the whole timeout, without a reply.
        if (unanswered && !lostConnection) offline.add(agent.id);
        if (unanswered && !killed && failure === undefined) lostConnection = true;
        killGroup(child.pid);
        resolve({ code, stderr, timedOut, lostConnection, failure });
      });
    });
    checkCancellation();
    const hit = loaded.has(evals.skill);
    const failed =
      !hit && (exit.timedOut || exit.lostConnection || exit.failure !== undefined || !sawEvent);
    const result: CaseResult = {
      agent: agent.id,
      case: item,
      run: index,
      loaded: [...loaded],
      hit,
      pass: !failed && hit === (item.expected === "trigger"),
      ...(failed
        ? {
            error: exit.lostConnection
              ? `${agent.label} got no answer from its API. Check the connection, its sign-in and its usage limit, then run it again.`
              : exit.timedOut
                ? `${agent.label} timed out after ${options.timeoutMs / 1000}s.`
                : exit.failure !== undefined
                  ? `${agent.label} stopped with an error: ${exit.failure}`
                  : exit.stderr.trim().split("\n").slice(-3).join("\n") ||
                    `${agent.label} exited with code ${exit.code} and no JSON events.`,
          }
        : {}),
    };
    if (log) {
      await mkdir(dirname(log), { recursive: true });
      result.log = log;
      await writeFile(log, lines.join("\n") + "\n");
    }
    return result;
  } finally {
    const cleanup = { recursive: true, force: true, maxRetries: 3 };
    try {
      await rm(root, cleanup);
    } finally {
      if (scratch) await rm(scratch, cleanup);
    }
  }
}

/** Runs every case `runs` times through every agent, `jobs` processes at once. */
export async function runEvals(evals: SkillEvals, options: RunOptions): Promise<CaseResult[]> {
  const queue = options.agents.flatMap((agent) =>
    Array.from({ length: options.runs }, (_, index) =>
      evals.cases.map((item) => ({ agent, item, index: index + 1 })),
    ).flat(),
  );
  const results: CaseResult[] = [];
  const offline = new Set<AgentId>();
  await Promise.all(
    Array.from({ length: Math.min(options.jobs, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        if (options.signal?.aborted) return;
        const { agent, item, index } = next;
        const result = await runCase(agent, evals, item, index, options, offline).catch(
          // One broken run, such as a temp folder that will not delete, should not throw away the others.
          (error: Error): CaseResult => ({
            agent: agent.id,
            case: item,
            run: index,
            loaded: [],
            hit: false,
            pass: false,
            error: error.message,
          }),
        );
        results.push(result);
        if (!options.signal?.aborted) options.onResult?.(result);
      }
    }),
  );
  return results;
}

export interface AgentScore {
  agent: AgentId;
  trigger: { passed: number; total: number };
  skip: { passed: number; total: number };
  errors: number;
}

export function score(results: CaseResult[], agent: AgentId): AgentScore {
  const of = (expected: TriggerCase["expected"]) => {
    const group = results.filter(
      (result) => result.agent === agent && result.case.expected === expected,
    );
    return { passed: group.filter((result) => result.pass).length, total: group.length };
  };
  return {
    agent,
    trigger: of("trigger"),
    skip: of("skip"),
    errors: results.filter((result) => result.agent === agent && result.error).length,
  };
}
