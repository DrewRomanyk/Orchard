# The pieces of the calm pages

[`mock.html`](mock.html) shows [the brief](../calm-pages.md) with a made-up company. `#/screens` lists every screen, Settings has light and dark. Build each piece once, in `web/src/components`.

Text is `base`, in conversations and designs `lg` at 1.6, names of pages `xl`. Radius: `sm` in menus, `md` for buttons, `lg` for cards. Gutter 32 px, on a phone 16.

| Piece | How it is | Replaces |
|---|---|---|
| **State sign** | 16 px. Needs you: one disc for every reason, `count` with the edge `needs-mark` and "!". The number in the sidebar is the same disc. Others are rings: `working` turns, `done`, on its way (three quarters), waits (dashed, `input`). | `Glyph`, all its marks |
| **Row of work** | A table with fixed columns: sign 28, name 34 %, what, steps 88, priority 32, agent 208, since 56. On Home the buttons are last, 256. The whole row is the link. A decided row stays, with its answer. Narrow: "what" goes below the name. | rows in `Needs`, `Work`, `Projects`, `Initiative`, `Waits` |
| **Views** | List, Dependencies, Board. Boxes 224 × 76, gaps 72 and 18. | `Work` |
| **Panel** | 448 px, from 352 to 60 % of the window, bar 48. In the address as `?panel=`. | `TaskSide`, `LeadTalk` |
| **Step row** | The steps are the tabs. A done one opens what it made, a later one does not open. Narrow: only the open one has its word. | `TaskHead`, the tabs in `Task`, `Next` |
| **Decision** | The buttons follow what they decide, and stick to the bottom when that is long. The yes is filled, but with comments "Ask for changes, 1 comment" is. | `HandOver`, forms in `Result`, `Review`, `Question`, `Begin` |
| **Conversation** | 736 px wide. The owner in `muted`, at most 80 %. The agent without a frame. What it did: one closed line. | `Talk`, `LeadTalk`, `Log`, `Threads` |
| **Field** | Edge `input`, focus `primary`. The round button, 32 px, is filled only when there are words. At work and empty: Stop. Helpers sit on top, 12 px narrower at each side. | `Note`, textareas that send |
| **Menu** | Rows of 32. What takes away is last, after a line. | `Pause`, `Drop`, `OutOfSight` |
| **Card of data** | Name, "Raw", then pairs or rows. The Lead's proposal is one. | `Proposal`, `Output` for known data |

## Rules one does not see

- **Widths ask the container** (`@container`), never the window. The panel makes a page narrow too.
- **The mark for a comment is `accent`.** Amber stays for "needs you".
- **A page and its panel are one screen,** so the project's field goes while the Lead is open.
- **The suggested answer** is first, with a `primary` edge in a row and "Suggested" on the page.
- Back and forward appear only in the installed app.
- On a phone there is no "Open", because the row is the link.

The mock has no banner, error or loading. Keep `Place`, `Unsure`, `Wait` and `Act`.

Still to come: models, a new task, settings, a new project, and an artifact.
