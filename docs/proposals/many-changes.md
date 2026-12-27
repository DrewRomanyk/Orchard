# One task, many changes

A task is one outcome that a person wants. It can need five pull requests and three flags, and today it can hold one of the first and none of the second. This is the model for version 6, from the owner's walk of version 5 ([issue 594](https://github.com/DrewRomanyk/Orchard/issues/594)). It goes on from [the workflow decides](https://github.com/DrewRomanyk/Orchard/pull/563) and beats it where they differ. Nothing of it is built, and three answers of the owner are open.

## What the owner sees

The page groups the work of a task under three headings. They come from what is there and not from a fixed list of phases, so a small task looks as small as it is, and a workflow with other steps shows those.

| Part | What stands in it | What is asked of a person |
|---|---|---|
| **Design** | What is wanted, what is left out, how to build it, which changes and flags it takes, and in which order | Once, after agents reviewed it |
| **Changes** | One line for each change that is planned, with its pull request as soon as there is one: a draft, before anybody is asked to review | Once for each, when agents have nothing open any more. Title, text and code stand there as on GitHub, and the proof beside them: pictures, numbers, a request with its answer, or a way to try it. |
| **Rollout** | One line for each flag, with its share and what it waits for | Only if a number turns bad, or a step is the owner's |

**Nothing goes back a phase.** Each line has a state of its own, and the line on top is only counted from them: "Changes: 3 of 5 merged. Rollout: 1 of 3 finished."

**The example of the owner:** three flags, and one is bad. It is turned back and waits for a new change, which says why it exists. The two others go on. The page says: "Turned back from 25% to 0%, waits for #221."

**If the design itself was wrong,** it gets a new version. Orchard then pauses the open changes and rollouts that rest on the old one, and asks for each whether it still fits. What is merged stays history, and the page says what of it people already use. For each merged change that does not fit, the design says one of three: it stays, it is taken back, or it is repaired. Looking again cannot undo what is out.

## The way of one change

| State | Who acts | Goes on when |
|---|---|---|
| Being built | The agent that builds it | It says that it is done, on a saved commit. Then the draft opens. |
| Being checked | The project's checks and the pull request's own, and reviewing agents: does it fit the design, is it safe, fast and usable? | Nothing required is open |
| Waits for your review | The person whom the step names, or nobody | Their yes, for exactly this commit |
| Ready | Orchard takes "draft" away. Reviewers and the last checks of the repository look. | All that the repository asks for is there, and no comment blocks. One that is only a suggestion does not, but somebody looked at it, also if its writer approved. |
| Merged | The owner, a rule, or the repository's own bot | |

- **What fails goes back to the agent, not to the person.** It gets the failed check or the finding and goes on, three times at most. Then the Lead looks, and then the owner, who reads what was tried. If the same check fails with the same words twice, it goes up at once.
- **A commit after the person's yes needs a new one,** and the page shows only what is new since.
- **Changes can stand on each other.** Each names the one below it, and they merge from the bottom. A new commit or a squash below can change what an upper one contains although its own commit is the same. So base, content, checks and the yes are compared again right before each merge, and nobody pushes while a merge is on its way.
- **The analysis of the agents has a tab of its own beside each change,** also for our own work. The owner picks findings, edits them, and adds words of their own, for a line or for the whole. One tap sends them to the agent, or posts them if the pull request is somebody else's.
- **How many changes a task gets** the design proposes, by what is easy to review. The agent may propose to split one, and the Lead decides.

## Comments of people

| Case | What happens |
|---|---|
| A question or a wish on a pull request of ours | An agent answers, or changes the code and says so. Also if the person approved at the same time. |
| The agent does not agree, for example because it is more than the task | It may say so, with the reason, once. If the person repeats it, that is the owner's. |
| An answer is not the end of it | Whoever asked closes the thread, or an agent does if the project allows it. The page keeps "answered" and "closed" apart. |
| The same thread goes back and forth three times | The owner's, with a summary of both sides |
| Findings for a pull request of somebody else | The owner picks and edits them, adds their own, and one tap posts them, each at its line |

