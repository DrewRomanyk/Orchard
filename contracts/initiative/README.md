# Initiative, format 1

Proposal. The rules are in [decision 009](../../docs/decisions/009-waiting.md). Nothing is stored or offered yet.

An initiative belongs to one project. It has a name, a goal, how anybody can see that the goal is reached, an optional day and its tasks. A task belongs to one initiative or to none.

| File | Who sends it | What it does |
|---|---|---|
| [plan](plan.schema.json), [example](plan.json) | The Lead | Proposes an initiative. The owner agrees to its goal, and only the owner changes it afterwards. |
| [comparison](comparison.schema.json), [example](comparison.json) | The Lead | Holds what was accepted against the goal. It decides nothing. |

## How it ends

| It is | When |
|---|---|
| `empty` | It has no task that is open or accepted |
| `under_way` | At least one task is neither accepted nor dropped |
| `asks` | Its last task was accepted or dropped, and at least one was accepted. It is under Needs you. |
| `open_again` | The owner opened it again and nothing was accepted or dropped since, so it does not ask twice |
| `completed` | The owner completed it |

- **Only the owner completes it.** No agent has a tool for that, and no date or number of accepted tasks does it.
- **It asks also without a comparison.** Then it says that the Lead has not compared yet. No Lead is started for it, because [decision 003](../../docs/decisions/003-dispatch.md#who-can-start-work-automatically) does not allow that.
- **A comparison names the results it is about.** If the accepted results are not exactly those any more, it is shown as outdated.
- **It can be completed with open tasks.** The tap names every task that is neither accepted nor dropped. If the list is different by then, nothing happens. These tasks go on in the project, and nothing is stopped.
- **It stays completed until the owner opens it again,** even if a result is taken back. The page then says so. New tasks go into an open initiative only.

[refused.json](refused.json) lists changes that make the examples invalid. [cases.json](cases.json) lists what each rule has to answer. The Host also checks that the day exists, because the schema knows only its form.
