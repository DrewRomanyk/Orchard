# Proposal · The page, fourth mock

For Drew to try. Nothing here is built, and nobody has reviewed this version yet. Open [mock.html](mock.html) in a browser. Drew called the third mock, at `9ad99d7`, a good start. This one answers the comments on it and keeps the rest.

| Drew said on 2026-12-22 | In the mock |
|---|---|
| Hide finished initiatives in the sidebar, show them in the project | They are on the Work tab under Finished, with the day. "Survive a restart" is one. Accept "Print a month on one page" in Tide to see another one leave the sidebar. |
| Search closes when I click out, and has an X | Both, and Escape. The keyboard goes back to where it was. The arrow keys choose, Enter opens. It also finds projects, initiatives and settings. |
| Thread controls at the bottom, with proper dropdowns | Model, effort and context are in the message box. Agents and commands are a quiet line above it. Interrupt stands where Send is while the worker is busy and the box is empty. The Lead has the same box. |
| Dropdowns like shadcn | One menu and one listbox for everything. Arrow keys, typing, Escape and a click beside it work, and no edge cuts them off. No browser dropdown is left. |
| A working thread from the project does not unfold in the sidebar | Whatever opens is unfolded under its own state, marked and scrolled into view, from any page. So is a thread that opens beside the page. |
| How to rearrange projects and initiatives | Point at one to see a grip and a menu: Move up, Move down, Move to top, and Settings for a project. A line shows where it lands. On a phone the menu is always there. |
| A better way to turn a thread into a task | It opens beside the thread. Three parts: what the Lead gets, what you decide, what happens next. The project shows its icon and color. |
| Reorder side tabs, close all, close to the right | A menu on the open tab, or a right click on any. Drag, or Alt and the arrow keys. The order is kept for each task or project. |
| A way to change a limit, by a script or a website | A row can bring one action. Under Limits, "Change the limit" opens a page, "Raise to $1,200" shows its command and asks first, and the other rows say nothing. |

## Decide before building

- **A terminal belongs to one run, not to a task.** A task can have runs on several machines, so the terminal names its machine and lets you switch. When the run's machine is gone, the terminal is gone too.
- **A terminal lets the owner change the worker's copy.** What the owner did there has to show up as theirs in the changes.
- **Handing over a thread passes on its text, not its permissions.** The Lead treats it as something to read.
- **What the runner cannot tell stays unknown.** Not every tool reports its context, agents or commands, or lets a worker be interrupted.
- **A command from a limit source runs as the owner.** Somebody has to vouch for the source. The mock shows the full command and asks each time. It never remembers a yes.
- **An interrupted worker keeps its place.** The alternative is to give the place to the next task. Then going on can mean waiting.
- **An initiative is finished when its last task is accepted.** The alternative is that the owner says so. New work in a finished initiative would bring it back to the sidebar.

## What the present contracts lack

| The mock shows | Issue |
|---|---|
| A Lead that plans and starts workers, and a conversation with it | [8](https://github.com/DrewRomanyk/Orchard/issues/8) |
| Initiatives with the day they finished, and tasks that wait for each other | [12](https://github.com/DrewRomanyk/Orchard/issues/12) |
| Links with stages, and stacks of pull requests | [13](https://github.com/DrewRomanyk/Orchard/issues/13) |
| A design in fields, and what changed in it | [10](https://github.com/DrewRomanyk/Orchard/issues/10) |
| A worker that goes on while its question waits, and takes a new design | [5](https://github.com/DrewRomanyk/Orchard/issues/5), [6](https://github.com/DrewRomanyk/Orchard/issues/6) |
| Limits of any kind, and an action to change one | [16](https://github.com/DrewRomanyk/Orchard/issues/16) |
| Settings and the order of the sidebar that are kept | [28](https://github.com/DrewRomanyk/Orchard/issues/28) |
| Threads without a project, and handing one to a Lead with a message, a place and what it waits for | [29](https://github.com/DrewRomanyk/Orchard/issues/29) |
| The side panel with its tabs in order, terminal and browser | [30](https://github.com/DrewRomanyk/Orchard/issues/30) |
| Model, effort, context, agents and commands of a run, and interrupting it | [31](https://github.com/DrewRomanyk/Orchard/issues/31) |

## Limits of the mock

Nobody answers in it, the terminal knows three commands, and changes are the same for every task. No page opens and no command runs. Dragging was tried with a mouse in Chrome only. The map has not been tried with dozens of tasks. The font comes with a Mac, so Linux would show another one.
