# is-skill-ok

Checks whether a coding agent loads a skill on its own for each prompt in the skill's `evals/` folder, in Codex, Claude Code and Antigravity, through the CLIs signed in on the machine. One library (`src/index.ts`) and one CLI (`src/cli.ts`, built to `dist/cli.mjs`).

## Rules

- **No backwards compatibility.** When a format, flag, name or behaviour changes, delete the old one in the same change.
- Agent runs use the user's own signed-in CLIs, never an API key.
- Eval runs cost real subscription quota: iterate with `--runs 1` and at most 3 agent runs at once.

## Agents

- Each agent is one entry in `src/agents.ts` (how to launch it in a throwaway project and home) and one detector in `src/detect.ts` (which JSON event means the skill loaded).
- Detector fixtures in `test/fixtures/` are real event logs from `--logs`, with the home path replaced by `/home/user`. Replace them with new real logs when a CLI changes its output, never hand-edit them.
- `~/.codex/config.toml` can hold secret provider headers: read only the keys you need from it, never print or commit the whole file.

## Quick checks

| Change                        | Command                                   |
| ----------------------------- | ----------------------------------------- |
| One module                    | `pnpm build && pnpm test run test/<file>` |
| Lint and format changed files | `vp check --fix <files>`                  |
| Lint, format and types        | `pnpm check`                              |
| Everything before a PR        | `pnpm ready`                              |

## Conventions

- Comments say why, never what.
- A `catch` that swallows an error says why in one line.
- A fallback needs a caller that produces that input.
- Commit messages and PR titles are conventional commits: `type(scope): summary`, lowercase after the colon.
- Keep plans, notes and status reports out of the repository.
- Follow [docs/STRUCTURE.md](docs/STRUCTURE.md) for the README sections, examples and length.
