# 011 · When a project's checks change

Decided on 2026-12-23 while building [issue 70](https://github.com/DrewRomanyk/Orchard/issues/70), not yet accepted by Drew.

- **A task keeps the checks from its first approval,** because the owner approved the design together with what would test it. The project's settings name every task that keeps an older list, and one tap brings it to the present one.
- **A result counts only for the command that gave it.** If the command under a name changes, or may now reach this computer's own network, the check runs again.
- **An accepted result stays as it was.** Orchard writes down how its checks stood before another list takes their place.
- **Two tasks can be on one commit with different commands under one name.** The later one runs, and the other says that its check waits. Nobody sees a pass that belongs to the other command.
- **Only the owner changes any of this.**

Not chosen: new checks that count for everything at once, because an accepted result would show checks that nobody saw. A list for each save, because the next save of a running task would get one that the owner did not approve.

## This computer's own network

The owner can let one check use it, because many test tools talk to themselves over a local port. It is set for each check, so a linter never gets it. On a Mac such a check can reach every program that listens there, and other computers can reach one that listens on all addresses. On Linux every check has a network of its own, so there it changes nothing. The internet stays closed.

## Trying a command

A command can be tried before it is saved, in the same sandbox and on the newest commit of the branch in the form. Nothing of it is stored, and it is never the result of a task.
