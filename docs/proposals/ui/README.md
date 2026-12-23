# Proposal · The page, third mock

For Drew to try. Nothing here is built, and nobody but the Lead has reviewed it. Open [mock.html](mock.html) in a browser. Drew called the second mock, at `6352f19`, a good first start. This one answers the comments on it.

| Drew said on 2026-12-22 | In the mock |
|---|---|
| Limits need a contract for each row | Any source brings its own rows. Each has a name, what it covers, used, total, unit, when it starts again and when it was read. |
| Settings with more than limits | A Settings page: time, look, accessibility, limits, accounts and shortcuts. All of the first three work. |
| Each state folds on its own | One small button for each quiet state, with its number. Snoozed is a state of its own. |
| Always let me type an answer | "Something else" is on every question |
| Link the artifacts, and show what changed | The approval names each document and what changed in it. It opens beside the task, with only the changes or everything. |
| Pull requests that build on each other | Shown in the order they merge, and those that stand alone apart. One sentence says what happens next. |
| Where a pull request or flag stands | Both move through stages. One shape serves pull requests, flags and whatever a connector brings. |
| Thread: model, effort, context, agents, commands | A bar above each thread. A change counts from the next message. |
| Icons and settings for projects | A Settings tab in each project |
| Rearranging | Drag, or Alt and the arrow keys. It changes only the view, never what the Lead does first. |
| Threads without a project | Their own section with the same states. "Turn into a task" hands the thread to a Lead, who writes a design for approval. |
| Logo and arrows in the sidebar, Search with its icon | Done |
| A side panel that is kept for each task or project | It remembers its tabs. Empty, it suggests what fits: thread, design, pull requests, flag, terminal, browser. Documents elsewhere open in the browser. |
| Green, not purple | Green is Orchard and what you can do. Amber, as the fruit in the logo, means that something needs you. Blue is being worked on. Three themes to choose from. |

## Decide before building

- **A terminal belongs to one run, not to a task.** A task can have runs on several machines, so the terminal names its machine and lets you switch. When the run's machine is gone, the terminal is gone too.
- **A terminal lets the owner change the worker's copy.** What the owner did there has to show up as theirs in the changes.
- **Handing over a thread passes on its text, not its permissions.** The Lead treats it as something to read.
- **What the runner cannot tell stays unknown.** Not every tool reports its context, agents or commands.

## What the present contracts lack

| The mock shows | Issue |
|---|---|
| A Lead that plans and starts workers, and a conversation with it | [8](https://github.com/DrewRomanyk/Orchard/issues/8) |
| Initiatives, and tasks that wait for each other | [12](https://github.com/DrewRomanyk/Orchard/issues/12) |
| Links with stages, and stacks of pull requests | [13](https://github.com/DrewRomanyk/Orchard/issues/13) |
| A design in fields, and what changed in it | [10](https://github.com/DrewRomanyk/Orchard/issues/10) |
| A worker that goes on while its question waits, and takes a new design | [5](https://github.com/DrewRomanyk/Orchard/issues/5), [6](https://github.com/DrewRomanyk/Orchard/issues/6) |
| Limits of any kind | [16](https://github.com/DrewRomanyk/Orchard/issues/16) |
| Settings that are kept | [28](https://github.com/DrewRomanyk/Orchard/issues/28) |
| Threads without a project | [29](https://github.com/DrewRomanyk/Orchard/issues/29) |
| The side panel, terminal and browser | [30](https://github.com/DrewRomanyk/Orchard/issues/30) |
| Model, effort, context, agents and commands of a run | [31](https://github.com/DrewRomanyk/Orchard/issues/31) |

## Limits of the mock

Nobody answers in it, the terminal knows three commands, and changes are the same for every task. The map has not been tried with dozens of tasks. The font comes with a Mac, so Linux would show another one.
