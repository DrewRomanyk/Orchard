# 011 · When a project's checks change

Decided on 2026-12-23 while building [issue 70](https://github.com/DrewRomanyk/Orchard/issues/70), not yet accepted by Drew.

An owner mistypes a check, or a project gets a new one. By then some tasks are under way and some results are accepted.

**A task keeps the checks from its first approval.** The owner approved the design together with what would test it, so another list does not slip in, also not when a corrected design is approved. The project's settings name every task that keeps an older list. One tap brings a task to the present checks, and it carries both lists as they were on screen. A task without an approved design has the project's present checks.

**A result counts only for the command that gave it.** Results belong to a commit and the name of a check. If the command under that name changes, the old pass says nothing about the new one, so the check waits and runs again. The same holds if a check may reach this computer's own network from now on.

**An accepted result stays as it was.** Before another list of checks takes its place, Orchard writes down how the checks of that result stood. Nothing changes that later. To run checks on it again, the owner reopens the phase.

**Two tasks can be on one commit with different commands under one name.** The later one runs, and the other says that its check waits. Nobody sees a pass that belongs to the other command, but the owner has to run the check again there. This is rare: it needs two open phases that saved nothing of their own.

**Only the owner changes any of this.** A Lead or a worker has no tool for it. They can propose a change with a question or feedback.

## This computer's own network

The owner can let one check use it, because many test tools talk to themselves over a local port. It is set for each check and not for the project, so a linter never gets it. On a Mac such a check can reach every program that listens there, and other computers can reach one that listens on all addresses, because the sandbox cannot tell these apart. On Linux it changes nothing: every check has a network of its own and reaches only servers that it starts itself. The internet stays closed.

## Trying a command

A command can be tried before it is saved, in the same sandbox as a real check and on the newest commit of the branch in the form. A project runs one trial at a time. Nothing of it is stored, so it is gone when Orchard stops, and it is never the result of a task.

## Not chosen

- *The new checks count for everything at once.* That is less to explain, but a result that waits for the owner would lose its passes, and an accepted one would show checks that nobody saw.
- *Each save keeps the list it was made with.* Then the next save of a running task gets a list that the owner did not approve it with.
