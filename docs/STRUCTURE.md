# is-skill-ok documentation

A skill author needs to inspect the exact cases before spending quota. During the first week they choose agents and decide how much confidence to put in the reported score.

Site total: at most 371 words of prose and tables

| Page        | Kind  | Title       | Budget | Table words | Holds                                                                                               |
| ----------- | ----- | ----------- | -----: | ----------: | --------------------------------------------------------------------------------------------------- |
| `README.md` | entry | is-skill-ok |    244 |         127 | Use “Preview the cases” as the first working example. Follow it with the tasks and reference below. |

## Sections in reading order

The budget counts prose. The table column estimates the words in tables. Code and its output count separately. Start with one working example, show the result and link to the next tasks. Keep the requirements for each task beside its first step.

| Section           | Kind        | Prose | Tables | Holds                                                                                                                                                                                                                                                              |
| ----------------- | ----------- | ----: | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| is-skill-ok       | entry       |    38 |      0 | A load signal and its limits, supported agents and Node 22.12+.                                                                                                                                                                                                    |
| Preview the cases | quick start |    42 |      0 | Build from a fresh checkout. Define case, trigger and skip. Link to running one agent and folder cases.                                                                                                                                                            |
| Check one agent   | guide       |    82 |      0 | Local CLI, cost, prerequisites, explicit selection, scores, FAIL, ERROR and exit codes.                                                                                                                                                                            |
| Add folder cases  | guide       |    53 |      0 | Explain YAML before folders. Reuse the local preview with the two-prompt file. Link `claude plugin eval`. Show prompt and grader paths, first matching sorted grader, numeric `max: 0` for skip. Ignore other cases. Verify the four cases with the original YAML. |
| Agent behavior    | reference   |    26 |     60 | Temporary Git project, signal and copied data by agent, inherited environment, CLI restrictions and termination limits.                                                                                                                                            |
| Options           | reference   |     1 |     67 | Seven flags, help, defaults, ranges, JSON and privacy.                                                                                                                                                                                                             |
| License           | reference   |     2 |      0 | MIT.                                                                                                                                                                                                                                                               |

Leave alternate invocations, internal filename formatting and the full type catalog out. Distinguish the free preview from a run that uses an agent account.
