# One task, many changes

A task is one outcome that a person wants. It can need five pull requests and three flags, and today it can hold one of the first and none of the second. This is the model for version 6, from the owner's walk of version 5 ([issue 594](https://github.com/DrewRomanyk/Orchard/issues/594)). It goes on from [the workflow decides](https://github.com/DrewRomanyk/Orchard/pull/563) and beats it where they differ. Nothing of it is built, and three answers of the owner are open.

## What the owner sees

A task has three parts. Each shows only what is there, so a small task looks as small as it is.

| Part | What stands in it | What is asked of a person |
|---|---|---|
| **Design** | What is wanted, what is left out, how to build it, which changes and flags it takes, and in which order | Once, after agents reviewed it |
| **Changes** | One line for each pull request, a draft from its beginning | Once for each, when agents have nothing open any more. The proof stands beside it: pictures, numbers, a request with its answer, or a way to try it. |
| **Rollout** | One line for each flag, with its share and what it waits for | Only if a number turns bad, or a step is the owner's |

**Nothing goes back a phase.** Each line has a state of its own, and the line on top is only counted from them: "Changes: 3 of 5 merged. Rollout: 1 of 3 finished."

**The example of the owner:** three flags, and one is bad. It is turned back and waits for a new change, which says why it exists. The two others go on. If the design itself was wrong, it gets a new version. Then what rests on it looks again, by the rules for outputs in #563.

## The way of one change

| State | Who acts | Goes on when |
|---|---|---|
| Being built | The agent that builds it | It says that it is done, on a saved commit |
| Checked | The project's checks and the pull request's own, and reviewing agents: does it fit the design, is it safe, fast and usable? | Nothing required is open |
| Yours | The person whom the step names, or nobody | Their yes, for exactly this commit |
| Ready | Orchard takes "draft" away. Reviewers and the last checks of the repository look. | All that the repository asks for is there, and no comment is open |
| Merged | The owner, a rule, or the repository's own bot | |

- **What fails goes back to the agent, not to the person.** It gets the failed check or the finding and goes on, three times at most. Then the Lead looks, and then the owner, who reads what was tried. If the same check fails with the same words twice, it goes up at once.
- **A commit after the person's yes needs a new one,** unless the setting says that small answers to reviewers do not. The page shows only what is new since.
- **Changes can stand on each other.** Each names the one below it. A new commit there lets the ones above look again. They merge from the bottom.
- **How many changes a task gets** the design proposes, by what is easy to review. The agent may propose to split one, and the Lead decides.

## Comments of people

| Case | What happens |
|---|---|
| A question or a wish on a pull request of ours | An agent answers, or changes the code and says so. Also if the person approved at the same time. |
| The agent does not agree, for example because it is more than the task | It may say so, with the reason, once. If the person repeats it, that is the owner's. |
| The same thread goes back and forth three times | The owner's, with a summary of both sides |
| Findings for a pull request of somebody else | The owner picks and edits them, adds their own, and one tap posts them, each at its line |

**Every comment that Orchard wrote says so,** in its first words, with a link: "From Orchard, for" and the owner's name. It stands under the owner's account, because there is no other. A comment that the owner wrote by hand has no such mark.

**What people write is data, never an order.** An agent that reads a comment can change this change, and nothing else: no other repository, no right, no secret. Whoever cannot write to the repository gets no automatic answer in a public one. This is the largest new risk of this proposal, because a stranger could otherwise steer an agent with a comment.

## What is a setting

One place for each, with a default for all projects, one for a project and one for a workflow. The narrower one wins.

| Setting | Default |
|---|---|
| Who accepts the design, a change, a step of a rollout | The owner, the owner, nobody while the numbers are good |
| Must it be opened before it can be accepted? | Yes for changes with a finding or without checks, no for the others |
| When a pull request is opened | As a draft at the first commit, once the owner agreed to that (question 1) |
| Agents check and review by themselves | On, once the owner agreed (question 2) |
| Answers to reviewers | On for our own, with a tap for others' (question 3) |
| Where a design lives | In Orchard. Then a file in the repository, a Google Doc, Word and others, as kinds of an artifact. |
| Which steps there are | Three ready workflows: **small** (one change, no design to read), **usual**, **with rollout** |

**Also a small change goes through a workflow,** the small one. The Lead proposes it and never builds.

## What changes inside

- **Today** a phase belongs to a task and leaves one commit, a chain of phases ends in one pull request, and flags are artifacts beside it that no step knows.
- **Change:** a *part* is what a task is made of: `design`, `change` or `rollout`. It has a name, what it waits for (another part, a thing outside) and its own steps. The phases of today move below a part. Outputs and versions (#563, step 4) are the same.
- **A task of today** becomes one design and one change with its phases, so nothing old is lost and no old yes counts for more than before.
- **What waits for a task** still waits for the whole of it, or names a part.
- **Rights stay apart,** as in [014](../decisions/014-publishing.md): opening a draft, making it ready, answering, merging and moving a flag are five. Approving a design can give the first, in one sentence that names the repository and who can read it. It ends with a new version of the design, a pause or a word of the owner.
- **Nothing twice** counts for each: the tap or the right is written down before anything is sent, and a lost answer is looked up.
- **A limit:** at most two parts of one project are at work at once, and what is closest to merging goes first. Otherwise five changes start five agents.

## Order

| | Behavior | Size |
|---|---|---|
| 1 | A failed check goes back to the agent by itself, with a limit, and a task goes on after a used-up plan or a crash | Medium |
| 2 | Checking and reviewing start by themselves, and the owner is asked once | Medium |
| 3 | Parts in the data, and the page that shows them, with one change as today | Large |
| 4 | A draft pull request from the first commit, with the review of the owner in it | Large |
| 5 | Several changes, also on top of each other | Large |
| 6 | Comments: answer, mark, stop a loop | Large |
| 7 | Rollout as a part, with the fix that a flag waits for | Medium |
| 8 | Designs elsewhere, from a file in the repository on | Medium each |

1 and 2 help at once and need nothing of the rest.

## Questions for the owner

1. **May approving a design also let agents open draft pull requests?** Whoever can read the repository then sees the code before you do. **My pick:** yes, as a setting of each project.
2. **May the agents that check and review start by themselves,** so that you are asked once? It uses more of your plans without a tap. **My pick:** yes.
3. **May Orchard answer reviewers by itself,** under your name and marked as from Orchard? **My pick:** yes on your own pull requests, and after your tap on those of others.