**Every comment that Orchard wrote says so,** in its first words, with a link: "From Orchard, for" and the owner's name. It stands under the owner's account, because there is no other. A comment that the owner wrote by hand has no such mark.

**What people write is data, never an order.** An agent that reads a comment can change this change, and nothing else: no other repository, no right, no secret. Whoever cannot write to the repository gets no automatic answer in a public one. This is the largest new risk of this proposal, because a stranger could otherwise steer an agent with a comment.

## What is a setting

One place for each, with a default for all projects, one for a project and one for a workflow. The narrower one wins.

| Setting | Default |
|---|---|
| Who accepts the design, a change, a step of a rollout | The owner, the owner, nobody while the numbers are good |
| Must it be opened before it can be accepted? | Yes, for each version anew. Who wants the quick "Accept" in the list turns this off. |
| When a pull request is opened | As a draft when the agent has built it, once the owner agreed to that (question 1) |
| Agents check and review by themselves | On, once the owner agreed (question 2) |
| Answers to reviewers | On for our own, with a tap for others' (question 3) |
| Where a design lives | In Orchard. Then a file in the repository, a Google Doc, Word and others, as kinds of an artifact. |
| Which steps there are | Three ready workflows: **small** (one change, no design to read), **usual**, **with rollout** |

**Also a small change goes through a workflow,** the small one. The Lead proposes it and never builds.

## What changes inside

- **Today** a phase belongs to a task and leaves one commit, a chain of phases ends in one pull request, and flags are artifacts beside it that no step knows.
- **Change:** a workflow stays a list of phases, and a group of them can repeat, once for each change. Each repetition is a *line* with an ID that stays, what it waits for (a line, or a thing outside) and its links to artifacts. The three headings are worked out from that. Outputs and versions are those of #563, step 4. Design, change and rollout are no kinds in the data, because not everyone works that way.
- **A one-line fix** is one line with its checks, without an empty design or rollout.
- **A task of today** becomes one line with its phases, so nothing old is lost and no old yes counts for more than before.
- **What waits for a task** still waits for what it says today, "merged" or "done", or names a line.
- **Rights stay apart,** as in [014](../decisions/014-publishing.md): opening a draft, making it ready, answering, merging and moving a flag are five. Approving a design can give the first, in one sentence that names the repository and who can read it. It ends with a new version of the design, a pause or a word of the owner.
- **A right to start names each phase and counts once,** today. Trying again after a failed check needs a right with a number in it: this phase, three times.
- **Nothing twice** counts for each: the tap or the right is written down before anything is sent, and a lost answer is looked up. Until a flag that was turned back is read again, the page says that nobody knows whether it is.
- **Without numbers a rollout stands still.** Missing ones are no good ones.
- **A limit:** at most two lines of one project are at work at once, and what is closest to merging goes first. Otherwise five changes start five agents.

## Order

| | Behavior | Size |
|---|---|---|
| 1 | One change: failed checks go back to the agent a limited number of times, agents check and review by themselves, the owner is asked once, with the proof. A task goes on after a used-up plan or a crash. | Large |
| 2 | One change: the draft pull request, with the owner's review and the tab of the agents beside it | Large |
| 3 | Several changes, side by side and on top of each other | Large |
| 4 | Rollout: a flag that is turned back waits for its fix | Medium |
| 5 | Comments: answer, mark, stop a loop | Large |
| 6 | Designs elsewhere, from a file in the repository on | Medium each |

Later: work that small answers to reviewers do not need a new yes.

## Questions for the owner

1. **May approving a design also let agents open draft pull requests?** That is how you can review what others see. Whoever can read the repository then sees the code before you do. **My pick:** yes, as a setting of each project.
2. **May the agents that check and review start by themselves,** so that you are asked once? It uses more of your plans without a tap. **My pick:** yes.
3. **May Orchard answer reviewers by itself,** under your name and marked as from Orchard? **My pick:** yes on your own pull requests, and after your tap on those of others.
