# 013 · Workers on machines that can vanish

Proposed on 2026-12-23 for the first part of [issue 21](https://github.com/DrewRomanyk/Orchard/issues/21), and made smaller after its first review. Drew decided: Orchard stays on one lasting machine first. This is a design without a contract. Nothing of it is built or tried.

## The case

Orchard runs on a computer that stays. The agents run on others, for example Linux boxes that lose everything when they stop. A box can be taken back, and the connection can break.

**What should be true:**

1. If a box vanishes, little is lost, and another one goes on from there.
2. Whoever was replaced can change nothing in Orchard any more, also if it comes back.
3. Later, and only if it is needed: a gap in the connection changes nothing, and the agent goes on.

**Why in this order.** In its first real use, Orchard stands on a server that is always on, so gaps are rare there. A run that ends with its connection costs a few minutes then. Carrying it through a long gap costs far more to build.

## Three ways

An agent on another machine needs three things: somebody who starts and watches it, a way for its tools to reach Orchard, and a way for its code. The [runner contract](../../contracts/runner/README.md) covers only the first, whoever does it.

| | 1. Orchard reaches out over SSH | 2. A helper on the box calls in | 3. Omnigent in between |
|---|---|---|---|
| How | One SSH connection from Orchard to the box. It starts the built-in runner there, leads the tools back and carries Git. | A small Orchard program on the box connects to Orchard and asks for work | A plugin asks Omnigent for a session on the box, as in [decision 006](006-who-runs-agents.md). The tools and the code still need way 1 or 2. |
| Doors of Orchard | None in the network | One that the network can reach. It needs its own rules and a review. | None for the start |
| Does not work if | Orchard's computer may not reach the box by SSH | The box may not reach Orchard | There is no Omnigent, or only a shared one with tools that others see |

**Pick: way 1,** as a second place for the built-in runner. If the boxes in question allow no SSH from Orchard's computer, way 2 comes first.

## Step 1: the run ends with the connection

### One socket, not a port

Orchard's port also serves the sign-in and the owner's page, and a program on the box has no business there. So the tools get their own: **a Unix socket in Orchard's private folder that answers only `/worker`.** SSH leads a socket on the box to it, in the private folder of the run, which the agent's sandbox closes. The bridge learns to use a socket where it now uses a port.

- **Nobody else can take its place.** Another program could take a port while Orchard is away, and would then see the token of a run. That is why an Orchard that starts [cuts off every earlier run](004-host-access.md). With a socket in a closed folder this cannot happen, so no signed calls are needed.
- **SSH gets settings of its own.** A key only for this, no part of the owner's settings, no forwarding of the owner's keys, and only this one socket.
- **Who answers on a box** is known by its host key. The key comes from whoever makes the box, or it is signed by a key that the owner named. Orchard never accepts an unknown one. A box that loses everything has a new key after each start.

### The run

- The guard on the box gets a sign from Orchard every few seconds. After one minute without one it ends the agent, as it does today when Orchard dies.
- Orchard notices the lost connection in the same time. The page says "connection lost at 14:02" and how old the last copy is.
- If Orchard starts again, its far runs have ended too, as on its own computer.

### Code there and back

- **Git over the same connection.** The box gets the commit to start from, and no sign-in to the project's repository.
- **Orchard makes every commit itself.** From a commit of the box it takes only the files, by the same [rules as for a save from a folder](../../crates/runner/src/git/files.rs): what is left out, how large it may be, which names and links are refused. It writes its own commit on the last save.
- **A save counts when Orchard has stored it.** Only then the agent hears yes.
- **Copies in between.** Every 5 minutes, if something changed. This is no save and no result. Orchard keeps it like edits set aside, which the owner can look at and continue with.
- **Only checks run code from a box,** on Orchard's computer and in their sandbox, as today.

### May another one follow?

Orchard refuses whatever a replaced run sends, and its folder is on the other box. But the old agent may still use up a plan, or change something outside if it has a sign-in for it. So silence is never enough, as [decision 008](008-runner-contract.md#settled-for-now) says.

| What Orchard knows | What it does |
|---|---|
| The box answers again, and its guard says that everything has ended | The run is settled, and the phase can go on from the last copy |
| The box answers with the same host key and is no container, and Linux names another start than before | The same. Nothing outlives a restart. |
| Whoever runs the boxes says that this one was deleted | The same |
| Anything else: silence, another host key, a container that started again, or a box that answers and does not know the run | Only the owner's tap. The page says beside it since when there is no contact, and that the guard should have ended the agent after one minute. |

A new start alone is no proof. The address can belong to another box by now, and two containers in a row name the same start, because it belongs to the kernel below them. And a box that was frozen goes on where it was.

**Who goes on is not decided here.** That is still [decision 003](003-dispatch.md): the owner taps, or an approval beforehand covers it.

### Signing in the agent

Orchard never copies a sign-in to a box. A box that loses its disk also loses the sign-in to Claude or Codex. So each box needs a place of its own for it that lasts, or it uses a key or a gateway that its own setup provides. This decides which boxes can be used at all.

## Step 2: through a gap, only if step 1 shows the need

It is needed if runs end often because of the connection, or if Orchard moves back to a laptop that sleeps.

- **A longer time alone.** The guard ends the agent after a time that the owner is asked for when a machine is added. Proposed: a night if Orchard is on a laptop, an hour if it is on a server. It never lets another agent follow by itself.
- **The tools wait.** Today the bridge gives up after 2 minutes if nothing takes the connection or Orchard is too busy, and after 5 minutes if something takes it and does not answer. Only a save could be answered with "kept here, not yet at Orchard". A question or a finished phase ends the run, so it counts only when Orchard has it.
- **One ID for one call, also after the bridge gave up.** Today a new try of the agent gets a new ID. A save is then recognized only because its files are the same, and other calls have rules of their own.
- **Far runs outlive a restart of Orchard.** The socket makes that possible without giving a token away.

## The smallest first trial

**No agent, no change to Orchard and no box in the cloud.** A Linux container on this computer with SSH stands for the box, and a stand-in for the agent. A script plays the parts that are not written yet: the socket that passes on only `/worker`, the copies, and the minute without a sign.

| Do this | It passes if |
|---|---|
| Ask through the socket for the sign-in, the page and `/api` | There is no answer. Only `/worker` has one. |
| Kill the container while the agent writes | A new one goes on from the last copy. At most 5 minutes are lost. |
| Cut the network for ten minutes | The agent on the box has ended after about a minute. Afterwards the box says so, and nobody has to clean up. |
| Freeze the container, replace the run, thaw it | Whatever the old one sends is refused and changes nothing |
| Lose the SSH connection fifty times | The way back is there again each time. SSH leaves its old socket behind and then refuses to make a new one, so this needs an answer. |
| Give the box another host key | Orchard's side refuses to connect |

**The trial cannot show** a real restart, because a container has none of its own, and not how Orchard takes the files of a hostile commit. That is tested where it is built: another author, no parent, a folder `.GIT`, an unknown submodule and too large a file.

**The way itself fails** if a save is there in part, if the agent heard yes for one that is missing, if a replaced run can change something, or if Orchard has to listen in the network.

## What gets built, in this order

1. The trial, and the answers to the questions below.
2. The socket for `/worker`, and a bridge that uses it. Useful on one computer too, because a program that takes the port then sees no token.
3. The files of a commit instead of a folder, by the same rules, and copies in between.
4. The built-in runner on another machine, with the rules for "gone". The contract gets a word for a folder that is not on Orchard's disk.

**Done when** a box disappears during a run and another one goes on from the last copy, while the first one can change nothing any more.

## Not now

Orchard itself without a lasting disk is the second part of the issue: an external database as a second kind of store. A plugin for Omnigent on such a box comes only if somebody needs it.

## Not chosen

| Instead of this | Why not |
|---|---|
| A second Orchard on the box | Two would decide about one task. [Decision 001](001-boundaries.md) allows one. |
| A shared folder over the network | It hangs when the connection breaks, and nobody knows what was written |
| Saves through GitHub | Every box would need a sign-in to the repository. As a place for copies it can come later. |
| Orchard's port led back through SSH | Every program on the box could reach the sign-in and the owner's page |
| Another agent after some time without contact | Time is no proof, and decision 008 leaves this to the owner |

## Open, for Drew

1. **May Orchard's computer reach the boxes by SSH, and where does the host key of a new box come from?** Proposed until answered: yes, and whoever makes the box names its key or signs it.
2. **How long may an agent go on alone?** Only for step 2. Proposed until answered: asked when a machine is added, with a night for a laptop and an hour for a server as the suggestion.
