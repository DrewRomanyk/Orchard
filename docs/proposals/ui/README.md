# Proposal · The page, sixth mock

For Drew to try. Nothing here is built, and nobody has reviewed this version yet. Open [mock.html](mock.html) in a browser. The fifth mock is at `9b6226e`. This one answers the comments on it and keeps the rest. Drew likes it. Two small rounds are in it too, at the end of the table.

| Drew said on 2026-12-22 | In the mock |
|---|---|
| "The new task is really just a prompt", and the Lead asks and makes a proposal | New task has one field and the project. Links below it fill in a small and a large example. The Lead asks only what it must, with proposed answers. Then it shows the tasks, their steps, what waits for what and why, and what changes for tasks that exist, before and after. Accept it, ask for a change in words, or drop it. |
| Where a task goes, and what it waits for, is up to the Lead | There are no fields for it. New task on an initiative or a task passes that place on as a hint, which can be removed. The small example shows the Lead deciding otherwise. |
| Accept a proposal before a task exists | A proposal is dashed, says "nothing exists yet" and counts as no task. For a small task, proposal and design are shown in full and one tap accepts both. For a large one, each design comes later. |
| The same for a clean-up of many tasks | "Refactor the chart tasks" in Tide adds, changes, splits, moves and drops. Each row says what happens and whether a worker stops. A link below the list changes a task meanwhile, and the page asks again. |
| Needs you should say first where something belongs | A table: Where, Task, What you decide, Waiting since. It has filters for project and kind. In a narrow space the rows stack. |
| All work should show the project | It is grouped by project, then initiative. Grouped by state, each row names its project. |
| The theme seems to do nothing | It colors the whole page now. A small sample stands beside each name. |
| "Tools and settings of agents" is unclear | "Your own tools", with "Use mine" and "Leave mine out", and one sentence for each. |
| An icon for each kind in Needs you | The filter shows them, as it does for projects. An initiative that asks whether it is complete has a flag of its own. |
| "Plan" beside "design" is confusing | What the Lead suggests for the list of tasks is a proposal, everywhere. The design is the one document of a task. |
| A design with four parts | Outcome (with acceptance and scope), Approach (flow and architecture), Build (the steps, and how each is checked) and Rollout (merging, who gets it when, the way back, and what we watch). See "Open data from older versions" and "Draw charts with the new engine". |
| A rollout without metrics says nothing | Rollout names what we watch, what healthy means, how long at each step, when to stop and when to clean up, or why nothing needs watching. See the design of "Draw charts with the new engine". |
| The schedule is approved with the design, and then runs by itself | The stage Rollout of the same task shows the present step, the values, how much of the watching time has passed and what happens next. Pause and Turn off are always there while the flag is on. Links below let time pass or cross a limit. A link in its design shows the approval, with the sentence about the flag. |
| People can change the way of working | A project's settings hold workflow templates, with their phases and the parts of a design. One is the default. "Copy and change" makes a new one. |
| A workflow belongs to the task | Each task gets its own copy of the template, and its stages come from that copy. The Lead may fit it to the task and says what differs and why. "One place for chart settings", in the proposal "Refactor the chart tasks", has a stage Compare. If nothing differs, nothing is shown. |

## Decided, and now in the mock

- **Nothing exists before the owner accepts a proposal.** The prompt is kept. If the Lead is at its limit, the page says when it goes on.
- **Only the owner drops a task.** One tap may accept a whole list. Designs, threads and edits are kept, and a dropped task can come back.
- **What was shown is what is accepted.** If a task in the list changed since, nothing happens until the owner looks again.
- **An initiative with open tasks can be completed only after a warning.** It names each open task and what stays. Confirming drops them and stops their workers. An initiative asks by itself only once everything is merged and on for everyone.
- **An interrupted worker asks after 30 minutes**, or sooner if another task needs its place.
- **Merging is a step that can wait.** "Remove the old charts" can build now and merge once everyone has had the new charts for two weeks. A wait holds back a later step, never a worker that runs.
- **Settings hold templates, and a task has its own copy.** The proposal says what the Lead changed in it and why. Changing a template changes no task that exists.
- **Verify is important and stays in the default.**
- **Every task has a design, and a small one has a few lines,** accepted together with its proposal. Both small examples under New task show it.
- **Rollout is a stage only for a flag or another release in steps.** It comes after Review and merging.
- **The design holds the whole schedule of a rollout,** and approving it lets Orchard go through exactly these steps by itself while the values are healthy. It says when the flag and the old code are removed, too. A worker or a Lead never moves a flag.
- **Without a connector for the flag, Orchard asks at each step.**
- **A yes to a permission counts once**, for exactly the command shown. A changed command asks again.

## Proposed by the Lead, and shown in the mock

