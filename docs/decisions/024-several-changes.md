# 024 · One task, several changes

**Decided by the owner** ([many changes](../proposals/many-changes.md)): one task can hold several changes, each with a pull request of its own. The approval of the design approves their list. How it is built stands below. So far the data can hold several, and no design can name more than one.

## A change is a line

The data calls a change of a task a *line*, because "change" there is already whatever became different. A line is a row with an ID that stays and its number, which is the order of building.

- **Each step that builds is of exactly one line,** and each pull request too. A step that designs is of none, because the design names the changes.
- **What comes before and after a step is asked within its line:** where its work begins, what its result is built on, what a reopened result undoes, which step is the last one that changes files, and what the owner went on without.
- **A line has one accepted result and one pull request that counts.** "Nothing twice" therefore counts for each line: one open sending, one open wish, and a no that holds for that line alone.
- **Two lines can have the same files and the same commit.** What checks and reviews say counts for the pull request of their own line. As long as nobody can tell whose it is, a no of either counts and a yes of none.
- **A task is accepted only if every line is.** Who may act for a task ends then, and not with the first one.
- **Nothing in the data says "design", "change" or "rollout".** What the page counts comes from the lines.

A line has steps of its own instead of steps that repeat. So runs, saves, results, checks, reviews and tries keep the rules that they have, and there is no second place that says what a run was for.

## A task from before

It gets one line, and everything that was built and sent for it is of that one. No approval, right, result or decision is touched, so no old yes counts for more. A review of somebody else's pull request has one line too, which nobody can merge.

The columns came with `ALTER TABLE`, which can add no reference to two columns. Triggers refuse a step, a pull request or a wish that names no line of its task, also in data from before. They also refuse that one moves to another line later, and that a line with steps goes while its task is there.

## Not taken

| Instead of this | Why not |
|---|---|
| A task for each change, held together by a plan | The owner would approve several designs for one outcome, and each agent would have to read again what the last one knew |
| Steps that repeat, with the number of the round in each result | Every question about a result would need that number too, and one that forgets it mixes two changes without a word |
| Only a list of pull requests at the task | Checks, reviews and a yes are for a result, and a task would still have only one |
