import { readdir, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { parse } from "yaml";

/** One prompt and whether the skill should load for it. */
export interface TriggerCase {
  /** `triggers.yaml:trigger:1`, or the case folder of a `claude plugin eval` case. */
  id: string;
  prompt: string;
  expected: "trigger" | "skip";
}

export interface SkillEvals {
  /** The skill's `name` from its SKILL.md frontmatter. */
  skill: string;
  dir: string;
  cases: TriggerCase[];
}

const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function splitFrontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const match = frontmatter.exec(text);
  if (!match) return { data: {}, body: text };
  const data: unknown = parse(match[1] ?? "");
  return { data: isRecord(data) ? data : {}, body: text.slice(match[0].length) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prompts(value: unknown, file: string, key: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
    throw new Error(`${file}: \`${key}\` must be a list of prompts.`);
  return value;
}

function ignoreMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code === "ENOENT") return undefined;
  throw error;
}

type InputPath = (path: string) => Promise<string>;

async function readTriggersFile(file: string, input: InputPath): Promise<TriggerCase[]> {
  const text = await input(file)
    .then((path) => readFile(path, "utf8"))
    .catch(ignoreMissing);
  if (text === undefined) return [];
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    throw new Error(`${file}: invalid YAML.`, { cause: error });
  }
  if (!isRecord(data)) throw new Error(`${file}: expected \`trigger:\` and \`skip:\` lists.`);
  return [
    ...prompts(data.trigger, file, "trigger").map((prompt, index) => ({
      id: `triggers.yaml:trigger:${index + 1}`,
      prompt,
      expected: "trigger" as const,
    })),
    ...prompts(data.skip, file, "skip").map((prompt, index) => ({
      id: `triggers.yaml:skip:${index + 1}`,
      prompt,
      expected: "skip" as const,
    })),
  ];
}

/**
 * The expectation of a `claude plugin eval` case from its `tool_used` grader on `Skill`: `max: 0` means the
 * skill must stay out, otherwise (`min` defaults to 1) it must load. A case without one checks something else.
 */
async function caseExpectation(
  graders: string,
  input: InputPath,
): Promise<TriggerCase["expected"] | undefined> {
  // A case without a graders folder has no Skill grader.
  const files =
    (await input(graders)
      .then((path) => readdir(path))
      .catch(ignoreMissing)) ?? [];
  for (const file of files.filter((name) => name.endsWith(".md")).toSorted()) {
    const { data } = splitFrontmatter(await readFile(await input(join(graders, file)), "utf8"));
    if (data.type !== "tool_used" || data.tool !== "Skill") continue;
    return data.max === 0 ? "skip" : "trigger";
  }
  return undefined;
}

async function readPluginEvalCases(evals: string, input: InputPath): Promise<TriggerCase[]> {
  // Without an evals folder there are no cases, which readSkillEvals reports.
  const entries =
    (await input(evals)
      .then((path) => readdir(path, { withFileTypes: true }))
      .catch(ignoreMissing)) ?? [];
  const cases: TriggerCase[] = [];
  for (const entry of entries
    .filter((item) => item.isDirectory())
    .toSorted((a, b) => a.name.localeCompare(b.name))) {
    // A folder without prompt.md, such as results/ or mocks/, is not a case.
    const prompt = await input(join(evals, entry.name, "prompt.md"))
      .then((path) => readFile(path, "utf8"))
      .catch(ignoreMissing);
    if (prompt === undefined) continue;
    const expected = await caseExpectation(join(evals, entry.name, "graders"), input);
    if (!expected) continue;
    cases.push({ id: entry.name, prompt: splitFrontmatter(prompt).body.trim(), expected });
  }
  return cases;
}

/** Reads the skill's name and the trigger cases in its `evals/` folder. */
export async function readSkillEvals(dir: string): Promise<SkillEvals> {
  return readProjectEvals(dir);
}

export class OutsideProjectError extends Error {}

export function checkSkillName(skill: string): void {
  if (!skill || skill === "." || skill === ".." || basename(skill) !== skill)
    throw new OutsideProjectError("Expected a single directory name for the skill.");
}

export async function projectInput(path: string, project: string): Promise<string> {
  const target = await realpath(path);
  const rel = relative(project, target);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`))
    throw new OutsideProjectError(`${path} points outside the project.`);
  return target;
}

export async function readProjectEvals(dir: string, project?: string): Promise<SkillEvals> {
  // Explicit paths are user-selected. Automatic runs must keep every input inside the project.
  const input: InputPath = async (path) => (project ? projectInput(path, project) : path);
  const skillFile = join(dir, "SKILL.md");
  const text = await input(skillFile)
    .then((path) => readFile(path, "utf8"))
    .catch(ignoreMissing);
  if (text === undefined) throw new Error(`${dir} has no SKILL.md.`);
  const name = splitFrontmatter(text).data.name;
  const skill = typeof name === "string" && name.trim() ? name.trim() : basename(dir);
  checkSkillName(skill);
  const evals = join(dir, "evals");
  const cases = [
    ...(await readTriggersFile(join(evals, "triggers.yaml"), input)),
    ...(await readPluginEvalCases(evals, input)),
  ];
  if (!cases.length)
    throw new Error(
      `${evals} has no trigger cases. Add evals/triggers.yaml with \`trigger:\` and \`skip:\` lists, or a case folder whose graders include \`type: tool_used\` with \`tool: Skill\`.`,
    );
  return { skill, dir, cases };
}
