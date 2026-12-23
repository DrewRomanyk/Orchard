# Initiative, format 1

Proposal. The rules are in [decision 009](../../docs/decisions/009-waiting.md). The [store](../../crates/store/src/initiatives.rs) keeps an initiative and how it ends, and not yet a comparison. The Host shows it at `GET /api/initiatives`. The owner makes and ends it with [these taps](../waits/README.md#the-taps-that-a-page-needs). The Lead has no tool for it yet.

An initiative belongs to one project. It has a name, a goal, how anybody can see that the goal is reached, an optional day and its tasks. A task belongs to one initiative or to none.

| File | Who sends it | What it does |
|---|---|---|
| [plan](plan.schema.json), [example](plan.json) | The Lead | Proposes an initiative. The owner agrees to its goal, and only the owner changes it afterwards. |
| [comparison](comparison.schema.json), [example](comparison.json) | The Lead | Holds what was accepted against the goal. It decides nothing. |

## How it ends

| It is | When |
|---|---|
| `empty` | It has no task, or all of them were dropped |
| `under_way` | At least one task is open |
| `asks` | Nothing in it is open any more, and at least one task is done. It is under Needs you. |
| `open_again` | The owner opened it again and nothing got done or was dropped since, so it does not ask twice |
| `completing` | The owner confirmed it, and at least one worker is not confirmed stopped |
| `completed` | The owner confirmed it, and every worker is confirmed stopped |

- **Only the owner completes it.** No agent has a tool for that, and no date or number of accepted tasks does it.
- **It asks once nothing in it is open.** Issue 12 first said that it asks when the last task is accepted. A yes would then cancel merges that are still on their way, so Drew changed this on 2026-12-22.
- **It asks also without a comparison.** Then it says that the Lead has not compared yet. No Lead is started for it, because [decision 003](../../docs/decisions/003-dispatch.md#who-can-start-work-automatically) does not allow that.
- **A comparison names the results it is about.** If the accepted results are not exactly those any more, it is shown as outdated.
- **It cannot be completed while something is open.** A task is open until it is done or dropped. So one that is accepted but not merged, or whose flag is not on for everyone, is open too. The owner can tap Complete earlier and gets the warning below. A task gets done only when that is really read. It stays done while its source cannot be read, and ends being done with a real no, with another flag or when it is dropped.
- **It stays completed until the owner opens it again.** New tasks go into an open initiative only, so one that is being completed refuses them too. Taking back a result or taking up a dropped task needs it open too, so that tap says it and opens it again. What was dropped stays dropped until the owner takes it up.
- **What counts is when a task got done, and not when it came in.** So an initiative that was opened again does not ask because of a task that was done before that. The owner moved it there and can tap Complete at any time.

## Completing with open tasks

1. A warning names each open task and what stays as it is, for example “Draw with the new engine” is merged and stays merged. Its flag stays on for 10%. It says how far a flag is on whenever the flag itself can be read, also if nobody knows about the merge. If an earlier result was merged and nobody said that this was undone, it says that this stays merged too. It also names the tasks elsewhere that wait for one of them.
   A task that is done but cannot be read now is not open and is not cancelled. The warning names it too, with when it was last read, because its merge may have been undone since. The owner may confirm all the same.
2. The owner confirms that these tasks are cancelled and their workers stopped. That is one action for exactly the tasks and states that were shown. If a task was added or changed its state meanwhile, or another one cannot be read, nothing happens and the page asks again.
3. In one step the confirmation is stored, the tasks are dropped and their workers are cut off. From then on nothing in it can start.
4. It is being completed until every worker is confirmed stopped. The confirmation is stored, so a restart changes nothing: the next Host stops what is left. If a worker cannot be confirmed stopped, the page names it. The owner can open the initiative again at any time, also then.

Cancelling a task is dropping it, as in [decision 009](../../docs/decisions/009-waiting.md#a-task-that-others-wait-for-is-dropped). Its saves, unsaved edits, results and log are kept and can be read, as after a stop. Nothing that was merged is taken back, and no flag is changed.

[refused.json](refused.json) lists changes that make the examples invalid. [cases.json](cases.json) lists what each rule has to answer. The Host also checks that the day exists, because the schema knows only its form.
