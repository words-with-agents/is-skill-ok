# is-skill-ok

Check if Claude Code, Codex or Antigravity signals a skill load for a prompt.

- Preview cases locally without quota.
- Live runs use your CLIs without an OS sandbox.

Requires Node.js 22.12+.

## Preview the cases

Start an npm project with `{}` in `package.json`.

1. Install `is-skill-ok`.

```sh
npm install is-skill-ok
```

2. Save `SKILL.md` (frontmatter `name`) and `evals/triggers.yaml`: `trigger` loads, `skip` stays out.

`skills/pit-stop/SKILL.md`

```md
---
name: pit-stop
description: Use when the user wants to tune their agents.
---

# Pit stop
```

`skills/pit-stop/evals/triggers.yaml`

```yaml
trigger:
  - why does my agent spend so many tokens?
skip:
  - what is the capital of Australia?
```

3. Save `example.mjs` to inspect cases without agents.

```js
import { readSkillEvals } from "is-skill-ok";
const evals = await readSkillEvals("./skills/pit-stop");
console.log(JSON.stringify(evals, null, 2));
```

4. Run it.

```sh
node example.mjs
```

```json [Output]
{
  "skill": "pit-stop",
  "dir": "./skills/pit-stop",
  "cases": [
    {
      "id": "triggers.yaml:trigger:1",
      "prompt": "why does my agent spend so many tokens?",
      "expected": "trigger"
    },
    {
      "id": "triggers.yaml:skip:1",
      "prompt": "what is the capital of Australia?",
      "expected": "skip"
    }
  ]
}
```

Next: [Check](#check-one-agent) for live runs, or [Folders](#add-folder-cases) for case folders.

```text
Run only the local example.mjs preview in https://github.com/words-with-agents/is-skill-ok#readme and show its JSON output without launching any agent.
```

## Check one agent

Live runs need `git`, quota and signed-in CLIs (`claude`, `codex`, `agy`). Omitting `--agents` runs all three, so missing logins can fail.

This runs `claude` twice (iterate with `--runs 1`, max 3 jobs).

```sh
npx is-skill-ok ./skills/pit-stop --agents claude-code --jobs 1
```

This fixture simulates format only, not live scores.

```text
pass   claude-code  trigger  why does my agent spend so many tokens?  [pit-stop]
pass   claude-code  skip     what is the capital of Australia?

Claude Code: loaded pit-stop on 1/1 should-trigger prompts, stayed out of 1/1 should-not prompts
```

`FAIL` marks mismatches and `ERROR` logs failures (flattened newlines). A `skip` passes without a load given any nonblank newline-terminated stdout line, even non-JSON or nonzero exit. Exits `0` if all pass, else `1` (stderr setup errors even with `--json`).

## Add folder cases

Optional `triggers.yaml` works beside [`claude plugin eval`](https://code.claude.com/docs/en/plugins) folders (`evals/<case>/prompt.md`, `graders/*.md`). The first sorted `type: tool_used`, `tool: Skill` grader sets `skip` for numeric `max: 0`, else `trigger`, ignoring others.

Add these six files and run `node example.mjs` (YAML triggers, skips, then folders).

`skills/pit-stop/evals/stays-out/prompt.md`

```md
---
max_turns: 3
---

reverse a linked list
```

`skills/pit-stop/evals/stays-out/graders/no-skill.md`

```md
---
type: tool_used
tool: Skill
min: 0
max: 0
arm: both
---
```

`skills/pit-stop/evals/loads/prompt.md`

```md
set up my skills on the new laptop
```

`skills/pit-stop/evals/loads/graders/skill.md`

```md
---
type: tool_used
tool: Skill
---
```

`skills/pit-stop/evals/other/prompt.md`

```md
evaluate the result
```

`skills/pit-stop/evals/other/graders/criteria.md`

```md
---
type: llm
---
```

```sh
node example.mjs
```

```json [Output]
{
  "skill": "pit-stop",
  "dir": "./skills/pit-stop",
  "cases": [
    {
      "id": "triggers.yaml:trigger:1",
      "prompt": "why does my agent spend so many tokens?",
      "expected": "trigger"
    },
    {
      "id": "triggers.yaml:skip:1",
      "prompt": "what is the capital of Australia?",
      "expected": "skip"
    },
    {
      "id": "loads",
      "prompt": "set up my skills on the new laptop",
      "expected": "trigger"
    },
    {
      "id": "stays-out",
      "prompt": "reverse a linked list",
      "expected": "skip"
    }
  ]
}
```

## Agent behavior

Each run creates a temporary Git project with only this skill, inheriting your environment. First load or post-setup timeout sends process-group `SIGTERM` (no forced kill).

| Agent       | Skill                   | Load signal                                     | Home and limits                                                                                                                               |
| ----------- | ----------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | `.claude/skills/<name>` | Assistant `Skill` (`input.skill`)               | Caller home (OAuth), `--setting-sources project`, `--strict-mcp-config`, print mode                                                           |
| Codex       | `.agents/skills/<name>` | Command mentions `<name>/SKILL.md` (unverified) | Private `HOME`/`CODEX_HOME` with `auth.json`, `model*`, `model_providers.*` (headers too) from `CODEX_HOME`/`~/.codex`, `--sandbox read-only` |
| Antigravity | `.agents/skills/<name>` | Tool parameter matches `<name>/SKILL.md`        | Private home with `~/.gemini/antigravity-cli/antigravity-oauth-token`, print mode                                                             |

## Options

| Flag              | Default                         | Effect                                                                                           |
| ----------------- | ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `--agents <list>` | `claude-code,codex,antigravity` | Agents                                                                                           |
| `--runs <n>`      | `1`                             | Runs/prompt                                                                                      |
| `--jobs <n>`      | `3`                             | Parallel (`1`–`3`)                                                                               |
| `--model <model>` | `sonnet` (Claude), CLI default  | Model                                                                                            |
| `--timeout <s>`   | `240`                           | Seconds to `SIGTERM`                                                                             |
| `--logs <dir>`    | none                            | Overwrites `<dir>/<agent>/<case>.run<n>.jsonl` (stdout plus non-JSON, no stderr, exposes events) |
| `--json`          | off                             | JSON (`skill`, `scores`, `results`)                                                              |
| `-h`, `--help`    | —                               | Usage, exit `0`, no runs                                                                         |

## License

MIT
