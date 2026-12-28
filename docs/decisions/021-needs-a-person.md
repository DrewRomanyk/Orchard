# 021 · What always needs a person

**Decided by the owner on 2026-12-26** ([many changes](../proposals/many-changes.md#who-allows-what)): for the space, a project or an initiative they can say of each action that it always needs a person. It only ever takes away. No workflow, task or Lead can give it back. It had to be there before anything merges by itself. How it is built, where they left it open, stands below.

## The rule

One rule in [core](../../crates/core/src/needs_person.rs): any level is enough, so the strictest wins. The [store](../../crates/store/src/needs_person.rs) answers it in one function, `held`, from one table. Every way by itself asks it in the transaction that writes the action down, and once more before its program starts. So a setting that comes in between still stops it. A task in no initiative follows its project, and something outside that several tasks have follows all of them.

| Action | Who asks |
|---|---|
| Start an agent | A start that was approved before, one after an answer, one after news, a try, and the Lead for a question or a result |
| Accept a result | The Lead's yes, and giving it a result at all |
| Push a commit, open a pull request | The right to open something new, before it is written down, before the push and before the opening. It pushes first, so either of the two is enough. |
| Answer on a pull request, merge it, anything else outside | Rules for artifacts, for themselves, the Lead and a worker. One that is called `merge` is a merge at every kind, also if a comment such as `/merge` stands in for it, and so is a request that is over once the state is `merged`. It is then both, and either switch keeps it. |
| Open a flag for more people | Each step of a schedule, also the first |

**A new way by itself is noticed.** [A test](../../journeys/always-needs-a-person.rs) reads which methods of the store write without a tap. Whoever adds one says there which action it asks for, or why nothing happens by it. In core, every reason to start names whether it is a tap.

## What does not ask

- **The owner's own tap,** also an answer with which the agent goes on, if it is newer than the setting. A comment that they pick for an agent that runs starts nobody.
- **Turning a flag off** after a crossed limit. It is the direction that harms nobody more, as with a pause ([020](020-rollout.md)). The setting says so.
- **The project's checks, looking at what is outside, and the branch of accepted work in the owner's repository.** The first two change nothing for anybody, and the third belongs to the yes to the result.

An agent that runs goes on. The setting is about what happens next, and to stop somebody is another tap.

## What was allowed before

It does not end, it rests, and the page says in one sentence which setting keeps it, with the way there.

- **What has an owner's question of its own becomes one, and stays one.** A question for the Lead, a result, a pull request and what a rule would do wait under "Needs you", with the exact words that would have gone out. Loosening takes nothing back from there, because the owner may be reading it. A rule asks once for each version, and its question goes away if the rule does not want it any more.
- **An approved start and the news that an agent waited for** rest where they are.
- **A flag does not stand still.** It is still watched, and asks before each step. One yes is for one step.

## Taking away is easy, giving back is not

- **Turning it on always works,** also from an old page, because it only takes away.
- **Turning it off names the setting by its number.** Said anew it has another one, so an old page loosens nothing newer.
- **It starts nothing at once.** The page first names what would go on by itself: approved starts, agents with news, and flags. None is chosen beforehand. The tap carries that list, and if anything else is in it by then, nothing changes. What the owner leaves out needs its own tap: the approval is taken back, and the flag is paused.
- **A right to open covers only what is accepted after that,** as a new right does ([014](014-publishing.md)).
- **Moving a task out of an initiative that held it starts nothing either,** and neither does taking something outside from a task. It is no way around the list. That counts for the flag of another task too, if it rested only because of this one.
- **Only the owner, by a tap.** No tool of an agent or a Lead reaches it.
- **Going back to an older Orchard** ends all that was allowed once, as before. So nothing that was held goes, although the older one does not know the setting.

## Where the next things go

- **What a workflow allows** is asked before this and never instead: an action happens only if the workflow lets it and `held` says nothing.
- **A hold on one merge** ([many changes](../proposals/many-changes.md#the-way-of-one-change)), as a button or a label, is one level below the initiative: a row for one change in the same table and one more arm in `held`. A label is read before each merge, so it needs no row.
- **Orchard's own answers to reviewers, later commits and drafts by itself** are `Answer`, `Push` and `Open`. They need no new switch.
