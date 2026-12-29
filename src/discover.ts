import { existsSync, globSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { type AgentId, agents } from "./agents.ts";

const roots = [...new Set(Object.values(agents).map((agent) => agent.skillsDir))];

export function skillCommand(folder: string, cwd: string, ids: readonly AgentId[]): string {
  const path = relative(cwd, folder).split(sep).join("/") || ".";
  const arg = path.startsWith("-") ? `./${path}` : path;
  const quoted = /^[\w./-]+$/u.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
  return `npx is-skill-ok ${quoted}${ids.length ? ` --agents ${ids.join(",")}` : ""}`;
}

function hasSkill(folder: string): boolean {
  return statSync(join(folder, "SKILL.md"), { throwIfNoEntry: false })?.isFile() ?? false;
}

export function discoverSkill(cwd: string, ids: readonly AgentId[]): string {
  let project = cwd;
  for (let folder = cwd; ; folder = dirname(folder)) {
    if (hasSkill(folder)) return folder;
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
  if (skills.length === 1) return skills[0]!;
  if (skills.length > 1)
    throw new Error(
      ["Choose a skill to check.", ...skills.map((folder) => skillCommand(folder, cwd, ids))].join(
        "\n",
      ),
    );
  throw new Error(
    "Pass a folder with SKILL.md and trigger evals. Run npx is-skill-ok ./path/to/skill.",
  );
}
