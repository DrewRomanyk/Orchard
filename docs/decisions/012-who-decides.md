# 012 · Who decides at a checkpoint

Proposed on 2026-12-23 for [issue 107](https://github.com/DrewRomanyk/Orchard/issues/107). Drew decided the direction: the owner may let the Lead decide, and that is a setting. Everything else here is a proposal. **Built is only that a workflow can write down a suggestion.** Nothing acts on it, so today the owner decides everything.

## Three choices

A checkpoint is a place where work waits for a yes or a no. Each one has one of these:

| Choice | In a file | Meaning |
|---|---|---|
| You | `owner` | As today, and always so if nothing is said |
| The Lead, and you when it is unsure | `lead_when_sure` | The Lead decides. [What always goes to you](#what-always-goes-to-the-owner) and [reasons for doubt](#what-unsure-is) go to you, with its recommendation. |
| The Lead | `lead` | The Lead weighs the doubts itself. What always goes to you still does. |

"The Lead" means its newest run in this project, on the account that the owner chose for it.

## Which checkpoints there are

| Checkpoint | A yes means | A no means |
|---|---|---|
| Design | Exactly this revision is approved | It stays a draft, with a note |
| Accept, once for each phase | Exactly this commit is the result | The phase gets it back with a note |
| Ready, merge, deploy: later | Orchard does this one thing, once | Nothing happens |

**Not checkpoints, and always the owner's:** creating a task or accepting the Lead's list, questions about a decision or a permission, waits that get looser, dropping, completing an initiative, reopening what was accepted, and every setting: checks, budgets, accounts and who decides. So each task has at least one tap of a person.

**A yes starts nothing.** What may start is still in [decision 003](003-dispatch.md). A yes of the Lead to a design therefore never says that the task starts by itself. For everything that [waits](009-waiting.md), its yes counts like the owner's.

## The workflow suggests, the project counts

1. **A workflow only suggests,** also one of Orchard's own. Otherwise attaching a folder would give away the right to decide.
2. **The owner confirms it for a project.** The page shows each checkpoint with the suggestion, its conditions and what the project says now. The owner can change each one, stricter or looser, and then confirms all of it with one tap. That list is the only one that counts. It overrules the workflow in both directions, because the owner set it.
3. **It is for exactly this workflow:** its phases with all their words, its suggestions and the skills that it names. If a pack changes any of these, new tasks ask the owner again, with before and after. So nobody gets a softer review by editing a file. Tasks under way keep their workflow, and with it what was confirmed for it.
4. **Only the owner changes it.** No agent has a tool for it, and a new choice of account for the Lead shows what that account could then decide.
5. **The first tap of a task shows it,** for example "The Lead accepts Implement if all checks passed. You accept Review."

**Taking it back** is one tap for a workflow or for the whole project. It counts at once: every open decision goes to the owner, and a yes that is on its way is refused. What the Lead accepted before stays and can be reopened as usual. Giving more counts from the next result on.

## Conditions

A phase can name these for the Lead. They are always about exactly the commit of the result and the approval in force.

| Condition | Holds if |
|---|---|
| `checks_passed` | The project has at least one check, and every one passed |
| `independent_review` | Each phase that only reads and came after the last change ended with "nothing found", and there is at least one. Another run made the change. |

- **Unknown is not a yes.** A condition that failed, is missing, still runs or is about another commit sends the decision to the owner.
- **A no is stronger than a later yes.** If one review of a commit found something, another review of the same commit does not outweigh it. Otherwise a Lead could ask until somebody agrees.
- **A review needs a word that Orchard can read.** Today it ends with free text. So a phase that only reads has to end with `clear` or `findings`. It is the reviewer's word: Orchard knows who said it and about which commit, not if it is true.
- **A phase cannot ask for a review of its own changes,** because the review comes after it. The reader of a pack refuses that. Such a phase can ask for checks, and the review phase after it asks for the review.
- **The owner's conditions are not in the file.** The owner may still accept with a failed check, as today, so `needs` beside `owner` is refused.

## What always goes to the owner

Also with `lead`:

1. No setting is confirmed, or it was taken back.
2. A named condition does not hold.
3. A check failed, is missing or still runs, named or not. Accepting despite a check is the owner's alone.
4. The Lead wrote it, in this run or an earlier one. Whoever made a result never accepts it.
5. Saying yes to a design would close an open question that only the owner can answer.
6. Agents said no three times in a row at this checkpoint. A decision of the owner starts the count again. This ends an endless back and forth.
7. The Lead hands it up, cannot run, or did not decide [within 15 minutes](../../crates/core/src/lead.rs). An idle Lead is never a yes.

## What "unsure" is

A Lead can always say that it is unsure, but it can also be sure and wrong. So with `lead_when_sure` the Host looks for these itself. Each is something it already stores:

| Checkpoint | Reason for doubt |
|---|---|
| Accept | The result names a gap |
| | A phase that only reads found something, or gave no clear word |
| | In this phase the Lead answered a question itself. It would accept what rests on its own reading. |
| Design | It has a section Money, Permissions, Personal data or Release |
| | It changes Outcome, Acceptance or Scope of a design that the owner approved |

Most honest results name a gap, so this choice still asks often. That is meant: a gap is the worker's own doubt. If it asks too often, `lead` with conditions is the better choice, not a worker that hides its gaps.

## The Host enforces it

The Lead gets one tool: yes, no with a note, or hand up with a recommendation. It names the result, the commit, the approval, the checks and the number of the setting that it read, just as the owner's tap does. In the same step in which it is stored, the Host looks at all of it again. If something changed, nothing happens and the Lead reads again. What the Lead is told in its instructions only helps it to ask well.

**Kept with each decision,** and never changed later:

- what the workflow suggested, what was in force in the project, and why the two differ,
- who decided: the owner, or the run of the Lead with its account, and the number of the setting,
- the commit, the approval, each check with its attempt, each review with its run and its word, and the gaps,
- the reason of the Lead in its own words, or why it went to the owner.

The page then says "Accepted by the Lead", with this below it. Such decisions are news and not under "Needs you".

## Ready, merge and deploy

They fit in as a list after the last phase, each with its own choice and conditions, for example `"then": [{ "do": "merge", "decides": "lead_when_sure", "needs": ["checks_passed", "independent_review"] }]`. The format refuses this until Orchard can do it. Four rules come with it:

- **One permission for each.** Accepting never merges, and merging never deploys.
- **Its waits come first.** Nobody is asked about a merge that still has to wait.
- **It is about one exact version:** this commit onto this state of the base branch, or this version into this environment. If one moved, the checks and the review are asked again.
- **It happens at most once.** If the answer gets lost, Orchard looks before it tries again. If it cannot tell, the owner decides.

## What remains

- A text that a Lead reads can try to talk it into a yes. The conditions limit that, because the Lead writes neither the checks nor the review. Without conditions, `lead` rests on the judgment of a model alone, and the page has to say so.
- The reviewer may be the same model as the maker and miss the same mistake.
- Each change of a pack asks again, once in every project that handed something over.

## Open, for Drew

**May the Lead be started for such a decision?** Decision 003 lets a worker's question start a Lead, but never on a Claude subscription. If a decision is treated the same way, a Lead on Claude decides only while it runs, and everything else reaches the owner after all. Proposed: the tap that approves a task to [start by itself](003-dispatch.md#approving-a-task-may-start-it-later) also covers one start of the Lead for each result that it decides, if that tap named it with the account. It ends with that approval. Until Drew agrees, the rule for questions holds, and the owner can tap "Ask the Lead".

## Not chosen

| Instead of this | Why not |
|---|---|
| The project can only be stricter than the workflow | The owner sets the project. They would have to edit a pack to give more. |
| One switch "the Lead decides" for a project | It would include merging and deploying as soon as Orchard can do these |
| A limit for the project above all its workflows | A second place to look at. It can come when somebody has many workflows. |
| Confirm again only if the phases change, not their skills | Fewer taps. But the skill of a review is most of what the review is. |
| How sure the Lead is, as a number | The Host cannot check it, and a model is often sure when it is wrong |
| An agent that decides in place of the Lead | Nothing needs it yet. A review phase already gives a second opinion. |

## Steps

1. This decision, and the suggestion in the [format of a pack](../../contracts/pack/README.md#who-decides).
2. The word `clear` or `findings` at the end of a phase that only reads, and the rules above in `core`.
3. The setting of a project, the tool of the Lead, what is kept, and the page. **Done when** a project lets its Lead accept a passed and reviewed result, the page shows that the Lead did it and why, and the same case goes to the owner after the setting was taken back.
4. Ready and merge, together with the first [connector](010-private-extensions.md) that can do them. Deploy after that.
