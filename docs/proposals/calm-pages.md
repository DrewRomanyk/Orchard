# Calm pages

How Orchard's page changes after the owner's walk through version 4 ([issue 566](https://github.com/DrewRomanyk/Orchard/issues/566) has their words). It holds for every screen, also those that the owner has not seen yet.

## Why the pages were clumsy

Every rule of the Host became a sentence, a choice or a second tap on the page. **The Host keeps its rules. The page stops explaining them.**

1. **One thing to do for each screen,** and one filled button. What is rare or takes something away stands in a "…" menu.
2. **A sentence stays only if the owner would do something else without it.** No page says what does not happen ("merges nothing and starts nothing").
3. **A yes is enough.** Approving a design starts the work. Answering a question goes on with it. Sending a message gets an answer. No second tap for the same wish.
4. **Commits, branches, revisions, payer and reach stand under "Details",** closed at first. In front stands only what costs money for each use, or what is in the way.
5. **Words of the owner's world:** task, question, result, "Opus 5.6". Never publication, generation, stand-in, reach, hand over.
6. **One sign for "needs you":** one amber, one icon, in the sidebar, in lists, on the task and in the number. Blue: being worked on. Green: done, and what one can do. Gray: waits or rests.
7. **Safety is not talked about, it is there.** What the Host refuses is still refused, and then the page says why and what helps.

Still in force: `web/AGENTS.md`, the keyboard, the phone, dark, and `useShown` with `Act`: a tap counts for what was on screen.

## The frame

- **The sidebar folds away** (⌘B and an icon) and stays so on this computer. On top one row: search, and an icon "New" with *Task*, *Thread*, *Project*. Then Home, All work, Threads, and the projects with their tasks. Settings has an icon.
- **A panel at the right** can stand beside a page: the Lead, a question, a task's facts. It has a width that one can drag, closes with Escape, and is a whole page on a phone. Its address can be kept, because it stands in the query.

## Home

It begins with **Needs you** as a table. What should be done next is asked in a project, or with "New" from anywhere (the owner, 2026-12-26). Then **Being worked on**, one line for each task with what it does right now. Last a single line: "The Lead answered 4 questions for you today. Look through them".

- **Order:** what blocks others, then priority, then the oldest. The owner can choose another one.
- **In the row:** what is a yes or a choice of two or three is decided there, by the same rules as on its page, if the row has room for all that it rests on. Every result that can be accepted has "Accept" there: the row says in a few words what speaks against it, and then, or if the row cuts the summary, the tap first shows all of that and asks once more. "Open" stands at the end of every row and opens it at the right, so the list stays (the owner, 2026-12-26).
- **Priority:** urgent, high, normal, low. A task has its initiative's, and that has its project's, unless it says its own.
- **What the Lead answered** is a page to go through: one at a time, its question, its answer and the reason. "Fine" and "Correct", with keys, and then the next one.

## Work, for everything, a project or an initiative

One component with three uses, and the choice of view stays:

- **List,** grouped by state, needs-you first, with phase dots, priority, the agent and what it waits for.
- **What is done is one line,** "12 done", that opens, in the list and among the dependencies. There a done task stays only next to an open one that waited for it. Work to come always shows (the owner, 2026-12-26).
- **Dependencies,** a drawing from left to right of what waits for what. The same tasks can be reached as a list by the keyboard and by a screen reader.
- **Board,** a column for each state. Only looking, nothing is dragged.

A project's page: its name and "…" (settings, pause, archive), what needs you there, the work, and a field "Ask the Lead of …" that stays at the bottom. Sending opens the Lead at the right. Repository, checks, tools and the like move to the project's settings.

## Conversations

One component for threads, the Lead, and what a worker did. T3 Code is the measure.

- The words of the agent run over the whole width, without a frame. The owner's stand in a quiet bubble. Markdown, code with a copy button.
- **An agent looks the same everywhere** (the owner, 2026-12-26): the sign of its tool, the model and the effort, "Opus 5.6 · high". The account's name is the tooltip, and in sight only if two accounts have the same tool. Its place is the field, not a corner.
- **Every message has its time,** with the day if that is not today.
- **What it did in between** is one closed line, "Worked for 4 minutes · 12 commands · 3 files", that opens to all of it. While it works, the newest steps are in sight and the earlier ones behind "Show 23 earlier steps". What it says to people never folds. Nothing is left out. Known data is drawn as a card with the raw text behind it.
- **Helpers and commands in the background** stand above the field while they run, with their state. What a tool does not tell is not shown as zero.
- **The field stays at the bottom,** grows, and has the tool, the model and the effort in small below it. Enter sends, Shift+Enter makes a line. While the agent works, the button is "Stop" as long as the field is empty, also on a task: one tap, because "Continue" goes on from the last save.
- New lines come in by themselves while one is at the end. Otherwise a button leads down.

## A task

On top its name, one line on where it stands, and its way as a row of steps: *Design → Build → Your OK → Pull request → Checks and reviewers → Merged*. The steps come from its workflow. Below stands the one thing that is next:

| State | What is there |
|---|---|
| A design to read | The design, "Approve and start". The menu beside it has "Approve, start later". |
| It waits | For which tasks, as a small chain, or for which moment, such as "Your Claude plan is used up until 14:00" |
| It works | What it does right now, its plan if there is one, and the conversation. "Stop" is an icon. |
| A question | The question and why it is asked. Answers, the preferred one marked "Suggested". "Something else" is a field that needs words. "Answer and continue". Later is just leaving the page. |
| A result | What is different now in one or two sentences, **proof** (pictures, charts, a page to try, reports), checks, then "Accept and open the pull request" or whatever comes next in the workflow, and "Ask for changes". |
| Merged | What was made, and what is free now |

- **Changes** have comments on lines. They are collected and sent together with "Ask for changes".
- **Checks:** what must pass stands first, what only informs is gray. "Run failed ones again".

## Models

Tool, model, version: `Claude Code · Opus · newest`. An empty version means the newest, and the page shows which one that is now. A project has a default, so a task rarely asks. A plan that is used up waits for its reset. A model that is gone needs you. The owner can name others to fall back to, in order. At first there is none.

## The demo

People, companies and work that could be real, and no word about scripts besides the chip "Demo" in the bar on top. Agents have their real names. Lists are as long as in real life, and each state above is there from the start.
