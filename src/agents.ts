import { constants } from "node:fs";
import { access, copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { type Adapter, adapters } from "whohosts/adapters";
import { normalizeHostId } from "whohosts";
import { agentLocations } from "whohosts/paths";
import {
  antigravityConnection,
  antigravityFailure,
  antigravitySkills,
  claudeCodeConnection,
  claudeCodeFailure,
  claudeCodeSkills,
  codexConnection,
  codexFailure,
  codexSkills,
  type ConnectionDetector,
  type FailureDetector,
  type SkillDetector,
} from "./detect.ts";

export type AgentId = "claude-code" | "codex" | "antigravity-cli";

export interface Launch {
  command: string;
  args: string[];
  /** Added to the environment of this process. */
  env: Record<string, string>;
}

export interface LaunchInput {
  prompt: string;
  /** The project the agent runs in. The skill is already in `skillsDir` under it. */
  work: string;
  /** An empty folder the agent may use as its private home. */
  home: string;
  /** An empty folder for small files that are only needed during the run, in memory where the system allows it. */
  scratch?: string;
  model?: string;
}

/** What is-skill-ok needs to know to run one agent CLI headless and read its JSON stream. */
export interface Agent {
  id: AgentId;
  label: string;
  /** Where the agent reads a project's skills, relative to the project. */
  skillsDir: string;
  /** Used when `--model` is not given. Undefined leaves the CLI's own default. */
  defaultModel?: string;
  detect: SkillDetector;
  /** Undefined when the agent's events do not show a lost connection; its runs then end at the timeout. */
  connection?: ConnectionDetector;
  failure?: FailureDetector;
  launch(input: LaunchInput): Promise<Launch>;
}

const claudeCode: Agent = {
  id: "claude-code",
  label: "Claude Code",
  skillsDir: ".claude/skills",
  defaultModel: "sonnet",
  detect: claudeCodeSkills,
  connection: claudeCodeConnection,
  failure: claudeCodeFailure,
  // Claude Code keeps the host home: its OAuth login refreshes in place, and a copy could rotate the host's token.
  // `--setting-sources project` leaves out the user's settings, skills and plugins, `--strict-mcp-config` their MCP servers.
  // Bash, Edit and Write are denied in print mode without allow rules, so nothing runs.
  launch: async ({ prompt, model }) => ({
    command: "claude",
    args: [
      "-p",
      prompt,
      ...(model ? ["--model", model] : []),
      "--output-format",
      "stream-json",
      "--verbose",
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--max-turns",
      "3",
    ],
    env: {},
  }),
};

/** The top-level `model*` keys and the `[model_providers.*]` tables: how Codex reaches its model, and nothing else. */
export function codexModelConfig(config: string): string {
  const kept: string[] = [];
  let table: string | undefined;
  for (const line of config.split("\n")) {
    const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*$/.exec(line);
    if (header) table = header[1];
    if (table === undefined ? /^\s*model\w*\s*=/.test(line) : table.startsWith("model_providers."))
      kept.push(line);
  }
  return kept.join("\n");
}

const codexHost = () => agentLocations("codex", { home: homedir(), env: process.env }).home;
const agyToken = () => join(homedir(), ".gemini/antigravity-cli/antigravity-oauth-token");

const codex: Agent = {
  id: "codex",
  label: "Codex",
  skillsDir: ".agents/skills",
  detect: codexSkills,
  connection: codexConnection,
  failure: codexFailure,
  // A private HOME and CODEX_HOME keep out the user's skills, AGENTS.md, MCP servers and plugins. The login and the
  // model provider come along: auth.json, and the model keys and provider tables of config.toml.
  launch: async ({ prompt, home, scratch, model }) => {
    const host = codexHost();
    const codexHome = join(home, ".codex");
    await mkdir(codexHome, { recursive: true });
    await copyFile(join(host, "auth.json"), join(codexHome, "auth.json"));
    const config = await readFile(join(host, "config.toml"), "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "";
        throw error;
      },
    );
    await writeFile(join(codexHome, "config.toml"), codexModelConfig(config));
    return {
      command: "codex",
      args: [
        "exec",
        "--json",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "-c",
        'approval_policy="never"',
        // Without these, Codex clones the plugin marketplace into the private home in the background.
        "--disable",
        "plugins",
        "--disable",
        "remote_plugin",
        "--disable",
        "apps",
        ...(model ? ["--model", model] : []),
        prompt,
      ],
      // Codex creates its databases on every start in a new home and waits for the disk dozens of times.
      env: { HOME: home, CODEX_HOME: codexHome, CODEX_SQLITE_HOME: scratch ?? codexHome },
    };
  },
};

