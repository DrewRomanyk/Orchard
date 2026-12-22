# Proposal · Three directions for the UI

Mocks for Drew to compare, asked for on 2026-12-22. Nothing here is built, and nobody but the Lead has reviewed it. Open [directions.html](directions.html) in a browser. All three show the same made-up work, and what you do in one counts in the others. They share one look on purpose, so the structure is what you compare.

| | Lead first | Workspace | Control room |
|---|---|---|---|
| You start by | Talking to the Lead | Opening a task | Seeing what needs you |
| Like | Codex, Claude | T3 Code, Chrome | A dispatcher's board |
| Good for | Handing over a goal and answering a few questions | Watching or steering several tasks closely | Many tasks and accounts at once |
| Weak at | Finding one task among many | Showing what matters now. You have to look. | Reading code, and small screens |
| Phone | Works | Works, but cramped | Only as a list |

**Recommendation:** Lead first as the start page, with the tabs and the search of the workspace for a task you open. Keep the timeline as a page of its own, later.

## What the present contracts lack

| The mocks show | Needed for | What is missing |
|---|---|---|
| A Lead that splits a goal and starts workers | All | The Lead can only answer questions. It needs a plan that the owner approves, and a limit on workers and accounts. |
| A conversation with the Lead | All | Messages from the owner to the Lead, kept across its runs |
| One line about what a worker does now | All | Only a raw log exists |
| The model behind a worker | All | Always "Unknown" so far |
| Outcome, Acceptance and Scope as fields | All | A design is one Markdown text. Fields also let the Lead pass small edits safely. |
| Tasks that wait for each other | All | Only phases within a task have an order |
| An answer that lets the work go on | All | Continuing takes a tap today |
| When each phase started and ended, and waits | Control room | Partly stored, not offered to the page |
| How much of a plan is used | Control room | Only a reached limit is known. Not every tool may offer more. |

## Limits of the mock

The Lead does not answer, code changes are the same for every task, and Edit does nothing. The font comes with a Mac, so Linux would show another one.
