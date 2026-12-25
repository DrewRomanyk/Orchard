# 012 · Who decides at a checkpoint

Proposed on 2026-12-23 for [issue 107](https://github.com/DrewRomanyk/Orchard/issues/107). Drew decided the direction: the owner may let the Lead decide, and that is a setting. Everything else here is a proposal. **Built are that a workflow can write down a suggestion, [going on without a phase](#going-on-without-a-phase), [the word of a review](#the-word-of-a-review), and in the store [the setting and what a decision rested on](#the-first-version).** The [Lead's tools](#the-first-version), the [routes](../../crates/host/src/orchard/accepts.rs) and the [page](../../web/src/screens/Accepts.tsx) for the setting are built too. Until the owner chooses something else there, they decide everything. [The first version](#the-first-version) says what comes next and in which order. Claude and GPT-6.3 Astra read this first version, and their points are in it.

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

**Not checkpoints, and always the owner's:** creating a task or accepting the Lead's list, questions about a decision or a permission, waits that get looser, [going on without a phase](#going-on-without-a-phase), dropping, completing an initiative, reopening what was accepted, and every setting: checks, budgets, accounts and who decides. So each task has at least one tap of a person.

**Accepting comes before the review.** Review starts only when Implement is accepted, because it looks at the accepted commit. So "the Lead accepts Implement" means "good enough to be reviewed", also if checks were its only condition. It makes the branch in the owner's repository and lets the next phase start. A task counts as `accepted` for others only when every phase is accepted or [left out by the owner](#going-on-without-a-phase), so nobody else goes on before the review unless the owner said so. **The reviewed acceptance is the one of the review phase,** or of a later phase that also asks for the review. A merge belongs after that one.

**A yes starts nothing.** What may start is still in [decision 003](003-dispatch.md). A yes of the Lead to a design therefore never says that the task starts by itself. For everything that [waits](009-waiting.md), its yes counts like the owner's.

## Going on without a phase

Verify and Review are one more agent each. For one changed sentence that can be more than the owner wants. So they can go on without them, with one tap that names what it leaves out.

- **Only the last phases, all of them together, and only if each just reads.** Then the accepted files are the same either way. A phase that changes files cannot be left out, and neither can one that comes before such a phase. No worker may be at one of them, and no result or question of one may wait for the owner.
- **It is not an accepted result.** Orchard keeps it as what it is: which result the owner stopped at, for which approval, who and when. The task's result is the last accepted one.
- **It is said wherever it counts:** beside the phase, in the news and the Inbox ("accepted, without Verify and Review"), before a pull request is sent, and in its text.
- **It never holds as `independent_review`,** because unknown is not a yes. What needs a review still goes to the owner.
- **It ends** when that result is reopened, or when a design is approved again, because it was for the one before. Both taps show it first. The owner can also bring the phases back, until the work was sent or merged without them. A page from before they did that cannot leave them out again.
- **Only the owner can do it.** No Lead and no worker has a word for it. A workflow has none either: it suggests, and the owner overrules it for one task.

## The workflow suggests, the project counts

1. **A workflow only suggests,** also one of Orchard's own. Otherwise attaching a folder would give away the right to decide.
2. **The owner confirms it for a project.** The page shows each checkpoint with the suggestion, its conditions and what the project says now. The owner can change each one, stricter or looser, and then confirms all of it with one tap. That list is the only one that counts. It overrules the workflow in both directions, because the owner set it.
3. **It is for exactly what was on screen:** the project, the account of its Lead, and the whole text of the workflow: the phases with all their words, the suggestions, the text that a design starts from, and the skills that the phases name. If any of the text changes, new tasks ask the owner again. The page says that the workflow has changed since and what changed, and one tap gives the right again. So nobody gets a softer review by editing a file. The folder of the pack does not count: if it moved, or a second one has the same text, nothing about what was confirmed is different. If the Lead gets another account, the owner decides until they give the right again, because another tool may judge worse and sees other data. Orchard's own skill for the Lead comes with the program and does not ask again.
4. **What a task keeps and what is confirmed are two things.** The task keeps its workflow for good. What is confirmed is looked up at each decision. So taking it back reaches a task with an old workflow too.
5. **Only the owner changes it.** No agent has a tool for it, and a new account for the Lead gets nothing until the owner gives it the right.
6. **The first tap of a task shows it,** for example "The Lead accepts Implement if all checks passed. You accept Review."

**Taking it back** is one tap for a workflow or for the whole project. It counts at once: every open decision goes to the owner, and a yes that is on its way is refused. It stays refused if the owner gives the right again, because each setting has a new number. What the Lead accepted before stays and can be reopened as usual. Giving more counts from the next result on.

## Conditions

A phase can name these for the Lead. They are always about exactly the commit of the result and the approval in force.

| Condition | Holds if |
|---|---|
| `checks_passed` | The project has at least one check, and every one passed |
| `independent_review` | The phase that the workflow [marks as the review](#what-makes-a-review-independent), after the last change, ended with [`clear`](#the-word-of-a-review) |

- **Unknown is not a yes.** A condition that failed, is missing, still runs or is about another commit sends the decision to the owner.
- **A no is stronger than a later yes about the same commit.** Otherwise a Lead could ask until somebody agrees. **A repair ends it:** what was found on commit A says nothing about commit B. A clear review of B is enough, and an old one of A is not.
- **A review needs a word that Orchard can read,** see [below](#the-word-of-a-review).
- **A phase cannot ask for a review of its own changes,** because the review comes after it. The reader of a pack refuses that.
- **`independent_review` only counts together with `checks_passed`** in the setting of a project. A review can say `clear` although a command of the project could not run for it.
- **The owner's conditions are not in the file.** The owner may still accept with a failed check, as today, so `needs` beside `owner` is refused.

### The word of a review

A phase that its workflow marks with `review` has to end with one word:

| Word | Meaning | Its gaps |
|---|---|---|
| `clear` | Nothing has to be repaired before going on. Something small can stand in the summary. | None |
| `findings` | Something has to be repaired, or could not be checked | At least one, and each finding is one |

- **It is the reviewer's word.** Orchard knows who said it and about which commit, not if it is true. The page shows it with the tool and the model that said it, and never as a check that passed.
- **Orchard refuses a result without it,** and one whose gaps do not fit. The run goes on and can hand it in again. A phase without the mark cannot have the word.
- **It counts for tasks made since then.** An older task keeps its review as it was, also with a workflow that had the mark. The same goes for a list that a Lead proposed before then: its tasks have a review without a word.
- **What Orchard checks itself is no gap of the review.** A gap is what the review should have looked at and could not. That a command of the project cannot run inside a run stands in the summary. Otherwise `clear` would hardly ever come in a project like this one. So `clear` never says that such a command passed, and if it is no check of the project, nobody ran it. How often it comes is to be counted before `independent_review` is offered as a condition.
- **Findings can be sent.** The gaps of an accepted review stand under "What is missing" in the [text proposed for a pull request](014-publishing.md). That is wanted.
- **It gives nobody a right.** The owner still decides about the result of the review.

### What makes a review independent

Not every phase that only reads is a review. So the workflow marks it with `review`, and Orchard holds it to this:

- **It starts fresh,** with only the brief that follows from the confirmed workflow. It never goes on in the conversation of another run.
- **Maker, reviewer and Lead are three different runs.** That holds over changes of role too: a run that made any part of the change, or that was the Lead of this project, reviews nothing.
- **The Lead did not steer it.** If the Lead answered a question of the review or wrote to it, or if Orchard cannot tell where a part of it came from, the owner decides.

The three may use the same model. This keeps out a reviewer that the Lead talked into something, and not a mistake that all of them make.

## What always goes to the owner

Also with `lead`:

1. No setting is confirmed, or it was taken back.
2. A named condition does not hold.
3. A check failed, is missing or still runs, named or not. Accepting despite a check is the owner's alone.
4. The Lead wrote any part of it, in this run or an earlier one, or nobody can tell who did. Whoever made a result never accepts it.
5. Saying yes to a design would close an open question that only the owner can answer.
6. Agents said no three times in a row at this checkpoint. A decision of the owner starts the count again. This ends an endless back and forth. It belongs to the later step in which [the Lead says "no" itself](#the-no-of-the-lead).
7. A run that started by itself made it. The right covers what the owner set going, and not a chain that goes on without them. So a phase has either a start by itself or a yes of the Lead, and the page says so.
8. The Lead hands it up, cannot run, or did not decide [within 15 minutes](../../crates/core/src/lead.rs). An idle Lead is never a yes.

### Small edits of an approved design

**Agreed with the owner on 2026-12-21, not built.** Until then every edit of an approved design goes to the owner. It needs a comparison that can be relied on first ([issue 10](https://github.com/DrewRomanyk/Orchard/issues/10)), because the present one misses reordered sections.

| The edit touches | Careful | Balanced, the default | Hands-off |
|---|---|---|---|
| Typos, wording, layout | Lead, listed | Lead, listed | Lead, silent |
| Details outside the parts below | Owner | Lead, listed with Undo | Lead, listed |
| Acceptance, scope, or anything the owner answered | Owner | Owner | Owner |
| Money, permissions, personal data, release | Owner | Owner | Owner |

The last two rows cannot be changed, and the Host compares those sections itself. Whoever wrote an edit cannot pass it.

## What "unsure" is

A Lead can always say that it is unsure, but it can also be sure and wrong. So with `lead_when_sure` the Host also looks for signs. **They are signs and no proof:** a worker can leave out a gap, and a design can change what customers pay under the heading Scope. Whoever has work where that must not happen picks "You".

| Checkpoint | Sign |
|---|---|
| Accept | The result names a gap |
| | A review of this commit found something, or gave no clear word |
| | In this phase the Lead answered a question itself. It would accept what rests on its own reading. |
| | The change touches a file whose name stands in a check's own command, or one that agents follow, such as `AGENTS.md`. See [what a worker can weaken](#what-a-worker-can-weaken). |
| | Orchard cannot tell what the change touches, because nobody knows where the work began |
| | A check changed or ran again after Orchard looked at the change |
| | The Lead cannot read all of the change, because it is too long or no text, or Orchard cannot read it |
| Design, and accept in a task with such a design | It says something under Money, Permissions, Personal data or Release. An empty heading is no sign, and neither is one with only "None", "Nothing" or "No". If Orchard cannot tell what stands under which heading, one of these words anywhere is the sign. A heading that cannot be read for certain is one too: it holds a hidden character, an entity, a letter that is not a plain one, a link, a picture or a tag inside of a word, or marks that hide one of these. Where Orchard cannot tell what is code, it looks at every heading after that. An umlaut counts as well, which only costs a tap. A `<` in the text is none, because a sign that always comes is soon ignored. |
| Design | It changes Outcome, Acceptance or Scope of a design that the owner approved |

Most honest results name a gap, so this choice still asks often. That is meant: a gap is the worker's own doubt. If it asks too often, `lead` with conditions is the better choice, not a worker that hides its gaps. Orchard counts which sign sent how much to the owner. Nobody adds another sign before that was looked at on real tasks.

## The Host enforces it

The Lead gets one tool, for one open checkpoint at a time: yes, or hand up with a recommendation. In the same step in which the answer is stored, the Host compares all of this with the present:

- everything that [the owner's tap](005-join.md) for the same decision compares, such as the commit, the approval and the checks, and for a design also what it closes, stops and outdates,
- the reviews it rests on, by the ID of each result. A review leaves no files, so a replaced one can have the same commit.
- the number of the setting, and the run and the account of the Lead,
- everything that would send it to the owner.

If something changed, nothing is accepted and the owner has it from then on. What the Lead is told in its instructions only helps it to ask well.

**Kept with each decision,** and never changed later:

- what the workflow suggested, what was in force in the project, and why the two differ,
- who decided: the owner, or the run of the Lead with its account, and the number of the setting,
- the commit, the approval, each check with its attempt, each review with its run and its word, and the gaps,
- the reason of the Lead in its own words, or why it went to the owner.

Today each decision of the owner keeps the number of the setting that counted, each check with its attempt, and each review of the same commit with its word. The result itself has the commit, the approval and the gaps.

The page then says "Accepted by the Lead", with this below it. Such decisions are news and not under "Needs you".

### Ways around the owner

What a Lead, or a text that it reads, could try. The [rules](../../crates/core/src/accept.rs) of the last column are built, and so is the [step that stores the answer](../../crates/store/src/lead_accepts.rs), with a [test](../../journeys/lead-accepts.rs) for each way that ends there. The Lead's [tool](../../contracts/worker-tools/README.md#the-lead-and-a-result) ends in it. Only a tap of the owner gives the right, on the page "Who accepts results".

| Way | What stops it |
|---|---|
| Accept without a setting, after it was taken back, or with its old number after it was given again | The number is compared from the moment Orchard finds the result until the step that stores the answer |
| Accept a phase, a workflow or a project that the setting does not cover | It counts for one phase, one text and one project. The Host reads the workflow and its marks from the pack and never from the page. |
| Accept something else than it read, or what its tool cut away | It reads in [parts that no tool cuts](../../contracts/worker-tools/README.md#the-lead-and-a-result), and its yes is refused until it was given all of them. Its answer names one result, which has one commit and one approval. Checks and reviews are read again in the step that stores it, and a check that ran again is another one. If an earlier review is replaced, that outdates every later result. |
| Accept what somebody also steered from outside, without knowing it | It reads [what the plugin said about that](../../contracts/worker-tools/README.md#the-lead-and-a-result), as the owner does beside the result. That alone sends nothing to the owner. A person who writes in the plugin's product at the very moment of the yes can come too late, and then the result says so afterwards. |
| Accept despite a check | Its tool has no word for it, and any check that did not pass goes to the owner |
| Accept its own work | Only a worker of a phase makes a result, and only the project's Lead has the tool. A run never changes between the two. |
| Steer the review, or accept what rests on its own answer | An answer of the Lead in that phase sends the result to the owner, until the owner answered it themselves |
| Accept the review of a pull request, whose author can steer what the reviewer says | [Only the owner accepts it](016-review-of-others.md#the-code-of-somebody-else), whatever the setting says |
| Pass over a doubt | [The Host looks for the signs](#what-unsure-is), not the Lead |
| Give itself the right | No tool changes a setting. A list of tasks or a pack only suggests. |
| Tire the owner out | The Lead cannot send work back, so no round goes on without a tap of the owner. A limit comes [if that changes](#the-no-of-the-lead). |
| Come late | An ended run is refused, and a repeated call decides once |
| Start more than the owner allowed | A yes starts nothing, except what the owner [approved beforehand](003-dispatch.md#approving-a-task-may-start-it-later). It sends nothing. |
| Go on while the project or the task is paused, or after the task was dropped | It gets no result then, and what it already has goes to the owner. It does not come back afterwards. |
| Decide while the owner is at it | Whoever is stored first counts. After a decision, a note or "I decide this" of the owner the Lead is refused, and its answer is not kept for later. If the Lead was first, the owner can reopen it. That a page is open is no sign, because Orchard cannot tell who looks. |
| Work on another account than the owner had in mind | The setting names the account. The tap that gives the project another Lead or none ends it in the same step, and what this Lead has goes to the owner. The same happens when an account that is paid by use goes away or gets other settings, which can be another provider or bill. It never comes back by itself, also not with the old account, and not by a tap on a screen from before it ended. |

### What a worker can weaken

The owner chooses the command of a check. What it runs lies in the repository, so a worker can change a test in the same change that it is meant to try. "Passed" then says less than it seems. **No program can tell a good change of a test from a bad one.** So Orchard does what it can tell [by names](../../crates/core/src/touched.rs):

- **The owner decides** if the change touches a file whose name stands in the command, such as `check.mjs`, or one that agents follow. Only the name counts, in any case. So `cd web && ./check.sh` needs nobody who understands a shell, and a file with the same name in another folder asks once too often.
- **The Lead and the page name** every changed test, script and setting, as far as its name says so. That sends nothing to the owner, because most good changes touch a test.

**This stays open:** a script that the named one calls, a file in a folder that the command names (`bats checks/`), one that the command names in another way (`python -m tools.check`, `make -fcheck.mk`), one that a tool finds by itself, a test with an unusual name, and code that behaves differently while it is tried. `make check` with a changed `Makefile` and `npm test` with a changed `package.json` are such cases: the Lead and the page name these files, and the owner is not asked. The independent review reads the change and can see that. Whoever cannot live with it picks "You".

### The "no" of the Lead

**Chosen on 2026-12-24 by the project lead, and built: the Lead writes the words, and the owner sends them.** No worker [starts again by itself](003-dispatch.md#what-the-owner-approved-beforehand), so each repair has a tap of the owner anyway. The owner taps "Send back" and then "Continue", because deciding and starting stay two things. A "no" of the Lead itself would save the first of the two, for the price of a right, a limit and a new kind of message.

- When the Lead leaves a result to the owner, it can add what is wrong, where, and how one sees that it is repaired.
- The result comes to the owner as today. "Send back" has these words in its field already, marked as the Lead's. The owner can change or empty them, and nothing is sent without their tap.
- The worker gets what the owner sent. The words of the Lead stay with the result, so later one can see both. They are for this result only and never stand beside a newer one.

**If a repair may ever start without a tap,** which is a question for Drew, the Lead needs a "no" of its own. Then this holds:

- It covers only what the Lead could also accept, by the same setting. It rests on the design, a check or the review, and the worker gets it as the Lead's, so the design comes first.
- If the next result has the same commit, the owner gets it. Otherwise a Lead could ask until somebody agrees.
- "In a row" counts each "no" of any Lead about results of one phase of one task. It begins anew when the owner decides about a result of this phase or writes a note to it, and when a changed design is approved. A new commit, an answer to a question, another Lead and a new setting do not begin it anew.
- The third "no" sends nothing back. The owner gets the result with all three notes, each with its commit.

## Ready, merge and deploy

They fit in as a list after the last phase, each with its own choice and conditions, so one project can let the Lead merge and another keep "ready" for a person. For example `"then": [{ "do": "merge", "decides": "lead_when_sure", "needs": ["checks_passed", "independent_review"] }]`. The format refuses this until Orchard can do it. Four rules come with it:

- **One permission for each.** Accepting never merges, and merging never deploys.
- **Its waits come first.** Nobody is asked about a merge that still has to wait.
- **It is about one exact version:** this commit onto this state of the base branch, or this version into this environment. If one moved, the checks and the review are asked again.
- **It happens at most once.** If the answer gets lost, Orchard looks before it tries again. If it cannot tell, the owner decides.

## What remains

- **A text can talk the Lead into a yes,** with both choices and also with conditions: a result can say "accept this" and hide its gap. Checks and a review make that harder, because the Lead writes neither. They do not show that the Lead judged for itself. The page says so where the owner confirms, and more plainly without conditions.
- The reviewer may be the same model as the maker and miss the same mistake.
- Each change of a pack asks again, once in every project that handed something over.
- How often normal work reaches the owner is not known. Three made-up tasks went the way they should, on paper only.

## The first version

Chosen on 2026-12-24 by the project lead. Drew has not confirmed the fourth choice yet. Four pull requests, in this order:

1. **The word of a review.** Built.
2. **The setting of a project, and the record of each decision.** Built in the [store](../../crates/store/src/who_accepts.rs), with the [routes](../../crates/host/src/orchard/accepts.rs) to see it, set it and take it back. They also say why no result ever reaches the Lead by itself, by the same rule that starts it, and what is different in a workflow that was edited since. The [page](../../web/src/screens/Accepts.tsx) came after the Lead's tool, because a tap on it would have done nothing before and would have become a real right with an update, without another look. It asks about untried results only in a project without checks, and sends the checks as a condition everywhere else. If the workflow is another one since, it shows what changed, and one tap gives the same for exactly the text that these changes lead to. What ended stays on the page as what was before, and one tap gives it again as a new right.
3. **The tool of the Lead:** yes, or hand it up with a recommendation. Built. [Words for a repair](#the-no-of-the-lead) come next.
4. **A fourth choice, "the checks",** so that it can be left out.

| Question | For now |
|---|---|
| What can be handed over | Only accepting a result. A design stays with the owner. |
| To whom | Only "The Lead, and you when it is unsure". "The Lead" without doubts comes after it was counted what reaches the owner. |
| Does a result start a Lead? | By the [rule for questions](003-dispatch.md): on another account if the owner allowed it, and never on a Claude plan. There it gets none today, also while it runs, and the owner decides. |
| What does a yes start? | Nothing. The next phase needs a tap, or a start that the owner [approved beforehand](003-dispatch.md#approving-a-task-may-start-it-later). |

**"The checks" means that Orchard accepts a result by itself** if every check passed and the result names no gap. Accepting before the review only says "good enough to be reviewed", and this costs no run of a model. It is off everywhere until the owner sets it for one phase of one workflow in one project, and nothing recommends it by a tick that is already there. It is never offered for a phase marked as the review or for the last phase of a task, because what is accepted there can be sent. It never holds if the project has no check, if nobody has seen one of them run, or if one was skipped.

**What the setting keeps:** the project, the exact workflow, the choice and conditions of each phase, its number, who set it and when, and when it was taken back. It keeps the account of the Lead and the whole text of the workflow with its skills, and a task falls under it only if it keeps the same text. So an edited workflow asks again without comparing versions. A tap from a screen that is older than the newest setting is refused, also if that was taken back since. The text also holds Orchard's own skill for workers, so an update that changes that skill asks again too. The Lead's own skill of a pack is not in it. What each decision keeps is [above](#the-host-enforces-it).

## Open, for Drew

**May "the checks" be a choice at all?** It is a right that nobody had before, so nothing of it is built before the other three.

**May the Lead be started for such a decision?** Decision 003 lets a worker's question start a Lead, but never on a Claude subscription. Today a decision is treated the same way, so a Lead on Claude gets no result at all, and the owner decides. Proposed: the tap that approves a task to [start by itself](003-dispatch.md#approving-a-task-may-start-it-later) also covers one start of the Lead for each result that it decides, if that tap named it with the account. It ends with that approval. Until Drew agrees, the rule for questions holds.

**Later: a Lead that already runs.** Giving something to a run that the owner started is no start, so a Lead on Claude could have a result while it runs. That is a small change of its own, for questions and results together. If that run ends without a word, the result goes to the owner and starts nothing.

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
2. The word `clear` or `findings` at the end of a review. Built.
3. The setting of a project, the tool of the Lead, what is kept, and the page, as [the first version](#the-first-version) says. **Done when** a project lets its Lead accept a passed and reviewed result, the page shows that the Lead did it and why, and the same case goes to the owner after the setting was taken back. The [journey](../../journeys/seven-steps.rs) for it is what a private setup wants to try first, and it runs through the whole program with a stand-in agent: accepted by the Lead, taken back, the same case at the owner, with a restart of Orchard in between, a check that ends after a newer one was asked for, and a review replaced on the same commit. That the end of one check cannot count twice is tried in the [store](../../journeys/answer-once.rs).
4. Ready and merge, together with the first [connector](010-private-extensions.md) that can do them. Deploy after that.
