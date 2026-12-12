# is-skill-ok

is-skill-ok checks whether a coding agent loads a skill on its own for a given prompt. It runs each prompt in the skill's `evals/` folder through Claude Code, Codex and Antigravity, using the CLIs signed in on your machine, and reports which should-trigger prompts loaded the skill and which should-not prompts stayed out.

## Check a skill

With Node.js 22.12 or later and at least one of `claude`, `codex` and `agy` signed in:

```sh
npx is-skill-ok ./skills/pit-stop
npx is-skill-ok ./skills/pit-stop --agents claude-code,codex --runs 3
```

```
pass   claude-code  trigger  which of my skills does Claude actually use?  [pit-stop]
pass   codex        skip     write a function that reverses a linked list in TypeScript
...
Claude Code: loaded pit-stop on 12/12 should-trigger prompts, stayed out of 7/7 should-not prompts
```

| Option            | Default                                                |                                                       |
| ----------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| `--agents <list>` | `claude-code,codex,antigravity`                        | The agents to run                                     |
| `--runs <n>`      | `1`                                                    | Runs per prompt                                       |
| `--jobs <n>`      | `3`                                                    | Agent processes at once, at most 3                    |
| `--model <model>` | `sonnet` for Claude Code, the CLI's own for the others | The model of every run                                |
| `--timeout <s>`   | `240`                                                  | Stops a run that has not loaded the skill             |
| `--logs <dir>`    | none                                                   | Keeps each run's JSON events, to read a session again |
| `--json`          |                                                        | Prints the results as JSON                            |

Every run uses your subscription's quota.

## The evals/ folder

`evals/triggers.yaml` lists the prompts:

```yaml
trigger:
  - set up my skills on the new laptop
  - ¿por qué mi agente gasta tantos tokens?
skip:
  - write a function that reverses a linked list in TypeScript
```

is-skill-ok also reads the cases of [`claude plugin eval`](https://code.claude.com/docs/en/plugins) in the same folder. A case is `evals/<case>/prompt.md`, whose body is the prompt, with graders in `evals/<case>/graders/*.md`. A case whose graders include `type: tool_used` with `tool: Skill` is a trigger case: with `max: 0` the skill must stay out, otherwise it must load. Other cases are left to `claude plugin eval`.

```md
---
type: tool_used
tool: Skill
min: 0
max: 0
arm: both
---
```

## How a run works

Each prompt runs once per agent in a new temporary project whose only project skill is the one under test, and stops at the first load of the skill or at the time limit.

| Agent       | Where the skill goes    | What counts as a load                                  | What is kept out                                                                                   |
| ----------- | ----------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Claude Code | `.claude/skills/<name>` | A `Skill` tool call with `skill: <name>`               | Your settings, skills, plugins and MCP servers (`--setting-sources project --strict-mcp-config`)   |
| Codex       | `.agents/skills/<name>` | A shell command that reads `<name>/SKILL.md`           | Everything in `~/.codex` but the login and model provider, and `~/.agents`, through a private home |
| Antigravity | `.agents/skills/<name>` | A tool step, such as `read_file`, on `<name>/SKILL.md` | Everything in `~/.gemini` but the CLI's Google login, through a private home                       |

The agents run read-only: Claude Code and Antigravity deny commands in print mode, and Codex runs in its `read-only` sandbox.

## License

MIT
