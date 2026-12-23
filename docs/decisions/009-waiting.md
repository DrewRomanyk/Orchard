# 009 · What a step waits for

The points under Agreed were accepted by Drew on 2026-12-22 in [issue 12](https://github.com/DrewRomanyk/Orchard/issues/12). The rest is a proposal. The formats are in [waits](../../contracts/waits/README.md) and [initiative](../../contracts/initiative/README.md).

## Agreed

One step of a task waits for one point of another task. Without anything said, building waits until the other task is merged and designing waits for nothing. The Lead sets this with a reason and may make it stricter. Making it looser needs the owner. Circles are refused, and a circle is about steps and points. Only the owner completes an initiative, and that cancels what is still open in it.

## What Orchard can know

Orchard approves designs and accepts results, so it knows these two. It does not merge and hears nothing about flags. So every word about them has a source.

| Source | Can say | Proof that is kept |
|---|---|---|
| The project's repository | Merged: the base branch contains the accepted commit. Not merged any more: it did, and no longer does. | Both commits |
| The owner | Any point outside Orchard, reached or not any more | Name, time and what was on screen |
| A connector, later | What its source reports | Its record and when it was read |

**Git can prove a merge but not its absence.** A squash or a rebase makes another commit. So a missing commit means unknown, and the owner confirms by hand. A reverted merge still contains the commit, so only the owner can say that it was taken back.

**Every word is about one accepted result.** If a merged result is taken back and another is accepted, the old merge says nothing about the new one. This is why the points are a chain: merged needs accepted, and done needs merged.

**Unknown never starts anything.** It holds a step back like "not reached", but says that Orchard cannot see it and that the owner can. After a restart, everything outside is unknown until it was read again. That is no news and is not reported as taken back.

**A no is stronger than a yes.** The owner can overrule a no that was there when they spoke, and none that came later. A source that cannot be read any more loses its yes and keeps its no. Otherwise a flag that was turned off would count as on again as soon as its connector fails.

## One rule for starting, two for undoing

Inside a task the first phase waits for the approved design, and each later phase for the accepted result of the one before. That is the same rule as a wait: **a step starts when everything before it is reached.** So `core` has one place that says whether a phase can start, and one search for circles that follows both kinds.

Undoing differs, and one rule for it would be wrong. Taking back a result discards the later phases of the same task, so a running one has to be stopped first. Another task is separate work, maybe in another project. It keeps what it has and is only told.

## When something changes while a step runs

Waits are read at every start, and Continue is a start. **No wait ever stops a worker.**

| What happens | The step has not started | It runs, or its result waits for the owner |
|---|---|---|
| A wait is loosened or taken away | It can start if nothing else holds it. Orchard starts nothing by itself. | It goes on |
| A wait is made stricter | It waits | It goes on, and the task says that it went ahead of what it waits for |
| A reached point is undone | It waits again | The same. The Lead and the owner hear it once, with what was undone. Either can stop it with the usual tap. |

A result of a step that went ahead can be accepted, because accepting is the owner's decision and starts nothing. The page shows what is missing beside it. The next step then waits.

**Merging can wait only in words so far.** The owner merges outside Orchard. Orchard says "Merging waits until …" and does not offer the merge. If it is merged anyway, that is recorded as it is.

## A task that others wait for is dropped

There is no way to drop a task yet, so this adds one. Only the owner drops a task or takes it up again. The tap names the workers it stops and the tasks that wait for it. This is a decision about the task itself, so it is no exception to the rule that a wait stops nobody.

**Completing an initiative drops what is open in it.** Drew decided on 2026-12-22 that it cannot be completed while something is open, and that accepted work counts as open until it is merged and on for everyone. A warning names each open task and what stays as it is. One confirmation, for exactly what was shown, cancels them and stops their workers. The initiative is complete only once every worker is confirmed stopped, and "being completed" until then, also through a restart. [The contract](../../contracts/initiative/README.md#completing-with-open-tasks) has the steps.

A dropped task frees nothing. Its approved design and accepted result no longer count, because nothing will come of them. What was merged stays merged. Whoever waits for the rest is told that it will not happen, and the Lead proposes another wait or none. That is looser, so the owner decides.

## When a design has to be read again

Each revision of a design remembers, for every task it waits for, which revision of that design it was written against: the approved one, or else the newest. If another revision is approved there, the design is marked until the Lead or the owner says that it still fits, or writes a new revision. Approving the same revision again marks nothing. The mark ends with the task's accepted result. It passes on only if the marked design changes too.

## What this costs

- A squash merge needs a tap until a connector for pull requests exists.
- **A merge confirmed by hand may not be in the local base branch yet.** Then a worker would start without that code. Start has to say so when the repository does not show the merge.
- A result that is taken back after its merge holds up the next steps of every task that waited for the merge, until the new result is merged.
- If the plan names no flag, Orchard takes it that there is none, and done means merged.
- A circle is refused even if one of its waits is already reached, because a reached point can be undone.

Look at this again when the first connector reports merges or flags, and when Orchard itself merges.
