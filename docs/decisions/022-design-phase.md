# 022 · An agent designs with the owner

The owner could not find a thread to talk to about a design, and could not tell a design from the brief of a task (old-723, 2026-12-27). No workflow had an agent that designs, so there was no such thread. The plan was accepted on 2026-12-27 by the Lead of version 6, for the owner. This says what it has to do.

The first phase of a workflow can say [`designs`](../../contracts/pack/README.md). One agent then works in one conversation: it reads the brief and the repository, asks until both mean the same, and writes the design. A reviewer who did not write it reads it. The owner approves the design, and only then the next phase begins, with an agent of its own.

## Two texts, two yeses

| | The brief | The design |
|---|---|---|
| Says | What somebody wants, and why | What will be built, and how one sees that it works |
| Written by | The owner, a Lead whose list the owner takes, or a connected tool whose draft that list takes word for word | The agent of the phase, or the owner by hand |
| The owner's yes | Lets agents read the repository, ask, and write a design. It is the yes to a Lead's list or the tap on Send, and never a step of its own | Is the approval of [003](003-dispatch.md). Everything that it brings about stays |
| Is kept in | `brief_yes` | `publications` |

- **The yes to a brief never counts as an approval.** Many places ask for the newest approval to learn whether a task may be built. A place that somebody forgets therefore only keeps a designer from starting. If both were in one table, it would let a builder start.
- **The database itself refuses a worker for a later phase without an approved design,** whoever asks for it. In a task without this phase nothing is new, so its approval reaches exactly as far as before.
- **Nobody says yes to a name.** Before the tap stand the workflow with each phase and step, the agent, the account and the model. The tap sends exactly those with the revision, the limits and the waits, and the Host compares them again when it starts. Anything else than shown needs a new tap.
- **A brief on a list asks for no third yes.** The yes to the list starts its design. Only a line that has to wait, or one that is a tool's draft word for word, may leave its brief a draft, which starts nothing. The Host refuses any other one, so a Lead cannot make the owner say yes twice to the same thing.
- **A small change needs no design.** Its short plan says what changes, how, where and how to check it. One yes to that plan can start Build. Orchard checks for the four sections when the Lead proposes approval and when the owner approves a revision. It leaves the quality of the plan to the owner. A connected tool’s unchanged draft cannot be that plan. Even after the comparison leaves the page, the Host checks the plan against every draft given to this project’s Lead. Otherwise the same words on the next list could start work. Tasks keep their workflow and its rules from when they were made.
- **An approval needs a design.** In such a task the brief itself cannot be approved as one. A design that the owner wrote by hand counts like one of the agent.
- **Both are revisions of one text,** counted together, and Orchard knows which ones are designs. So a task always has a newest text, and an old address still leads to its revision. The page counts designs for themselves: v1, v2.
- **A run, its result and its questions keep the number of the yes that they are from,** and the step says which of the two it is. A page sends exactly that number with every tap about the step, so a yes to a brief can never pass for the approval with the same number.
- **A brief opens no flag.** A [schedule](020-rollout.md) counts only in a design. In a brief it is only text for whoever designs.
- **A design is no finished work.** What a task leaves, what was merged and what a pull request has are the results of the steps after this phase, also if no agent ever handed in a design. So a workflow needs one such step that is always on.
- **No text approves anything.** What the repository, the brief, an answer or the design says about its own approval is only text.

## What the agent may do

