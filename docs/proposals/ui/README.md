# Proposal · The page, fifth mock

For Drew to try. Nothing here is built, and nobody has reviewed this version yet. Open [mock.html](mock.html) in a browser. The fourth mock is at `b28ed5a`. This one answers the comments on it and keeps the rest.

| Drew said on 2026-12-22 | In the mock |
|---|---|
| Completing an initiative, perhaps with a button | When the last task is accepted, the Lead asks under Needs you. It shows the goal, what was delivered and what is open, with Complete and Add work. Accept "Print a month on one page" in Tide to see it. It leaves the sidebar only after Complete, and its page can open it again. |
| Interrupted workers keep their place | "5 of 5 places taken" on the project lists who holds one. "Shorter lines in the log" was left since yesterday, so it asks under Needs you: go on, or free its place. |
| More icons and any color for projects | One picker in the project's settings and wherever a project is made. It has icons, a search, any emoji, the initials, eight colors and a free one. What stands on the color turns black or white, and the picker says when a color is hard to see. |
| A clear way to make a project | "New project" in the sidebar and in search. It asks for a folder or address, a name with its icon, and a Lead. It shows what it found. Choose from the list to see a folder without Git, one with unsaved changes and one that is already a project. |
| A plain way to make a task | "New task" in the sidebar, on a project and an initiative, in their menus, in search, and with Option N. The Lead writes the design, or Drew does. Telling the Lead leads to the same. Nothing starts before Drew approves. |
| Turn a thread into a task in a new project | The project list ends with "New project". The same fields open in place, and the message stays. |
| What a task waits for | One step waits for one point of another task, as in [issue 12](https://github.com/DrewRomanyk/Orchard/issues/12). "Update now, or at a set time" is being designed while its build waits. "Faster charts" goes on while a flag is on for 10%. Waiting longer counts at once. Starting earlier asks first. |
| Questions that a tool asks by itself | "Run checks in a Linux sandbox" has one in its thread. The Lead answered and says from what. Drew can correct it. "Name the lines in a chart" also asks for permission, and that goes to Drew. |

## Decide before building

- **A terminal belongs to one run, not to a task.** A task can have runs on several machines, so the terminal names its machine and lets you switch. When the run's machine is gone, the terminal is gone too.
- **A terminal lets the owner change the worker's copy.** What the owner did there has to show up as theirs in the changes.
- **Handing over a thread passes on its text, not its permissions.** The Lead treats it as something to read.
- **What the runner cannot tell stays unknown.** Not every tool reports its context, agents or commands, or lets a worker be interrupted.
- **A command from a limit source runs as the owner.** Somebody has to vouch for the source. The mock shows the full command and asks each time. It never remembers a yes.
- **Decided on 2026-12-22, and different from the mock:** an initiative cannot be completed while something is open. A warning names each open task, and confirming it cancels them and stops their workers.
- **Decided, and different from the mock:** an interrupted worker asks after 30 minutes, or sooner if another task needs its place.
- **A folder without Git gets a repository only when the owner ticks a box.** Orchard then saves all files as the first version, so it must leave out secrets and very large files.
- **A corrected answer can come late.** The worker may have used the first one already. The mock says that the worker changes that work. Somebody has to check that it did.
- **Decided:** a yes to a permission counts once, for exactly the command shown. A changed command asks again.
- **Merging cannot wait on its own yet.** The Lead may want to build now and merge once a flag is on for everyone. The mock can say that only in words.

## What the present contracts lack

| The mock shows | Issue |
|---|---|
| A Lead that plans and starts workers, a conversation with it, and a tool's own questions that it answers | [8](https://github.com/DrewRomanyk/Orchard/issues/8) |
| Initiatives that the owner completes and opens again, and steps that wait for a point of another task | [12](https://github.com/DrewRomanyk/Orchard/issues/12) |
| Links with stages, stacks of pull requests, and flags that turn on step by step | [13](https://github.com/DrewRomanyk/Orchard/issues/13) |
| A design in fields, what changed in it, and one that the owner writes | [10](https://github.com/DrewRomanyk/Orchard/issues/10) |
| A worker that goes on while its question waits, takes a new design or a corrected answer, and asks for permission | [5](https://github.com/DrewRomanyk/Orchard/issues/5), [6](https://github.com/DrewRomanyk/Orchard/issues/6) |
| Limits of any kind, and an action to change one | [16](https://github.com/DrewRomanyk/Orchard/issues/16) |
| Settings, the order of the sidebar, and the icon and color of a project | [28](https://github.com/DrewRomanyk/Orchard/issues/28) |
| Threads without a project, and handing one to a Lead, also in a new project | [29](https://github.com/DrewRomanyk/Orchard/issues/29) |
| The side panel with its tabs in order, terminal and browser | [30](https://github.com/DrewRomanyk/Orchard/issues/30) |
| Model, effort, context, agents and commands of a run, and interrupting it | [31](https://github.com/DrewRomanyk/Orchard/issues/31) |

Adding a project from the page, with what Orchard finds in the folder, has no issue yet.

## Limits of the mock

Nobody answers in it, the terminal knows three commands, and changes are the same for every task. No page opens and no command runs. It reads no folder: five made-up ones stand for all cases, and any other counts as missing. For a new task it cannot write the design, and says so. Dragging was tried with a mouse in Chrome only. The map has not been tried with dozens of tasks. The font comes with a Mac, so Linux would show another one.