async function exists(path: string, mode: number = constants.F_OK): Promise<boolean> {
  return access(path, mode).then(
    () => true,
    () => false,
  );
}

/** The `antigravity` binary under the newest version of an ACP install that a host app keeps, if any. */
async function installedBinary(root: string): Promise<string | undefined> {
  const versions = join(root, `${process.platform}-${process.arch}`, "versions");
  for (const version of (await readdir(versions).catch(() => [])).toSorted((a, b) =>
    b.localeCompare(a),
  )) {
    const binary = join(versions, version, "antigravity");
    if (await exists(binary)) return binary;
  }
}

/** `agy` on PATH, else the copy a host app installs, which is how Antigravity is on some machines without agy. */
export async function antigravityBinary(
  hostAdapters: readonly Pick<Adapter, "paths">[] = adapters,
  path = process.env.PATH ?? "",
): Promise<string> {
  for (const dir of path.split(delimiter)) {
    if (dir && (await exists(join(dir, "agy")))) return join(dir, "agy");
  }
  for (const adapter of hostAdapters) {
    const root = adapter.paths(homedir()).tools?.["antigravity-acp"];
    const binary = root && (await installedBinary(root));
    if (binary) return binary;
  }
  throw new Error("Antigravity's CLI (agy) is not installed. Install it and sign in with Google.");
}

const antigravity: Agent = {
  id: "antigravity-cli",
  label: "Antigravity",
  skillsDir: ".agents/skills",
  detect: antigravitySkills,
  connection: antigravityConnection,
  failure: antigravityFailure,
  // Antigravity reads its login, global skills (~/.gemini/config/skills), MCP servers and rules under ~/.gemini. A
  // private HOME with only a copy of the CLI's Google login keeps the rest out. Headless mode denies commands, which
  // need --dangerously-skip-permissions, so the agent reads files but runs nothing.
  launch: async ({ prompt, home, model }) => {
    const cli = join(home, ".gemini/antigravity-cli");
    await mkdir(join(cli, "cache"), { recursive: true });
    // The login is the file copied below. Without this marker, a new home on a machine with no keyring waits 5 s for one.
    await writeFile(join(cli, "cache/antigravity-keyring-unavailable"), "");
    await copyFile(agyToken(), join(cli, "antigravity-oauth-token")).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        throw new Error(
          "Antigravity is not signed in: ~/.gemini/antigravity-cli/antigravity-oauth-token is missing. Run agy and sign in with Google.",
        );
      },
    );
    return {
      command: await antigravityBinary(),
      args: ["-p", prompt, "--output-format", "stream-json", ...(model ? ["--model", model] : [])],
      env: { HOME: home },
    };
  },
};

export const agents: Record<AgentId, Agent> = {
  "claude-code": claudeCode,
  codex,
  "antigravity-cli": antigravity,
};

/** The agent id for an id or alias (`claude`, `antigravity`), or undefined. */
export function toAgentId(value: string): AgentId | undefined {
  const id = normalizeHostId(value);
  return id && Object.hasOwn(agents, id) ? (id as AgentId) : undefined;
}

async function onPath(name: string): Promise<boolean> {
  const binary = process.platform === "win32" ? `${name}.exe` : name;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (dir && (await exists(resolve(dir, binary), constants.X_OK))) return true;
  }
  return false;
}

export async function availableAgents(): Promise<AgentId[]> {
  const [claude, codex, antigravity] = await Promise.all([
    onPath("claude"),
    onPath("codex").then((found) => found && exists(join(codexHost(), "auth.json"))),
    exists(agyToken()).then(
      (found) =>
        found &&
        antigravityBinary().then(
          () => true,
          () => false,
        ),
    ),
  ]);
  const ids: AgentId[] = [];
  if (claude) ids.push("claude-code");
  if (codex) ids.push("codex");
  if (antigravity) ids.push("antigravity-cli");
  return ids;
}
