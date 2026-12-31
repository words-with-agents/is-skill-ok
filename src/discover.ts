import { type Dirent, existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type AgentId, agents } from "./agents.ts";

const roots = [...new Set(["skills", ...Object.values(agents).map((agent) => agent.skillsDir)])];

/** Never part of a skill, and often far larger than one. */
export const excluded = new Set(["node_modules", ".git"]);

export const login = "No agent CLI is ready. Install Claude Code and run claude auth login";

export function skillCommand(folder: string, cwd: string, ids: readonly AgentId[]): string {
  const path = relative(cwd, folder).split(sep).join("/") || ".";
  const arg = path.startsWith("-") ? `./${path}` : path;
  const quoted = /^[\w./-]+$/u.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
  return `npx is-skill-ok ${quoted} --agents ${ids.length ? ids.join(",") : "claude-code"}`;
}

function hasSkill(folder: string): boolean {
  return statSync(join(folder, "SKILL.md"), { throwIfNoEntry: false })?.isFile() ?? false;
}

function readEntries(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    // An unreadable folder must not hide the skills in the rest of the project.
    return [];
  }
}

/** The folders and links that match `**\/<root>/*`, in one walk because a glob per root is slow on large projects. */
function skillEntries(project: string): Dirent[] {
  const found: Dirent[] = [];
  // Each pattern is what is left to match below the folder.
  function walk(folder: string, patterns: string[][]) {
    const [head, ...tail] = patterns[0]!;
    // Opens the one name that can match, since a linked folder may allow that without being listable.
    if (patterns.length === 1 && head !== "**" && head !== "*")
      return walk(join(folder, head!), [tail]);
    for (const entry of readEntries(folder)) {
      const { name } = entry;
      const directory = entry.isDirectory();
      if (!directory && !entry.isSymbolicLink()) continue;
      const hidden = name.startsWith(".");
      const next: string[][] = [];
      for (const pattern of patterns) {
        const [first, ...rest] = pattern;
        if (first === "*") {
          if (!hidden) found.push(entry);
        } else if (first !== "**") {
          if (first === name) next.push(rest);
        } else if (!excluded.has(name) && (!hidden || rest[0] === name)) {
          // `**` does not cross links, so a linked root only counts inside another root.
          if (directory) next.push(pattern);
          if (rest[0] === name) next.push(rest, ...(directory ? [rest.slice(1)] : []));
        }
      }
      if (next.length) walk(join(folder, name), next);
    }
  }
  walk(
    project,
    roots.map((root) => ["**", ...root.split("/"), "*"]),
  );
  return found;
}

export function discoverSkill(cwd: string, ids: readonly AgentId[], home = homedir()) {
  cwd = realpathSync(cwd);
  home = existsSync(home) ? realpathSync(home) : resolve(home);
  let project = cwd;
  for (let folder = cwd; ; folder = dirname(folder)) {
    if (folder === home) {
      if (folder === cwd) throw new Error("Pass an explicit skill folder when running from home.");
      break;
    }
    if (hasSkill(folder)) return { folder, project: realpathSync(folder) };
    if (
      roots.some((root) => existsSync(join(folder, root))) ||
      ["package.json", "pnpm-workspace.yaml", ".git"].some((file) => existsSync(join(folder, file)))
    ) {
      project = folder;
      break;
    }
    if (folder === dirname(folder)) break;
  }
  function allowed(path: string) {
    const target = relative(project, path);
    return (
      !isAbsolute(target) && !target.split(sep).some((part) => part === ".." || excluded.has(part))
    );
  }
  const folders = new Set<string>();
  for (const entry of skillEntries(project)) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory()) folders.add(path);
    else if (entry.isSymbolicLink() && existsSync(path)) {
      const folder = realpathSync(path);
      if (allowed(folder)) folders.add(folder);
    }
  }
  const skills = [...folders]
    .filter((folder) => hasSkill(folder) && allowed(realpathSync(join(folder, "SKILL.md"))))
    .sort();
  if (skills.length === 1) return { folder: skills[0]!, project };
  if (skills.length > 1)
    throw new Error(
      [
        ids.length ? "Choose a skill to check." : `${login}, then choose a skill to check.`,
        ...skills.map((folder) => skillCommand(folder, cwd, ids)),
      ].join("\n"),
    );
  throw new Error(
    "Pass a folder with SKILL.md and trigger evals. Run npx is-skill-ok ./path/to/skill.",
  );
}
