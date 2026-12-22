# 005 · What happens in which order

Decided while joining the MVP Host, not yet accepted by Drew. The [plan](../proposals/mvp/README.md) says what the parts promise together. This records the order that keeps the promise when the Host dies in between, and what was left open.

**The database decides, git and processes follow.** Each step leaves something that the next start can recognize and finish.

| Step | Order |
|---|---|
| Start or continue | Worker in the store, private copy, guard, the guard's process group in the store, then the agent |
| Save, ask, finish | Commit object, then the save with its receipt, then the branch in Orchard's copy |
| End | Ending in the store, which cuts the run off. Then the process is confirmed gone, its edits are set aside, that is recorded, and the folder goes. |
| Accept | Decision in the store, then the branch in the owner's repository, then a record that it is there. Orchard tries again every minute until it is. |
| Check | Attempt in the store, then new folders and a fresh copy, then everything it started is ended and the folders go, then the result. A new start first ends what an unfinished one left, and then runs it again. |

A start of the Host finishes these for the last one and starts no agent. It listens only after that. A lock on the data folder keeps a second Host away. The [journey](../../journeys/killed-host.rs) kills the Host between all of these.

**One change of the owner at a time.** The store compares what was on screen in its own transaction. The Host still takes these one after another, so that a worker the store just made is looked after before anyone can stop it.

**The guard ends last.** An agent can leave programs running. If the guard ended with the agent and the Host died at that moment, the next Host could not tell those programs from strangers. So the guard stops them itself. If it cannot see them, it ends its whole group and itself. What the Host saw outside the group and could not stop is kept in the store and tried again. A program that detaches itself between two looks is not found.

**A worker cannot finish past a message it never got.** A note, an answer or a new approval that arrived a moment ago counts before the result. Saving is never refused for this.

**Orchard starts no worker by itself.** A question may start the Lead under the store's rule. After a stop, a failure or a usage limit, the owner decides.

**A run that never read its brief says so.** An agent can talk and end well without Orchard's tools. Its run then ends as failed, with "The agent never reached Orchard."

**No check reaches the next one.** Every try gets folders of its own that are removed afterwards, also build output. A check that builds therefore builds from nothing each time, which for Orchard's own Rust tests is about a minute and a half. We chose that because the code in a check comes from an agent, and one that can leave something for the next check can decide its result. If nobody can say that everything a check started has ended, it has no result, whatever it printed.

**A project is one repository, not one folder.** A `.git` file or link can lead to any repository on the computer. The owner sees the real path before connecting it and the tap carries it. Orchard compares it before every read and every branch, and refuses a folder that leads elsewhere now.

**The demo is the real thing with another agent.** `--demo` uses a temporary project and stand-ins that follow [scripts](../../crates/host/demo/scripts). They are shown as a stand-in everywhere. The account exists only with that option.

Left open:

- Checks have no network and no loopback, so a test that opens a port fails there. A project's checks should be separate commands. Then one that cannot run here is visible and does not hide the others.
- Downloads that a check needs have to be put into `prepared/<project ID>` in the data folder by hand, laid out like `~/.cache`. [First tasks](../first-tasks/README.md) shows how for Orchard itself.
- That a slow repository keeps no other tap waiting follows from the code. No test has a slow repository.
- If a Lead was running when the Host died, the owner has its questions after the next start. A question whose Lead had not started yet stays with the Lead until its time is up, because a start of the Host starts nothing. The owner can answer it or ask the Lead meanwhile.
