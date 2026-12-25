# The Lead's list of new tasks, format 1

The store keeps a list, accepts it with one tap and declines it, see [the journey](../../journeys/accept-a-list.rs). The Lead sends it with `propose_tasks`. The Host shows it to the owner at `GET /api/projects/:id/proposals` and takes both taps. The page shows it at `#/projects/:id/proposal`. The reasons are in decision [009](../../docs/decisions/009-waiting.md#next-a-plan-change) and [012](../../docs/decisions/012-who-decides.md). A running Lead proposes a list. The owner accepts exactly the list on screen with one tap, or nothing of it.

**Format 1 only adds tasks.** To change, split, move or drop one that exists comes later, each with what it does to a running worker. Until then the Host refuses those fields.

## What the Lead sends

[The list](tasks.schema.json), with an [example](example.json) of two tasks. [refused.json](refused.json) has changes that make it invalid.

| Field | Meaning |
|---|---|
| `key`, `onNew` | A name inside this list, so that one new task can wait for another. The task's real ID is made at the tap. |
| `design.accept` | `true` for a small task: the tap approves this design too. `false`: the design stays a draft and is approved later, by a tap of its own. |
| `starts` | What the Lead suggests: these phases start by themselves on this account. Only together with `accept: true`. |
| `waits`, `flag` | As in [waits](../waits/README.md), but a task without a flag leaves `flag` out. |
| `thread` | The thread that the task comes from, if the owner [handed one over](../../docs/decisions/017-threads.md#turning-it-into-a-task). The Lead names the `threadId` that `take_messages` gave it. The owner sees the thread at the line before the tap, and at the task afterwards. It says only where the task comes from. |

A design in a list has at most 20,000 characters, fewer than one that the owner writes. A longer one belongs in a task of its own. Fill in every section: where the tap approves a design that still has a hint of its workflow's template, the page tells the owner so. The whole list has to fit into one message of 1 MiB.

The Host refuses the whole list and says which line and why, if

- it has no task, or a task has no title,
- a key is there twice, or `onNew` names no other line,
- a workflow, a phase, an account, an initiative or a task does not exist, the initiative is not open or belongs to another project, or the other task was dropped,
- a line names a thread of which this run of the Lead got no message,
- the waits break a rule of [waits](../waits/README.md), for example with a circle,
- `design.accept` is `true` and designing still waits for something. Then the design stays a draft, or it waits only for a design that the same tap approves.

A missing budget or a signed-out tool is no reason to refuse it. The owner can repair both and sees them beside the line. An account of a plugin in `starts` is refused, from the Lead and in the tap, because [each run there needs its own tap](../../docs/decisions/003-dispatch.md#what-the-owner-approved-beforehand).

A project has at most one open proposal, and a newer one replaces it. Each has a number that never comes back. It keeps the workflows and the project's checks as they were when it was made. **Until the tap no task exists and nothing starts.**

A title is kept on one line, and a character that would stay unseen or change the direction is spelled out, because Orchard's own sentences name the task by it. A wait can be for a task of another project. If that one does not fit, the Lead reads its ID and not its title.

## What the owner taps

```json
{ "requestId": "r1", "proposal": 4, "base": "main", "flags": [],
  "starts": [{ "key": "format", "accountId": "claude", "kind": "claude", "signedIn": "4f1c" }] }
```

`base` and `flags` come from the list that the page read, and `kind` and `signedIn` from the account. `signedIn` is a mark of who is signed in and shows nobody. It is left out if the tool does not say. So a tap from an unchanged page is never outdated. `starts` has each line that starts by itself, with its account. A line that is not in it says “Ask me first”. The owner can take another account or “Ask me first” without a new list, because that is the owner's choice and no part of the work. Phases, texts and waits change only with a new list from the Lead.

The page shows the whole list first, and at each line what the tap does:

> **Write a month as CSV** · Implement, Verify and Review start by themselves with Claude, the first right away.
> **Export button** · Waits until “Write a month as CSV” is merged. You approve its design later.

**A wait can be over already.** Then the read says so with `reached`, also for a design that the same tap approves. The tap does not carry it, because a wait may end at any time. A phase that waits for nothing else starts right after the tap, so the page says that beside the line.

**The tap also approves which checks will test each line with `accept: true`.** A task keeps the [checks from its approval](../../docs/decisions/011-changing-checks.md), so the page names them once for the whole list, with their commands.

In one step the Host then

1. looks whether proposal 4 is the newest, is open and still passes every check above, and whether the workflows, the project's checks, its base branch, the flags of other tasks that a line waits for and the tool of each chosen account are the ones shown,
2. looks at each start as at [any other approval beforehand](../../docs/decisions/003-dispatch.md): the account has a budget or No limit, and a tool that says who is signed in names somebody,
3. creates the tasks with their designs, waits, flags and initiatives, and approves the designs with `accept: true`, with their starts.

The base branch, the flags and the tools are those of today, so the tap carries what the page showed. If one differs, the page is old: it reads the list again, and the owner can tap again without a new list. All lines on one account start for the same person.

Nothing starts inside the tap. What may start by itself does so afterwards by the rules of decision 003. The same tap twice works once. Its waits count as the owner's from then on, so loosening one needs the owner.

**Declining** is a tap with the number too. The Lead sees with `read_plan` what became of its last list. It closes the proposal. What should be different goes to the Lead as a message.

## What is stored about the decision

| Stored | In format 1 |
|---|---|
| Who proposed it | The Lead's run and its account |
| What was shown | The whole list, its number, the workflows and the checks |
| What was chosen | The account of each line, or that it asks first |
| Who decided | `owner` |
| Under which permission | `own_tap` |

The last two are stored and not taken for granted. Today the database allows no other value, and the Host takes them from the session and never from the request. An approval of a design in the list keeps the proposal's number, so a task can say where it comes from.

## When the tap is refused

Nothing is created, and the list stays open unless it is another one now. The page shows the sentence as it comes.

| Reason | Problem | Sentence |
|---|---|---|
| A newer list, or somebody decided already, or the base branch, an awaited flag or the tool of an account is another one now | `outdated` | This has changed since the page showed it. Look at it again. |
| Somebody else is signed in to a chosen account now | `outdated` | Another person is signed in to this account now. Look at it again. |
| No such list in this project | `not_found` | Orchard has no such list. |
| `starts` names a task twice | `invalid` | A task of the list is named twice. |
| `starts` names a task that is not in the list | `invalid` | This list has no such task, so nothing of it can start. |
| An account that Orchard does not have | `not_found` | Orchard has no such account. |
| The account of a line has no budget | `blocked` | Nothing was created. “…” cannot start by itself. Decide first what Claude may spend. Until then nothing starts by itself on it. Or choose “Ask me first” for it. |
| Its budget is used up | `blocked` | Nothing was created. “…” cannot start by itself. Claude has used up what you allowed. Allow it more under Accounts. Until then nothing starts by itself on it. Or choose “Ask me first” for it. |
| Its tool does not say who is signed in | `blocked` | Nothing was created. “…” cannot start by itself. This tool does not say who is signed in at the moment. So nothing can start by itself on it, only with a tap on Start. Or choose “Ask me first” for it. |
| Its tool is signed out, missing or for another reason not ready | `blocked` | Nothing was created. “…” cannot start by itself. This account cannot be used now. Or choose “Ask me first” for it. |
| An account of a plugin | `blocked` | Nothing was created. “…” cannot start by itself on this account of a plugin, because each run there needs a tap of its own. |
| An account for a line that suggests no start | `blocked` | Nothing was created. “…” cannot start by itself, because the list does not have its design approved or names no phase. |
| A workflow changed | `blocked` | Nothing was created. The workflow Build a change has changed since the Lead made this list. Ask it for a new one. |
| The checks changed | `blocked` | Nothing was created. The checks of this project have changed since the Lead made this list. Ask it for a new one. |
| An initiative was completed | `blocked` | Nothing was created. “…” cannot go into “…”, because that initiative is complete. |
| A task that a line waits for was dropped | `blocked` | Nothing was created. “…” waits for “…”, which was dropped. |
| Designing of a line with `accept: true` waits again | `blocked` | Nothing was created. The design of “…” cannot be approved with this list, because designing still waits for “…”. It has to stay a draft. |
| Its waits no longer fit, for example with a circle | `blocked` | Nothing was created. The waits of “…” do not fit. And then the reason, as when the owner sets waits. |

## A case that fails

The list above is on screen as number 4. The budget of “claude” is taken away in another window. The owner taps “Accept 2 tasks”.

- No task is created, not even “Export button”, which starts nothing. The proposal stays open.
- The page says: “Nothing was created. “Write a month as CSV” cannot start by itself. Decide first what Claude may spend. Until then nothing starts by itself on it. Or choose “Ask me first” for it.”
- After “Ask me first” the same list can be accepted. The Lead does not have to run again.

If the Lead sent number 5 meanwhile, a tap on 4 creates nothing and the page shows 5.

## Decided

Agreed on 2026-12-23. Drew can still change them.

| Question | Answer |
|---|---|
| May the owner choose the account and “Ask me first” in the tap? | Yes. Otherwise a missing budget costs a run of the Lead. |
| What if a workflow changed since the list was made? | Refuse, and ask the Lead for a new list. The phases on screen would not be those that run. |
| What if the project's checks changed since then? | The same. Otherwise somebody approves other checks than those on screen. |
| Does an open proposal end when its Lead's run ends? | No. It waits under Needs you until the owner decides or a newer one comes. |
| Can the owner leave out a single line? | Not in format 1, because others may wait for it. The owner declines the list and tells the Lead what should be different. A later format can add it. |
