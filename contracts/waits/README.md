# What a task waits for, format 1

Proposal. The reasons are in [decision 009](../../docs/decisions/009-waiting.md). The [store](../../crates/store/src/waits.rs) keeps it. The Host shows it with each task, and the news at `GET /api/news`. The owner sets it with the taps below. The Lead has no tool for it yet.

**One step of a task waits for one point of another task.** Never a task for a task. The two can be in different projects and need no initiative.

| Step that waits | |
|---|---|
| `designing` | Writing the design and approving it |
| `phase` | One phase of the workflow, by its name |
| `merging` | Merging the accepted result |

| Point, in this order | Who can say so |
|---|---|
| `design_approved` | Orchard |
| `accepted`: every phase has an accepted result, or [the owner left it out](../../docs/decisions/012-who-decides.md#going-on-without-a-phase) | Orchard |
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
| Before the owner approved the plan for the first time | The Lead may rewrite its own waits and its own flag, but no flag that another task waits for. It may not loosen a wait or rename or take away a flag that the owner set. A stricter wait that it puts in place of one of the owner's counts as the owner's too. |

The Host refuses the whole list if a task waits for itself, a task or phase does not exist, a wait repeats what another one covers, a flag point is asked of a task without a flag, or it closes a circle. It says which, and for a circle it names every wait in it. A flag cannot be taken away while another task waits for its points.

## Who said that a point is reached

Each word about a point outside Orchard is kept with its source, its number, the accepted result and, for a flag, the flag's name. A word about another result or another flag counts for nothing.

1. Only the newest word of each source counts.
2. A no holds, unless the owner said yes after it. If both have the same number, the no holds.
3. A yes counts only while its source can still be read. An old no goes on counting.
4. If nobody who can be read says yes, the point is **unknown**. A step waits for it just as for a point that is not reached.
5. A point needs every point before it. If one of them has a no, that counts before one that is unknown. So a flag that is off is off, also if nobody knows about the merge.

**The number says when the answer changed, not when it was read.** It is the place of the word in the order in which everything was said. A source that gives the same answer again keeps its number, also after a time in which it could not be read. When it was last read is kept beside it and decides nothing. Otherwise the next look at an unchanged no would undo what the owner said about it. Only the owner's words get a new number each time, because the owner speaks about what is on screen now.

**The owner's yes is a yes to every point before it.** One tap is enough, and it does not depend on another source afterwards. So “on for everyone” stands when the flag connector fails later. Before the tap, the page shows every point that it sets and names each no that it overrules, with its source. The owner's no takes every later point with it.

A connector adds a source and changes no rule. It reports what it saw and never that a step may start.

**A merge brings its code only to a step that starts from the base branch**, which is the first phase of a task. A later phase starts from the accepted work of the phase before it, and Continue from the last save of its own phase. They may start once the merge is there, but they do not get that code by it. `notInBase` says only whether the repository shows the merge.

So the Host asks git whether the commit that a step would start from contains each accepted commit that it or a step before it waited for, and `startsWithout` of the phase says what is not there:

> “Alarms” is merged, but Verify starts from the work of Implement, which does not have it yet.

If no branch shows the merge, as after a squash or before the owner pulled it, or if the history is cut off, nobody can tell, and it says that instead. It says nothing about a task of another project, because that code never is in this one.

**Neither starts by itself, also not from the base branch.** `asksFirst` says so, and the owner can start it all the same:

| | The owner is asked |
|---|---|
| The merge is clearly missing | At every phase, because each time they may want to bring it in first |
| Nobody can tell | Once. Their tap on Start or Continue answers for the later phases of the task, which build on that start |
| Git gave no answer | It is an error and no question. Orchard tries again |

That one answer is about what was on screen. They are asked again if somebody gave another answer about the merge since, if the other task has another accepted result, or if the flag or the waits of this task changed. Orchard does not bring the merge in.

## What it says

A step that waits says in one sentence what for, and only then what the owner can do about it. If it waits for two points of one task, it names the later one. When a point is reached, the news says what that frees. When one is undone, it says what waits again and what goes on, because it has begun.

> Implement waits until “One command to install” is accepted and “Open older data” is merged.

> “Open older data” is merged. That frees Implement of “Update now”.

News is about the step that a task is at, which is the first one that is not finished. A task that is merged or dropped is at none. If one change reaches several points, the news names the last of them. If it undoes several, the news names the first.

**News needs a memory of what was said.** From the present state alone nobody can tell whether a point was reached before its source failed. So three things are stored for each task:

| Stored | Begins | Ends |
|---|---|---|
| The furthest point that was announced | When it is read as reached | When a point up to there does not stand any more. Then the one before it is stored. |
| Whether its step was last called free | When nothing holds it back. A step or a list that is new begins with what is true then, without news. | When something it waits for does not stand any more |
| Since when it is done | When it is read as done | When that does not stand any more |

A point **stands** if somebody said yes to it and nobody a no that counts, also while they cannot be read. So a source that fails says nothing and changes nothing here, and neither does a restart. If it comes back with the same answer, only what was not said yet is news. If it was all that held a step back, the news is “Nothing holds Implement of “Update now” back any more.”

**What was announced and since when a task is done belong to its result and its flag.** If the flag is added, renamed or removed, both begin anew in the same step:

- It is not done any more, until that is read again with the flag of now.
- The furthest announced point goes back to at most `merged`. No news says that the old flag was taken back.
- What was said about a flag of this name before counts for this only once it is read again. That stays so also if the task is dropped before that.
- A step that this frees or holds back is news, also without news about the task itself: “Implement of “Update now” waits again.”

**Who hears it.** The owner reads all of it at `GET /api/news`. A Lead gets the news that names a task of its project, with `take_messages`: what is newer than the last that a finished run of it was given, at most 30, and how many are left out before them. A run that dies was given nothing, so the next one gets the same again. News never starts a Lead.

**Dropping a task is news for whoever waits in vain.** If a step of an unfinished task waits for a point that the dropped one will not reach any more, the news names it: “Choose what Implement of “Update now” waits for instead.” That is so also if nothing was announced about the dropped task, or if it is merged and the step waits for more than that.

**A dropped task is not done.** If its merge is confirmed later, that frees others, and the task stays dropped until the owner takes it up.

## The taps that a page needs

Each carries what was on screen, as in [decision 005](../../docs/decisions/005-join.md). If any of it differs, nothing happens.

| Tap | Compared | The owner's own words and choices |
|---|---|---|
| `POST /api/projects/:id/initiatives` | | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id` | `version` | `name` `goal` `reachedWhen` `wantedBy` |
| `POST /api/initiatives/:id/complete` | `version` `results` `open` `unchecked` `waitedForBy` | |
| `POST /api/initiatives/:id/reopen` | `version` | |
| `POST /api/tasks/:id/initiative` | `was` | `initiativeId` |
| `POST /api/tasks/:id/waits` | `version` | `flag` `waits` |
| `POST /api/tasks/:id/waits/looser`, not there yet | `version` `proposal` | `decision` |
| `POST /api/tasks/:id/points` | `resultId` `flag` `newest` | `point` `reached` `note` |
| `POST /api/tasks/:id/read-again`, not there yet | `revision` `designs` | `note` |
| `POST /api/tasks/:id/drop` | `publication` `resultId` `stops` `waitedForBy` | `note` |
| `POST /api/tasks/:id/take-up` | `publication` `resultId` `opens` | |

`open` lists each open task with everything its state consists of: approval, result, the status of each phase, the worker that runs, and what is known about its merge and flag, with how far the flag is on. So the page asks again if 10% became 50%. `unchecked` lists each task that is done and cannot be read now, with when it was last read. `newest` is the highest number of a word on screen, because another answer always gets a higher one. `stops` are the workers that the tap stops, and `opens` is a completed initiative that it opens again.

Five taps that exist compare more:

| Tap | Also compared |
|---|---|
| Approve a design | `plan`, the version of the flag and the waits, because the owner approves the whole plan |
| Start, Continue | `plan`. What the step waits for is read again right before it starts. |
| Start by itself | `plan`. A later change of the flag or the waits [ends it](../../docs/decisions/003-dispatch.md#what-the-owner-approved-beforehand). |
| Reopen a phase | `opens` |

When the owner agrees to a looser list, all the checks above run again, also the one for circles. Another task can have got a wait since the Lead asked.

## Checks

[refused.json](refused.json) lists changes that make the example invalid. [cases.json](cases.json) lists who said what, which number a word gets, what the owner's tap sets, which steps wait and in which words, what the news says, which changes the Lead may make, which lists are a circle and what happens to a step that already runs. The [rules in Rust](../../crates/core/src/cases.rs) are tested against the same cases, and the [store](../../journeys/wait-for-others.rs) plays those about news on real tasks, also with a restart before each event.
