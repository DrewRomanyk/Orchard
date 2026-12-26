# The pieces of the calm pages

[`mock.html`](mock.html) shows [the brief](../calm-pages.md) for a made-up company, and `#/screens` lists all of it. Build each piece once, in `web/src/components`. Sizes are pixels, words in code are colors of `theme.css`.

**Type:** text 14, conversations and designs 15 at 1.6, headings 17, a task's name 24 (phone 21), all bold is 600. `--text-xl` becomes 1.5rem, 1.0625rem is new. **Radius:** menus 6, buttons 8, cards 12. **Gutter:** 32, phone 16. Lines of prose end at 736.

| Piece | Measures and states | At 390 | Replaces |
|---|---|---|---|
| **State sign** | 16. Needs you: a disc, `count` with edge `needs-mark` and "!". The number is the same disc, 20. Rings: `working` turns, `done`, on its way ¾, waits dashed `input`. | same | `Glyph` |
| **Sidebar** | 268, folded 52. Rows 33. Open: `background`, words `primary`. Below: Settings, the plan's rest. | drawer 304 | `Sidebar` |
| **Bar** | 52, line below. Has a place's name, which stands nowhere else. | menu, last two names | `TopBar` |
| **Needs-you table** | Frame `border`. Head 34 on `hover`, rows 68. Kind 120, task, project 104, urgency 144, since 72, buttons 232. Suggested: `accent`. A decided row stays. | kind, name, question, buttons below each other, no "Open" | `Needs` |
| **List of work** | Band 32 on `hover` with sign and word. Rows 42: priority 30, name 34 %, what, steps 88, agent 144, since 64. | name, what | `Work`, `Projects`, `Initiative` |
| **Dependencies** | An area for each initiative, `muted`. Cards 240 × 80, gaps 56 and 16. | area scrolls | new |
| **Step row** | 28 high. Now: pill in `needs-soft`, `working-soft` or `done-soft`. Done ones open what they made. | signs, only now has its word | `TaskHead`, tabs |
| **Decision bar** | 56, line above. "Next: …", then the buttons, the filled one last. With comments, "Ask for changes, 1 comment" is filled. | filled one on top, 44 | `HandOver`, `Begin` |
| **Conversation** | 864 wide. Owner: `muted`, at most 80 %. Agent: sign, name, no frame. What it did is one closed line. | same | `Talk`, `LeadTalk`, `Log` |
| **Field** | Edge `input`, focus `primary`. Button 34, filled only when there are words. At work and empty: Stop. Chips above, 32, for helpers and commands. | text 16, chips scroll | `Note`, textareas that send |
| **Panel** | 448, from 352 to 60 %. Address `?panel=`. | whole page | `TaskSide` |
| **Menu** | Rows 32. Taking away is last. | rows 44 | `Pause`, `Drop` |
| **Setting row** | At least 54, line between. Name in 600, one short line below, control right. Kept at once, no Save. | control below when it has no room | `Settings`, `ProjectSettings` |
| **Workflow** | The step row, each step a button: circle 28 with who accepts (you, the Lead, by itself), name, who. The open one stands on `muted` with its fields below. | steps below each other | `Accepts`, `Packs` |
| **Model picker** | 496. Tool, model, version side by side, plan's rest below. Version is "newest" unless one is chosen. | whole width | `Models` |
| **Plan's rest** | Bar 6 high, `done`. Percent left, and until when. Fallbacks are a numbered list, empty at first. | below each other | `Left`, `Limit` |
| **Artifact** | Frame. Head 52: sign, name, number, where it lives, "…". Then a line for each fact, first what is missing. What only informs is gray. | name wraps | `Artifact`, `PullRequest` |
| **Toast** | 44, one line, "Undo". Goes with the next click. | same | new |
| **Card of data** | Name, "Raw", pairs. The Lead's proposal is one. | two pairs a row | `Proposal`, `Output` |

## Rules one does not see

- **Widths ask the container** (`@container`: 896, 688, 576), never the window, because of the panel.
- **A page and its panel are one screen** with one filled button. The project's field goes while the Lead is open.
- **A comment is marked in `accent`.** Amber stays for "needs you".
- Only the signs of the tools have colors of their own.
- Back and forward: only in the installed app.

- **Sending the words makes the task.** No second yes: the Lead says which steps it takes, and "Design it first" changes that. The right to start still comes from the project.
- **Only what goes outside has a Save:** a changed command such as `/ci go`. It is off until something changed, and saving sends nothing.
- **Archive has no question, but Undo.** Delete wants the name typed, and never touches the repository.
- A new workflow or check holds for new tasks. Work that has begun keeps its steps.

The mock has no banner, error or loading: keep `Place`, `Unsure`, `Wait`, `Act`.
