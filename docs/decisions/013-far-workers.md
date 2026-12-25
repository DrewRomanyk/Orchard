# 013 · Workers on machines that can vanish

Proposed on 2026-12-23 for the first part of [issue 21](https://github.com/DrewRomanyk/Orchard/issues/21). Drew decided: Orchard stays on one lasting machine first. **Nothing of this is built or tried.**

**The case.** Orchard runs on a computer that stays. The agents run on others, for example Linux boxes that lose everything when they stop. If a box vanishes, little is lost and another one goes on from there. Whoever was replaced can change nothing in Orchard any more, also if it comes back. Going on through a long gap in the connection comes later, and only if it is needed.

**Pick: Orchard reaches out over SSH,** as a second place for the built-in runner. It starts the runner on the box, leads the tools back and carries Git. If the boxes allow no SSH from Orchard's computer, a helper on the box calls in instead, which needs a door that the network can reach and a review of it. Omnigent in between would still need one of the two for the tools and the code.

## Step 1: the run ends with the connection

**One socket, not a port.** A Unix socket in Orchard's private folder answers only `/worker`, and SSH leads a socket on the box to it. Orchard's port also serves the sign-in and the owner's page, and a program on the box has no business there. No other program can take the place of a socket in a closed folder. SSH gets a key only for this, none of the owner's settings, and no forwarding of their keys. Orchard never accepts an unknown host key: it comes from whoever makes the box, or is signed by a key that the owner named.

**The run.** After one minute without a sign from Orchard, the guard on the box ends the agent. If Orchard starts again, its far runs have ended too.

**Code there and back.**

- The box gets the commit to start from, and no sign-in to the project's repository.
- **Orchard makes every commit itself.** From a commit of the box it takes only the files, by the same [rules as for a save from a folder](../../crates/runner/src/git/files.rs).
- A save counts when Orchard has stored it. In between there is a copy every 5 minutes, which Orchard keeps like edits set aside.
- Only checks run code from a box, on Orchard's computer and in their sandbox.

**May another one follow?** Silence is never enough, because the old agent may still use up a plan or change something outside.

| What Orchard knows | What it does |
|---|---|
| The box answers again, and its guard says that everything has ended | The phase can go on from the last copy |
| The box answers with the same host key, is no container, and Linux names another start than before | The same |
| Whoever runs the boxes says that this one was deleted | The same |
| Anything else, also a new start alone: the address can belong to another box by now, and a frozen box goes on where it was | Only the owner's tap |

**Signing in.** Orchard never copies a sign-in to a box. So each box needs a lasting place for it, or a key or a gateway of its own. This decides which boxes can be used at all.

## Step 2: through a gap

Needed if runs end often because of the connection, or if Orchard moves back to a laptop that sleeps. The guard then waits longer, for a time that the owner sets when a machine is added. The tools wait too, with one ID for one call also after the bridge gave up. A question or a finished phase counts only when Orchard has it.

## The first trial

No agent, no change to Orchard and no box in the cloud: a Linux container with SSH stands for the box, a stand-in for the agent, and a script for the parts that are not written yet.

| Do this | It passes if |
|---|---|
| Ask through the socket for the sign-in, the page and `/api` | There is no answer |
| Kill the container while the agent writes | A new one goes on from the last copy |
| Cut the network for ten minutes | The agent on the box has ended after about a minute |
| Freeze the container, replace the run, thaw it | Whatever the old one sends is refused and changes nothing |
| Lose the SSH connection fifty times | The way back is there again each time. SSH leaves its old socket behind and then refuses to make a new one, so this needs an answer. |
| Give the box another host key | Orchard's side refuses to connect |

It cannot show a real restart, nor how Orchard takes the files of a hostile commit.

**Then, in this order:** the socket for `/worker`, which is useful on one computer too, the files of a commit instead of a folder, and the built-in runner on another machine. The contract gets a word for a folder that is not on Orchard's disk. An Orchard without a lasting disk is the second part of the issue.

## Not chosen

| Instead of this | Why not |
|---|---|
| A second Orchard on the box | Two would decide about one task |
| A shared folder over the network | It hangs when the connection breaks, and nobody knows what was written |
| Saves through GitHub | Every box would need a sign-in to the repository |
| Orchard's port led back through SSH | Every program on the box could reach the sign-in and the owner's page |
| Another agent after some time without contact | Time is no proof |

## Open, for Drew

1. **May Orchard's computer reach the boxes by SSH, and where does the host key of a new box come from?** Proposed until answered: yes, and whoever makes the box names its key or signs it.
2. **How long may an agent go on alone?** Only for step 2. Proposed until answered: asked when a machine is added, with a night for a laptop and an hour for a server as the suggestion.
