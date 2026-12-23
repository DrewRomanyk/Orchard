# What a task waits for, format 1

Proposal. The reasons are in [decision 009](../../docs/decisions/009-waiting.md). Nothing is stored or offered yet.

**One step of a task waits for one point of another task.** Never a task for a task. The two can be in different projects and need no initiative.

| Step that waits | |
|---|---|
| `designing` | Writing the design and approving it |
| `phase` | One phase of the workflow, by its name |
| `merging` | Merging the accepted result |

| Point, in this order | Who can say so |
|---|---|
| `design_approved` | Orchard |
| `accepted`: every phase has an accepted result | Orchard |
| `merged` | The project's repository, a connector or the owner |
| `flag_some`, `flag_everyone` | A connector or the owner |
| `done`: merged, and on for everyone if there is a flag | Worked out from the others |

A point is reached only if every point before it is reached too. A wait counts for its step and for every step after it.

## What the Lead sends

The [plan](plan.schema.json) with an [example](example.json). It is the whole list of a task, with a reason for each wait. `{ "on": "migrate", "why": "…" }` alone means that the first phase waits until `migrate` is merged. Designing then waits for nothing. `flag` names the feature flag behind which the change ships, or is `null`.

| Change | What happens |
|---|---|
| Stricter: everything that waited still waits as long or longer | It counts at once, and the owner sees it |
| Looser in any part, or the flag is renamed or taken away | The old list stays in force. The owner is asked with the reason. |
| Before the owner approved the plan for the first time | The Lead may rewrite its own waits, but not loosen one that the owner set |

The Host refuses the whole list if a task waits for itself, a task or phase does not exist, a wait repeats what another one covers, a flag point is asked of a task without a flag, or it closes a circle. It says which, and for a circle it names every wait in it. A flag cannot be taken away while another task waits for its points.

## Who said that a point is reached

Each word about a point outside Orchard is kept with its source, its time, the accepted result and, for a flag, the flag's name. A word about another result or another flag counts for nothing.

1. Only the newest word of each source counts.
2. A no holds, unless the owner said yes after it.
3. A yes counts only while its source can still be read. An old no goes on counting.
4. If nobody says yes, the point is **unknown**. A step waits for an unknown point just as for one that is not reached.

A connector adds a source and changes no rule. It reports what it saw and never that a step may start.

## What it says

A step that waits says in one sentence what for, and only then what the owner can do about it. When a point is reached, the news says what that frees. When one is undone, it says what waits again and what goes on, because it has begun.

> Implement waits until “One command to install” is accepted and “Open older data” is merged.

> “Open older data” is merged. That frees Implement of “Update now”.

A source that merely cannot be read makes no such news. The step waits and says that Orchard cannot see it.

## The taps that a page needs

Each carries what was on screen, as in [decision 005](../../docs/decisions/005-join.md). If any of it differs, nothing happens.

| Tap | Compared | The owner's own words and choices |
|---|---|---|
| `POST /api/projects/:id/initiatives` | | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id` | `version` | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id/complete` | `version` `results` `open` `waitedForBy` | |
| `POST /api/initiatives/:id/reopen` | `version` | |
| `POST /api/tasks/:id/initiative` | `was` | `initiativeId` |
| `POST /api/tasks/:id/waits` | `version` | `flag` `waits` |
| `POST /api/tasks/:id/waits/looser` | `version` `proposal` | `decision` |
| `POST /api/tasks/:id/points` | `resultId` `flag` `words` | `point` `reached` `note` |
| `POST /api/tasks/:id/read-again` | `revision` `designs` | `note` |
| `POST /api/tasks/:id/drop` | `publication` `resultId` `stops` `waitedForBy` | `note` |
| `POST /api/tasks/:id/take-up` | `publication` `resultId` `opens` | |

`open` lists each open task with everything its state consists of: approval, result, the status of each phase, the worker that runs, and what is known about its merge and flag. `stops` are the workers that the tap stops, and `opens` is a completed initiative that it opens again. Approving a design also compares `waits`, because the owner approves both together. Start and Continue also compare it. What a step waits for is read again right before it starts.

## Checks

[refused.json](refused.json) lists changes that make the example invalid. [cases.json](cases.json) lists who said what, which steps wait and in which words, what the news says, which changes the Lead may make, which lists are a circle and what happens to a step that already runs. The [rules in Rust](../../crates/core/src/cases.rs) are tested against the same cases.
