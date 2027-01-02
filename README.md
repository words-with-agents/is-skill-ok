# is-skill-ok

Check if Claude Code, Codex or Antigravity signals a skill load for a prompt.

- Preview cases locally without quota.
- Live runs use your CLIs. `is-skill-ok` adds no OS sandbox. Only Codex gets `--sandbox read-only`.

Requires Node.js 22.12+.

## Preview the cases

1. Build (Git, Node 24, pnpm 12). Stay at checkout root.

```sh
git clone --depth 1 https://github.com/words-with-agents/is-skill-ok.git
cd is-skill-ok
pnpm install --frozen-lockfile
pnpm build
```

2. Save `SKILL.md` (frontmatter `name`) and `evals/triggers.yaml` cases (`trigger` loads, `skip` stays out).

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

3. Save `example.mjs`.

```js
import { readSkillEvals } from "is-skill-ok";
const evals = await readSkillEvals("./skills/pit-stop");
console.log(JSON.stringify(evals, null, 2));
```

4. Run.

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

Next: [Live check](#check-one-agent) or [folder cases](#add-folder-cases).

```text
Run only the local example.mjs preview in https://github.com/words-with-agents/is-skill-ok#readme and show its JSON output without launching any agent.
```

## Check one agent

Live runs spend quota, needing Git and signed-in selected CLIs (`claude`, `codex`, `agy`). Defaults attempt all three. Missing logins can fail.

Runs `claude` twice (iterate: `--runs 1`, max `3` jobs).

```sh
node dist/cli.mjs ./skills/pit-stop --agents claude-code --jobs 1
```

Simulated scores show formatting only.

```text
pass   claude-code  trigger  why does my agent spend so many tokens?  [pit-stop]
pass   claude-code  skip     what is the capital of Australia?

Claude Code: loaded pit-stop on 1/1 should-trigger prompts, stayed out of 1/1 should-not prompts
```

Target detection passes `trigger`, fails `skip`. Otherwise, `skip` passes unless timeout, disconnection at exit, an API error such as a usage limit or an expired login, or missing JSON causes `ERROR`. Mismatches show `FAIL`. All pass exits `0`, else `1`.

Setup errors exit `1` and print to stderr by default. With `--json`, they print `{"ok": false, "error": "..."}` to stdout and leave stderr empty. Completed evaluations print `skill`, `scores` and `results` as JSON even when a case fails.

Agents get up to 30 seconds to reconnect. After a connection error, or Claude Code retries that all fail, later runs stop at the first failed request until that agent gets a reply.

## Add folder cases

Optional `triggers.yaml` works beside [`claude plugin eval`](https://code.claude.com/docs/en/plugins) folders (`evals/<case>/prompt.md`, `graders/*.md`). The first filename-sorted `type: tool_used`, `tool: Skill` grader sets `skip` for numeric `max: 0`, else `trigger`. Cases without one are ignored.

Add six files. YAML triggers precede skips, then folders.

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

Temporary Git projects inherit your environment and contain only this skill, without `evals`, `node_modules` or `.git`. Detection or post-setup timeout sends process-group `SIGTERM` without forced kill.

| Agent       | Skill                   | Load signal                                     | Home and limits                                                                                                                                                                                                     |
| ----------- | ----------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | `.claude/skills/<name>` | Assistant `Skill` (`input.skill`)               | Caller home (OAuth), `--setting-sources project`, `--strict-mcp-config`, print mode                                                                                                                                 |
| Codex       | `.agents/skills/<name>` | Command mentions `<name>/SKILL.md` (unverified) | Private `HOME`/`CODEX_HOME` with `auth.json`, `config.toml` top-level `model*`/`model_providers.*` (headers too) from `CODEX_HOME`/`~/.codex`, `--sandbox read-only`; databases in `/dev/shm`, else the temp folder |
| Antigravity | `.agents/skills/<name>` | Tool parameter matches `<name>/SKILL.md`        | Private home with `~/.gemini/antigravity-cli/antigravity-oauth-token`, print mode                                                                                                                                   |

## Options

| Flag              | Default                             | Effect                                                                                                                     |
| ----------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `--agents <list>` | `claude-code,codex,antigravity-cli` | Comma-separated IDs (aliases such as `claude` work)                                                                        |
| `--runs <n>`      | `1`                                 | Runs/prompt/agent                                                                                                          |
| `--jobs <n>`      | `3`                                 | Parallel (`1`–`3`)                                                                                                         |
| `--model <model>` | `sonnet` (Claude), CLI default      | Same model, all agents                                                                                                     |
| `--timeout <s>`   | `240`                               | Seconds to `SIGTERM`                                                                                                       |
| `--logs <dir>`    | none                                | Overwrites `<dir>/<agent>/<index>-<case>.run<n>.jsonl`. Nonblank newline-terminated stdout, including non-JSON. No stderr. |
| `--json`          | off                                 | JSON (`skill`, `scores`, `results`)                                                                                        |
| `-h`, `--help`    | —                                   | Usage, exit `0`, no runs                                                                                                   |

## License

MIT