Drew has not confirmed these. They come from issues [10](https://github.com/DrewRomanyk/Orchard/issues/10) and [50](https://github.com/DrewRomanyk/Orchard/issues/50).

- **Only the owner can leave out Verify.** The Lead chooses how a task is checked, but never that it is not. Without Verify, a result reads "Nobody checked this". Removing it from a template says so at once, and so do the proposals and tasks that follow.
- **Rollout needs no worker and holds no place.** The owner can pause it or turn the flag off at any time.
- **Too little data holds the step. A crossed limit turns the flag off** and lands in Needs you, and going up again needs the owner.
- **Clean-up is a task that comes into being with the approval of the design.** "Remove the old charts" waits until everyone has had the flag for two weeks.
- **The task is done after a healthy day with everyone.** The clean-up waits longer than that, so the mock has a point of its own for it: "everyone has had its flag for two weeks".
- **If a worker finds out during Build that a flag is needed,** the design changes, the owner approves that, and the stage appears. The mock does not show it.
- **A design that names a flag and leaves out a part of the schedule cannot be approved.** The mock does not show it.

## Decide before building

- **How small is small?** One tap may accept proposal and design together. Somebody has to say when the Lead may offer that. The mock does it for one task that changes no other.
- **A template that several projects use.** Changing it changes new tasks in all of them. The mock does not say that.
- **What an owner's pause does to the watching time.** The mock does not say whether the day starts again after Go on. A crossed limit still turns a paused flag off.
- **Going up again after a crossed limit.** The mock starts with the first step and follows the same schedule. It does not ask for a repair first.
- **A dropped task with a flag that is on.** The mock stops the schedule and leaves the flag where it is. Nobody watches it then.
- **What makes a proposal old.** The Lead of this project proposes: the state, initiative, waits or design of a listed task changed. New code alone does not count. The mock compares state and initiative only.
- **Part of a list.** The mock accepts all or nothing. Leaving out one row needs a change in words, because the other rows may depend on it.
- **A dropped task that others wait for.** The Lead should propose in the same list what they wait for instead. The mock only says it on the waiting task.
- **Asking at once when all places are taken.** An interrupted worker then asks right away, because another task needs its place. That may feel too quick.
- **A dropped task whose code is merged.** Its code stays, and so does its flag as it was. The Lead should propose a task that finishes or removes it.
- **A design that the owner writes.** New task no longer has a form for it. The owner can paste a design as the prompt, and the Lead has to keep its words.
- **A terminal belongs to one run, not to a task.** A task can have runs on several machines, so the terminal names its machine and lets you switch. When the run's machine is gone, the terminal is gone too.
- **A terminal lets the owner change the worker's copy.** What the owner did there has to show up as theirs in the changes.
- **Handing over a thread passes on its text, not its permissions.** The Lead treats it as something to read.
- **What the runner cannot tell stays unknown.** Not every tool reports its context, agents or commands, or lets a worker be interrupted.
- **A command from a limit source runs as the owner.** Somebody has to vouch for the source. The mock shows the full command and asks each time. It never remembers a yes.
- **A folder without Git gets a repository only when the owner ticks a box.** Orchard then saves all files as the first version, so it must leave out secrets and very large files.
- **A corrected answer can come late.** The worker may have used the first one already. The mock says that the worker changes that work. Somebody has to check that it did.

## What the present contracts lack

| The mock shows | Issue |
|---|---|
| A Lead that takes a prompt, asks, makes a proposal and starts workers, a conversation with it, and a tool's own questions that it answers | [8](https://github.com/DrewRomanyk/Orchard/issues/8) |
| A proposal with versions that changes many tasks at once and is refused when it is old. Dropped tasks that can come back, split tasks, initiatives that the owner completes and opens again, and steps, also merging, that wait for a point of another task | [12](https://github.com/DrewRomanyk/Orchard/issues/12) |
| Links with stages, stacks of pull requests, and flags that turn on step by step, and a connector that reads values and sets a flag | [13](https://github.com/DrewRomanyk/Orchard/issues/13) |
| A rollout that follows the approved schedule, and its clean-up task | [50](https://github.com/DrewRomanyk/Orchard/issues/50) |
| A design in fields, what changed in it, one yes for a proposal and its design, templates that the page can choose and change, a copy for each task with what the Lead changed, and stages and parts that come from it | [10](https://github.com/DrewRomanyk/Orchard/issues/10) |
| A worker that goes on while its question waits, takes a new design or a corrected answer, and asks for permission | [5](https://github.com/DrewRomanyk/Orchard/issues/5), [6](https://github.com/DrewRomanyk/Orchard/issues/6) |
| Limits of any kind, and an action to change one | [16](https://github.com/DrewRomanyk/Orchard/issues/16) |
| Settings, the order of the sidebar, and the icon and color of a project | [28](https://github.com/DrewRomanyk/Orchard/issues/28) |
| Threads without a project, and handing one to a Lead, also in a new project | [29](https://github.com/DrewRomanyk/Orchard/issues/29) |
| The side panel with its tabs in order, terminal and browser | [30](https://github.com/DrewRomanyk/Orchard/issues/30) |
| Model, effort, context, agents and commands of a run, and interrupting it | [31](https://github.com/DrewRomanyk/Orchard/issues/31) |

Adding a project from the page, with what Orchard finds in the folder, is [issue 39](https://github.com/DrewRomanyk/Orchard/issues/39).

## Limits of the mock

Nobody answers in it. The Lead has a small proposal, a large one, one from a thread and one clean-up, all prepared. For any other prompt it shows a stand-in and says so. After "Ask for a change" it shows the same proposal as the next version. New tasks take their stages from the chosen template, but the prepared designs stay as they are. No worker goes beyond its first stage, so no result reads "Nobody checked this" yet. Time passes for the flag only with a link, and its values are made up. The terminal knows three commands, and changes are the same for every task. No page opens and no command runs. It reads no folder: five made-up ones stand for all cases, and any other counts as missing. It was tried in Chrome only. The map has not been tried with dozens of tasks. The font comes with a Mac, so Linux would show another one.
