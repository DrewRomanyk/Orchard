# 009 · What a step waits for

Drew accepted the points under Agreed on 2026-12-22, the first ones in [issue 12](https://github.com/DrewRomanyk/Orchard/issues/12). The rest is a proposal. The formats are in [waits](../../contracts/waits/README.md) and [initiative](../../contracts/initiative/README.md).

## Agreed

One step of a task waits for one point of another task. Without anything said, building waits until the other task is merged and designing waits for nothing. The Lead sets this with a reason and may make it stricter. Making it looser needs the owner. Circles are refused, and a circle is about steps and points. Only the owner completes an initiative, and that cancels what is still open in it.

Drew confirmed five more on the same day:

1. An initiative asks whether it is complete only once nothing in it is open.
2. A design that has to be read again holds back the next start of its task.
3. A wait also holds back the steps after its own, and Continue.
4. Only the owner drops a task. For many at once, see [the plan change](#next-a-plan-change).
5. An initiative belongs to one project.

## What Orchard can know

Orchard approves designs and accepts results, so it knows these two. It does not merge and hears nothing about flags. So every word about them has a source.

| Source | Can say | Proof that is kept |
|---|---|---|
| The project's repository | Merged: the base branch contains the accepted commit. Not merged any more: it did, and no longer does. | Both commits |
| The owner | Any point outside Orchard, reached or not any more | Name, time and what was on screen |
| A connector, later | What its source reports | Its record, when its answer changed and when it was last read |

**Git can prove a merge but not its absence.** A squash or a rebase makes another commit. So a missing commit means unknown, and the owner confirms by hand. Of a pull request that Orchard opened itself, GitHub names the new commit, and Orchard looks for that one ([publishing](014-publishing.md)). A reverted merge still contains the commit, so only the owner can say that it was taken back.

**The Host looks once a minute, and again right before each Start and Continue.** It fetches the base branch into Orchard's copy, which has every accepted commit, and asks git whether the branch contains them. If the repository cannot be read, that is written down and holds a start. The same goes for a commit that is not found while the history is cut off, as in a shallow clone. Each project is read by itself. A start asks only the repositories that its task waits for, for ten seconds at most. After that it is refused with the name of the one that did not answer, and the look goes on. **The next try for the same task looks anew.** Only if that takes too long again, what was read since the refused try counts, if it ended at most a minute before the new one began. Otherwise a repository that always takes longer than ten seconds would never let anything start. So from a slow repository a start can miss what changed there since that read began, also a merge that was taken back. A failed read never counts. The first look at a project from an older Orchard finds everything that was merged before. That is one line of news and not one for each task, and what it frees is news as usual.

**Every word is about one accepted result.** If a merged result is taken back and another is accepted, the old merge says nothing about the new one. This is why the points are a chain: merged needs accepted, and done needs merged.

**Unknown never starts anything.** It holds a step back like "not reached", but says that Orchard cannot see it and that the owner can. After a restart, everything outside is unknown until somebody looked again. That is no news: nothing is reported as taken back, and nothing as freed when the same answer comes again.

**A no is stronger than a yes.** The owner can overrule a no that was there when they spoke, and none that came later. What comes later is a changed answer and not another look at the same one. If the order cannot be told, the no holds. A source that cannot be read any more loses its yes and keeps its no. Otherwise a flag that was turned off would count as on again as soon as its connector fails.

**One tap of the owner is enough.** Their yes to a point is a yes to every point before it, also over a no. The page shows all of that before the tap. The alternative is one tap for each point, which asks the owner three times about a thing that they know.

**What was said is stored and not guessed.** A first version worked out news from the state before and after. That cannot work: “it was reached and its source failed” and “its source failed and then the rest was reached” look the same afterwards. The first is no news, and the second still has to be said once the source is back. So the last announcement is kept, and what is done has a time of its own.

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

There is no way to drop a task yet, so this adds one. Only the owner drops a task or takes it up again. Until then it stands still: no note, answer, revision, plan or Lead changes it, and taking it up brings back exactly what was there. Only what somebody says about points outside Orchard still counts. The tap names the workers it stops and the tasks that wait for it. This is a decision about the task itself, so it is no exception to the rule that a wait stops nobody.

**Completing an initiative drops what is open in it.** Drew decided on 2026-12-22 that it cannot be completed while something is open, and that accepted work counts as open until it is merged and on for everyone. A warning names each open task and what stays as it is. One confirmation, for exactly what was shown, cancels them and stops their workers. The initiative is complete only once every worker is confirmed stopped, and "being completed" until then, also through a restart. [The contract](../../contracts/initiative/README.md#completing-with-open-tasks) has the steps.

A dropped task frees nothing. Its approved design and accepted result no longer count, because nothing will come of them. What was merged stays merged, also while the repository cannot be read. It is unknown then, and never “will not happen”. Whoever waits for the rest is told so once, also if the dropped task is merged already or its design was never approved, and the Lead proposes another wait or none. That is looser, so the owner decides.

## When a design has to be read again

Each revision of a design remembers, for every task it waits for, which revision of that design it was written against: the approved one, or else the newest. If another revision is approved there, the design is marked until the Lead or the owner says that it still fits, or writes a new revision. Approving the same revision again marks nothing. No phase of a marked task starts, and a running worker goes on. The mark ends with the task's accepted result. It passes on only if the marked design changes too.

## What is kept

- **A change and what follows from it are saved together:** the news, the point announced from now on, whether each waiting step is free, and since when the task is done. So a crash loses no news and says none twice.
- **A Lead hears news once a run of it finished.** Which news a run was given is stored for that run. If it dies, the next one gets the same again. News is no reason to start a Lead, because [decision 003](003-dispatch.md#who-can-start-work-automatically) allows only a question to do that.
- **One clock orders everything.** It gives milliseconds, never goes back and never gives the same time twice. So the number of a word is also the time at which the answer changed.
- **Another answer is another row.** The same answer only renews when it was read, and what it was read from.
- **Every start of the Host marks what it read before as unread.** A word of the owner stays. Another program that opens the data changes nothing.
- **The repository's no is saved only if it had the commit before.** The store checks that, so the Host can report just what it read.
- **One guard keeps a dropped task still.** Every tap names the task that it touches, and so does everything that a Lead writes. The same guard keeps everybody from changing a task of a complete initiative before the owner opens that again. A test goes through every method that writes.
- **Dropping is a row with its time, and so is taking up.** The confirmation of an initiative is stored in the change that drops its tasks and cuts their workers off. Whether it is complete is never stored: it follows from which workers are confirmed stopped.
- **The data has a number, and the upgrade is one transaction.** An Orchard that finds a higher number than its own changes nothing and says that the newer one has to be started. Every version before this one ignores the number, so it helps only from now on. There is no backup copy.
- **Data from before this opens as it is.** Its tasks wait for nothing and have no flag. What they had reached by then is not news.

## What this costs

- A squash merge needs a tap, unless Orchard opened the pull request itself. The owner says that it is merged, and then starts the first phase that waited for it, because nobody can tell whether the code is there. The later phases of that task do not ask again.
- **A merge confirmed by hand may not be in the local base branch yet.** Then a worker would start without that code. So `notInBase` marks a wait whose merge the repository does not show, the page says it beside Start, and nothing that needs it starts by itself.
- **A later phase does not get the code of a merge that it waited for,** because it starts from the work before it. `startsWithout` says so for each phase, and such a phase does not start by itself. The owner is asked at each one that clearly lacks the merge. [The contract](../../contracts/waits/README.md#who-said-that-a-point-is-reached) has the rule. Bringing the merge in is not decided, see [issue 100](https://github.com/DrewRomanyk/Orchard/issues/100).
- A result that is taken back after its merge holds up the next steps of every task that waited for the merge, until the new result is merged.
- Four small things are stored for each task: what was announced last, the step it was at then, whether that was called free, and since when it is done.
- Each change reads what is known about every task of the space. That keeps one place with the rules, and the queries stay the same few however many tasks there are.
- The list of all tasks has a read of its own, because the page asks for it at each change. It takes no run, result or question.
- The rules in core write these sentences themselves, because the contract tests their exact words. Moving them to the Host would need a type for each part and a second set of tests.
- If the plan names no flag, Orchard takes it that there is none, and done means merged.
- A circle is refused even if one of its waits is already reached, because a reached point can be undone.

## Next: a plan change

The [first contract](../../contracts/proposal/README.md) only adds tasks. The rest is not designed yet. Drew wants to let the Lead clean up many tasks at once, for example when a plan is refactored. This is how it could work, as a proposal:

- **The Lead proposes one plan change.** It lists the tasks to add, change, split, move or drop, and the waits that change.
- **One tap accepts exactly that list at that version.** The owner sees all of it first, with the workers that would stop. Then the Lead carries it out.
- **There is no standing permission.** Without such a tap the Lead drops nothing.
- **A new task goes the same way.** The owner writes what they want. The Lead asks what it must and proposes where the task goes and which waits change. The task exists once the owner accepts.

Look at this again when the first connector reports merges or flags, and when Orchard itself merges.
