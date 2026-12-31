/** The skills that one event of an agent's JSON stream shows the agent loading. */
export type SkillDetector = (event: unknown) => string[];

/**
 * What one event, or a piece of stderr text, says about the agent's API: no answer (`lost`), an HTTP error that the
 * agent will retry (`refused`), a retry that may still switch to a working connection (`retrying`), or a real reply (`ok`).
 */
export type ConnectionDetector = (
  event: unknown,
) => "lost" | "refused" | "retrying" | "ok" | undefined;

/** The agent's own message when one event shows the prompt ended in an error from its API, such as a usage limit or an expired login. */
export type FailureDetector = (event: unknown) => string | undefined;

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

/** Claude Code: a retry without an HTTP status got no answer. A `<synthetic>` message is Claude Code's own error text. */
export const claudeCodeConnection: ConnectionDetector = (event) => {
  if (!isJson(event)) return undefined;
  if (event.type === "system" && event.subtype === "api_retry")
    return event.error_status === null ? "lost" : "refused";
  if (event.type === "assistant" && isJson(event.message) && event.message.model !== "<synthetic>")
    return "ok";
  return undefined;
};

/** Claude Code: the final event still says `subtype: "success"` when the API refused every attempt. */
export const claudeCodeFailure: FailureDetector = (event) =>
  isJson(event) && event.type === "result" && event.terminal_reason === "api_error"
    ? String(event.result)
    : undefined;

/** Codex (`codex exec --json`): Codex has no skill tool; it reads `<name>/SKILL.md` with a shell command. */
export const codexSkills: SkillDetector = (event) => {
  if (!isJson(event) || !String(event.type).startsWith("item.") || !isJson(event.item)) return [];
  const { item } = event;
  return item.type === "command_execution" && typeof item.command === "string"
    ? skillsInText(item.command)
    : [];
};

/** Codex: earlier `Reconnecting... n/5` events can end in a working HTTPS fallback, so only the final wait counts. */
export const codexConnection: ConnectionDetector = (event) => {
  if (!isJson(event)) return undefined;
  if (event.type === "error") {
    const message = String(event.message);
    if (message.startsWith("Reconnecting... waiting for network")) return "lost";
    return message.startsWith("Reconnecting...") ? "retrying" : undefined;
  }
  return isJson(event.item) && event.item.type !== "error" ? "ok" : undefined;
};

/** Codex: `turn.failed` ends a turn that the API refused. */
export const codexFailure: FailureDetector = (event) =>
  isJson(event) && event.type === "turn.failed" && isJson(event.error)
    ? String(event.error.message)
    : undefined;

/** Antigravity: without a login it can refresh, it prints a link on stderr and waits a minute for a browser. It starts its stream only after that. */
export const antigravityConnection: ConnectionDetector = (event) => {
  if (typeof event === "string")
    return event.includes("Authentication required.") ? "lost" : undefined;
  return isJson(event) && event.event === "init" ? "ok" : undefined;
};

/** Antigravity: the final event of a run that an error ended. */
export const antigravityFailure: FailureDetector = (event) =>
  isJson(event) &&
  event.event === "result" &&
  isJson(event.result) &&
  event.result.status === "ERROR"
    ? String(event.result.error)
    : undefined;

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