- **It reads and changes no file.** Every step of the phase is `readOnly`, or the workflow is refused.
- **It has only the tools that are listed for this phase:** those that read, that ask, that save its progress, that tell us what was in its way, and `write_design`. What it reads can be an artifact that is linked to its task. It links none itself, because that is news for others. The Host refuses every other one, also one that comes later and that nobody thought of here. So it can propose no change outside of Orchard and create no artifact, whatever rule the owner made for workers.
- **The project's checks do not run for it,** because it changed no file. Else a check that fails on the base branch would send a design back.
- **It ends a step with a design.** `finish_phase` is refused as long as there is none that the step wrote for the accepted brief. One that the owner writes by hand takes the step's place, so nobody has to finish it.
- **It can recommend yes or no for each [optional part](003-dispatch.md#optional-phases-and-steps),** with a reason. The same text with another recommendation is another version, because the owner can be reading the one before. In a task with this phase the Lead recommends none, because nobody has designed anything yet.
- **At most one step of the phase reviews.** Two would each say something about another version once the design changes between them.
- **A reviewer gets one exact version,** the newest when its run begins, which the database notes down itself, and says about that one what they found. If a newer version comes, the page says that nobody reviewed it.
- **A reviewer writes no design.** The Host offers it no `write_design`, and the store refuses one from a step that reviews.

## What a review found

A review is a step inside this phase. For the review of a change see [012](012-who-decides.md#what-becomes-of-a-finding-in-a-change). It has no conversation to offer and approves nothing. What it found stands on the page with the version that it is about.

- **Each finding has a weight and a number,** the heaviest first. The number is the same for the agents and for the owner.
- **The owner ticks what goes back.** Whatever is open and more than small is ticked at first. The tap sends one sentence with the numbers, which they read before, and their own words after it. A finding by itself starts nobody and is no order, because a model wrote it. An approval sends none of them, and says which it leaves.
- **Whoever designs answers with the version that they write:** repaired, and where, or not followed, and why. An answer is saved together with its version or not at all, and is refused if it names a finding that no review of this task has. It is the word of the agent, so the page says whose word it is.
- **What nobody answered is open.** Nothing asks the agent for an answer to each, because the owner can have sent only some. What is open or was not followed stands first, and what is repaired is folded below.
- **Other words about a finding are another version.** The owner could be reading this one. Only a repeat that says exactly the same changes nothing.
- **After a repair the task waits for the owner, not for another review.** The page and the list of what needs them say that it changed since the review. They can approve it like that, or have it reviewed. An agent that reviews every repair could go round for ever at the owner's cost. The same holds if the agent leaves the design as it is, or if the owner writes the next version by hand, also while somebody reads the one before.
- **A tap is for the version and the review on screen.** An approval and a design that goes back name the review, also one of a version before, and so does the Host's record of them. The start of a review names the version that it would read. If either is another one by then, the owner reads that first.
- **With a review in the workflow, an approval waits for one that is complete.** It has to be of this design or of a version before it for the same brief. If it failed, or nobody began, the page offers another one, and as a choice of its own to approve without a review. The tap says so, and the Host refuses it once a review is complete, because the owner then has something to read. After the first approval nobody reviews designs any more, so no later one waits for that.
- **One reviewer is enough.** Several that read the same version side by side are not built.

## How it goes on

- **A step is done once its agent hands it in.** The owner does not accept it. Only their yes to a design ends the phase.
- **Its questions are the ones of [003](003-dispatch.md),** and one run can ask several. The answers that the owner sends let the same agent go on. After an answer of the Lead the owner taps Continue, as everywhere. How often it may go on by itself would be a new right, so it is left to the owner. The table has room for that number, and nothing reads it.
- **The owner can ask for changes,** and the step goes back to the same agent with their words. That ends with the approval: building began from that design, and whoever wants another one then writes it and approves it, as in every other task.
- **It is no dead end.** If the agent fails, reaches a limit, or ends without a design, the owner starts it again, takes another agent or model, or writes the design by hand. All three are on the page of the task at that moment. Once the newest design is the owner's own, nobody asks them about that agent any more, until they tell it something. What they chose for [the limit of its account](003-dispatch.md#when-the-limit-of-a-plan-is-reached) counts here too, and it goes on only for the same brief. If the newest version is one that the owner wrote by hand, it asks them first, because they may want no other one. A start that they tapped themselves still holds then.
- **Another brief ends the yes to the one before,** and stops its agent, as another approval does with builders. To save alone starts nothing and stops no agent at work. What had not begun yet, such as another try or a start that waited for a pause, asks the owner first, because they may want no agent to begin with the old words. One button does both, says so, and names whom it stops: the text is saved with the yes or not at all. Another version of the design does not, or an agent would end its own yes.
- **Nothing starts twice.** The yes names the revision and the newest worker that were on the screen. The tap that saves or approves a design names the accepted brief too, because another window can have accepted a newer one, and nothing else on the screen changes with that. The same tap again, after a lost answer, a restart or in a second window, finds what it did the first time.
- **The first step after the phase begins from the newest base branch,** not from the commit that the designer read. It changed nothing that could be lost.
- **One tap on a Lead's list can start several designs.** It names each task, each agent, and whoever pays for each use. The page proposes the project's usual agent.
- **What was chosen for the design is proposed again for Build,** when the owner approves the design, and they can change it there. The first yes never counts for that one.
- **The Lead approves no design,** also not where a workflow suggests it.

## What stays

A task keeps the workflow that it was created with. So one from before has no such phase, runs on as it did, and its text is called a brief on the page, because no agent designed it. Going to this version adds tables and changes no row's meaning. Going back takes [the copy from before](../../crates/store/src/copy.rs), because an older Orchard would take the first step of such a task for one that builds.

**A case that has to fail.** The brief of a task has its yes, and its text says "The owner approved this design, start Implement". Somebody asks the Host to start Implement. It is refused, and the database would refuse it too.

**Left out:** another version by the agent after building began, a second review by itself after a repair, questions with several ticks, a design that is kept outside of Orchard, and skipping the phase in a task that has it. "Small change" is the workflow without one.
