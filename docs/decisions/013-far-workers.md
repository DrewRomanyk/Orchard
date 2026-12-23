# 013 · Workers on machines that can vanish

Proposed on 2026-12-23 for the first part of [issue 21](https://github.com/DrewRomanyk/Orchard/issues/21). Drew decided: Orchard stays on one lasting machine first. This is a design without a contract. Nothing of it is built or tried.

## The case

Orchard runs on a computer that stays, a laptop or a server. The agents run on others, for example Linux boxes that lose everything when they stop. The connection has gaps: a laptop sleeps, a network goes away, a box is taken back.

**What should be true:**

1. A gap changes nothing. The agent goes on, and each save arrives once.
2. If a box vanishes, little is lost, and another one goes on from there.
3. Whoever was replaced can change nothing any more, also if it comes back.

**What helps already.** Each call of a worker has an ID, so a repeat is recognized. A replaced run is refused. The tools recognize the real Orchard by a proof in each answer. The [runner contract](../../contracts/runner/README.md) follows a log from a known place, and it knows that "I cannot see it" is not "it ended".

**What does not fit today,** found by reading the code:

| Today | Why that breaks |
|---|---|
| A tool of the agent waits [5 seconds](../../crates/host/src/bridge/link.rs) for Orchard, then says that it cannot be reached | Every longer gap looks like an error to the agent |
| An Orchard that starts [cuts off every earlier run](004-host-access.md) | After a restart, all agents on other machines would have worked for nothing |
| The reason for that: a call carries the token of its run, and another program could take the port while Orchard is away | So the rule cannot simply go. Calls have to be signed with the token and not carry it. |
| The Host makes each save from a folder on its own disk | The folder is somewhere else |
| A worker has no time limit | An agent that nobody can reach would go on for good |

## Two questions, not one

**Who starts and watches the agent,** and **how the agent's tools and its code reach Orchard.** The runner contract answers only the first. Omnigent can start a session on a box, but Orchard's tools on that box still need a way back, and so do the files. So the second question comes first, and it is the same for every runner.

## Three ways

| | 1. Orchard reaches out over SSH | 2. A helper on the box calls in | 3. Omnigent in between |
|---|---|---|---|
| How | Orchard opens one SSH connection to the box. It starts the built-in runner there, and the same connection leads the tools back to Orchard and carries Git. | A small Orchard program on the box connects to Orchard and asks for work | A plugin asks Omnigent for a session on the box, as in [decision 006](006-who-runs-agents.md) |
| Who answers? | SSH checks both sides by their keys | A new door with a certificate, and a key for each box | Omnigent checks its own two sides. The tools and the code still need way 1 or 2. |
| Doors of Orchard | None new. It still listens only on its own computer. | One that the network can reach. It needs its own rules and a review. | None for the start, and one of the others for the tools |
| How sure is "it ended"? | As sure as the built-in runner is on Linux | The same | Not sure. In [the trial](006-who-runs-agents.md#what-the-second-trial-showed) a command ran on after its session was deleted. |
| Does not work if | Orchard's computer may not reach the box by SSH | The box may not reach Orchard | There is no Omnigent, or only a shared one with tools that others see |
| Size | **Medium** | **Large** | **Medium,** after 1 or 2 |

**Pick: way 1 first,** behind the runner contract as a second place for the built-in runner. It opens no door, and it answers who is there with something that everybody knows. The parts below are the same for all three ways. So Omnigent can later start the agent, and a helper can later replace SSH, without building them again.

**What would change this:** if the boxes in question allow no SSH from Orchard's computer, way 2 comes first. That is a question for whoever has such boxes, before anything is built.

## The parts that every way needs

### Tools through a gap

- **The tool waits as long as the gap,** and tells the agent every minute that Orchard is away and that its work is kept. Not every agent product lets a tool wait that long. For these, the tool answers "kept here, not yet at Orchard", and the message is sent later under the same ID.
- **Only a save can be answered like that.** A question or a finished phase ends the run, so it counts only when Orchard has it.
- **Calls are signed,** with a number that goes up. Then nobody on the way learns the token, and an Orchard that starts again can let far runs go on. Runs on its own computer are cut off as today.

### Code there and back

- **Git over the same connection.** The box gets the commit to start from, and no sign-in to the project's repository.
- **A save counts when Orchard has its commit.** The box makes the commit, Orchard fetches and checks it, then the save is stored, then the agent hears yes. If the box vanishes in between, there is no save, and nobody was told that there is.
- **Copies in between.** Every 5 minutes, if something changed, the box makes a commit that Orchard fetches. This is no save and no result. It is what Orchard calls edits set aside, which the owner can already look at and continue with.
- **What comes from a box is not trusted.** Orchard fetches one named commit, with a limit on its size, and runs nothing from it. Checks run on Orchard's computer in a clean copy, as today.

### The machine is gone

Orchard never concludes this from silence alone.

| What Orchard knows | What it does |
|---|---|
| No contact for a minute | Says "away since 14:02, its work may go on". Changes nothing. |
| The box is back and knows the run | Goes on, reads the log from the known place, fetches the newest copy |
| The box started again since, by the ID that Linux gives each start, or whoever runs the boxes says that this one was deleted | Nothing of the run can be left. The run is settled as lost, and the phase can go on from the last copy. |
| The run's time alone is over | The same, but shown as "probably ended", because nobody saw it |
| The owner taps "Go on elsewhere" | The same at once, with a line that says what may still be running |

**Time alone.** Each far run gets a longest time without contact, one hour unless the owner chose another one for that machine. A laptop that sleeps at night needs more. The small program that guards the agent on the box ends it when that time is over. Orchard waits five minutes longer and starts counting later, so the agent should be gone by then. A box that was frozen and thawed can break this, so it is a probability and no proof.

**Why that is enough here.** On one computer nobody may follow while something may be left, because two agents could write into one folder. On another box the folder is another one, and whatever the old agent still sends to Orchard is refused. Two things remain: it may use up a plan, and with sign-ins of its own it may change something outside. So a far run gets no such sign-ins and a sandbox without them, and otherwise only the owner's tap replaces it.

**Who goes on is not decided here.** That is still [decision 003](003-dispatch.md): the owner taps, or an approval beforehand covers it.

### Signing in the agent

Orchard never copies a sign-in to a box. A box that loses its disk also loses the sign-in to Claude or Codex. So each box needs a place of its own for it that lasts, or it uses a key or a gateway that its own setup provides. This decides which boxes can be used at all, and Orchard only shows what the runner reports.

## The smallest first trial

**No agent, no change to Orchard and no box in the cloud.** A Linux container on this computer with SSH stands for the box, and a stand-in for the agent. Orchard's own bridge runs in it, with its port led back through SSH, so it finds Orchard where it expects it. A script plays the part of the box that is not written yet: it makes commits, and fetches them on the other side.

| Do this | It passes if |
|---|---|
| Cut the network for ten minutes in the middle of a save. The stand-in asks again until it hears something, because the bridge gives up after 5 seconds. | There is exactly one save, with exactly these files |
| Kill the container while the agent writes | A new one goes on from the last copy, and at most 5 minutes are lost |
| Freeze the container, replace the run, thaw it | Whatever the old one sends is refused and changes nothing |
| Let another program take Orchard's port while Orchard is away | The bridge believes nothing that it says |
| Stop Orchard and start it again during the gap | **Fails today,** as the table above says. The trial shows what the change has to do. |
| Lose the SSH connection fifty times | It comes back by itself, and nobody has to clean up |

**The way fails, and not only its first version, if** one of these is true:

- A save is there twice, in part, or the agent heard yes for one that is missing.
- A replaced run could change something in Orchard.
- Orchard has to listen on more than its own computer.
- An agent product gives up when a tool waits, and also gives up on "kept here". Then agents cannot work through gaps at all, whoever carries the connection. This one needs a short run with a real agent at the end, started by a tap.

## Steps

1. The trial, and the question which boxes allow SSH and where agents sign in there.
2. Signed calls, longer waiting and runs that outlive a restart of Orchard. Useful on one computer too.
3. A save from a commit instead of a folder, and copies in between.
4. The built-in runner on another machine, with the rules for "gone". The contract gets a word for a folder that is not on Orchard's disk.
5. A plugin for Omnigent on such a box, if step 1 says that it is needed.

**Done when** a box disappears during a run and another one goes on from the last copy, while the first one can change nothing any more.

## Not now

Orchard itself without a lasting disk is the second part of the issue: an external database as a second kind of store. The page apart from Orchard belongs there too.

## Not chosen

| Instead of this | Why not |
|---|---|
| A second Orchard on the box that catches up later | Two would decide about one task. [Decision 001](001-boundaries.md) allows one. |
| A shared folder over the network | It hangs in a gap, and nobody knows what was written |
| Saves through GitHub | Every box would need a sign-in to the repository. As a place for copies it can come later. |
| Replacing a silent box after a few minutes | A sleeping laptop would throw away each night's work |

## Open, for Drew

1. **May Orchard's computer reach the boxes by SSH?** Proposed: assume yes, and ask before step 4.
2. **How long may an agent go on alone?** Proposed: one hour, and more for each machine where the owner says so.
3. **May a lost run go on elsewhere by itself?** Proposed: only as far as decision 003 allows a restart today, so never by itself on a Claude subscription.
