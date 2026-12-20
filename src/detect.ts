/** The skills that one event of an agent's JSON stream shows the agent loading. */
export type SkillDetector = (event: unknown) => string[];

type Json = Record<string, unknown>;

const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `<dir>/<name>/SKILL.md` anywhere in a command or a path: the folder before SKILL.md is the skill. */
const skillFile = /([\w.-]+)\/SKILL\.md(?=$|[\s'"`;&|<>()])/g;

function skillsInText(text: string): string[] {
  return [...text.matchAll(skillFile)].flatMap((match) => (match[1] ? [match[1]] : []));
}

/** Claude Code (`--output-format stream-json`): the `Skill` tool, whose `skill` input names the skill. */
export const claudeCodeSkills: SkillDetector = (event) => {
  if (!isJson(event) || event.type !== "assistant" || !isJson(event.message)) return [];
  const content = event.message.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap((part: unknown) =>
    isJson(part) &&
    part.type === "tool_use" &&
    part.name === "Skill" &&
    isJson(part.input) &&
    typeof part.input.skill === "string"
      ? [part.input.skill]
      : [],
  );
};

/** Codex (`codex exec --json`): Codex has no skill tool; it reads `<name>/SKILL.md` with a shell command. */
export const codexSkills: SkillDetector = (event) => {
  if (!isJson(event) || !String(event.type).startsWith("item.") || !isJson(event.item)) return [];
  const { item } = event;
  return item.type === "command_execution" && typeof item.command === "string"
    ? skillsInText(item.command)
    : [];
};

/** Antigravity (`--output-format stream-json`): a tool step, usually `read_file`, whose parameters name `<name>/SKILL.md`. */
export const antigravitySkills: SkillDetector = (event) => {
  if (!isJson(event) || event.event !== "step_update" || !isJson(event.step_update)) return [];
  const step = event.step_update;
  if (step.step_type !== "tool" || !isJson(step.tool_info) || !isJson(step.tool_info.parameters))
    return [];
  return Object.entries(step.tool_info.parameters).flatMap(([key, value]) => {
    if (typeof value !== "string") return [];
    if (key !== "Path" && key !== "AbsolutePath") return skillsInText(value);
    // Spaces separate shell arguments but belong to the filename in a path field.
    const skill = /(?:^|\/)([\w.-]+)\/SKILL\.md$/.exec(value)?.[1];
    return skill ? [skill] : [];
  });
};
