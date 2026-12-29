import { existsSync, globSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type AgentId, agents } from "./agents.ts";

const roots = [...new Set(["skills", ...Object.values(agents).map((agent) => agent.skillsDir)])];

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
  const realProject = realpathSync(project);
  const skills = globSync(
    roots.map((root) => `**/${root}/*/SKILL.md`),
    { cwd: project, exclude: (path) => ["node_modules", ".git"].includes(basename(path)) },
  )
    .map((file) => join(project, file))
    .filter((file) => {
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
      const target = relative(realProject, realpathSync(file));
      return !isAbsolute(target) && target !== ".." && !target.startsWith(`..${sep}`);
    })
    .map(dirname)
    .sort();
  if (skills.length === 1) return { folder: skills[0]!, project: realProject };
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
