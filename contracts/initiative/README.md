# Initiative, format 1

An initiative belongs to one project. It has a name and its tasks, and if the owner likes, a goal, how anybody can see that the goal is reached, and a day. A task belongs to one initiative or to none. The rules are in [decision 009](../../docs/decisions/009-waiting.md). The owner makes and ends it with [these taps](../waits/README.md#the-taps-that-a-page-needs).

| File | What it does |
|---|---|
| [plan](plan.schema.json), [example](plan.json) | The Lead proposes an initiative. The owner agrees to its goal, and only the owner changes it afterwards. Not built. |
| [comparison](comparison.schema.json), [example](comparison.json) | The Lead holds exactly these accepted results against the goal. It decides nothing. Not built. |

## How it ends

| It is | When |
|---|---|
| `empty` | It has no task, or all of them were dropped |
| `under_way` | At least one task is open |
| `asks` | Nothing in it is open any more, and at least one task is done. It is under Needs you. |
| `open_again` | The owner opened it again and nothing got done or was dropped since, so it does not ask twice |
| `completing` | The owner confirmed it, and at least one worker is not confirmed stopped |
| `completed` | The owner confirmed it, and every worker is confirmed stopped |

- **Only the owner completes it.** No agent has a tool for that, and no date or number of accepted tasks does it. No Lead is started to compare, so it also asks without a comparison.
- **A task is open until it is done or dropped.** So one that is accepted but not merged, or whose flag is not on for everyone, is open too. Done begins only when that is really read, and stays while its source cannot be read.
- **It stays completed until the owner opens it again.** New tasks go into an open initiative only. Taking back a result or taking up a dropped task opens it again, and the tap says so.

## Completing with open tasks

1. A warning names each open task and what stays as it is: what is merged stays merged, and a flag stays on as far as it is. It also names the tasks elsewhere that wait for one of them, and what is done but cannot be read now, with when it was last read.
2. The owner confirms that these tasks are dropped and their workers stopped, for exactly the tasks and states that were shown. If anything changed meanwhile, nothing happens and the page asks again.
3. In one step the confirmation is stored, the tasks are dropped and their workers are cut off. From then on nothing in it can start.
4. It is being completed until every worker is confirmed stopped, also after a restart. If one cannot be, the page names it.

Dropping keeps saves, unsaved edits, results and the log, as in [decision 009](../../docs/decisions/009-waiting.md#a-task-that-others-wait-for-is-dropped). Nothing that was merged is taken back, and no flag is changed.

[refused.json](refused.json) lists changes that make the examples invalid. [cases.json](cases.json) lists what each rule has to answer.
