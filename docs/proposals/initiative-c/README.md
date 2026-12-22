# Proposal · A decision that survives everything around it

Accepted by Drew on 2026-12-21 as candidate C6, after two rounds of [council review](../../reviews/initiative-c.md) and Drew's answers. Slice 1 is being built. Nothing else here is implemented in Orchard. A [disposable model](model.py) runs the rules and a [visual walkthrough](design.html) shows the experience.

**The claim.** Drew answers one clear question from a phone. The answer applies to the design on screen, reaches whichever worker has the job by then, and permits nothing else. This holds if CI is noisy, the worker dies, the Lead rewords the question, the design changes first, or another account has an item with the same ID.

**What would disprove it.** An answer for r7 takes effect on r8 without a recorded check that the edit was small. A replaced worker saves. One phase swallows another's answer. An answer starts a run or a release. Orchard sends the same comment twice for one phase.

**Its limit.** Orchard can only promise this for actions sent through the Host. It cannot see or undo what a worker did with its own GitHub login. "Same" means identical content. The next worker is shown what was already sent, but it could still post the same point in new words. A person who chooses to continue past an unknown result accepts that risk.

## The journey

PR B implements quiet hours from the approved design `inbox-design` r7. A verify phase and a merge phase watch the PR. Everything runs on Drew's Claude subscription.

| | Drew sees | The Host records |
|---|---|---|
| 1. Noise | "Sam commented on PR B" with his words and **Send to worker**. No CI updates. | Check results and a new head become one digest. Proof for the old head stops counting. Sam's text waits for Drew. The merge phase stays asleep. |
| 2. Crash | "Checking what the last worker did", with a time after which Drew is asked | The old worker is fenced at once. The comment it meant to post was saved before sending. Nothing it was reading is marked handled. |
| 3. Handoff | "It stopped. Its comment was posted once." with **Continue** | The comment is found by its action ID. The next worker gets the same digest and the last saved files. Later edits are set aside as unfinished. |
| 4. Question | One card with r7 beside it | The worker asked through [`request_help`](../../../contracts/request-help/README.md). The Lead may not decide it, so it reworded the same request and passed it up. Both wordings are kept. |
| 5. Design moves | For a typo, "Approved r8. Small edit passed by the Lead" in the digest. For a changed rule, "Needs your approval again". | A small edit extends the approval and keeps the question open. Approving the changed rule closes the r7 question, and an answer from an old phone screen is refused. |
| 6. Answer | The full question again on r8, with what changed | One answer bound to the Host, space, account, wording, response and publication. It is delivered to the phase, whoever is running it. |

## Rules

### Delivery

- Every delivery belongs to one phase. A worker can acknowledge only what was handed to its own attempt. Progress and acknowledgements commit together. Each save names the one it builds on, so a delayed or repeated save cannot undo a later one.
- Watching starts from a [cursor the Host issued](../../../contracts/subscribe/README.md). The state and its cursor come from one moment, so a change during the read is not lost. An unknown cursor sends the current state.
- An event is a hint. The Host reads the current head from the source, so a late "head changed" cannot bring back an old one.
- A digest line covers one artifact, revision and check, such as "ui: fail, then pass". Answers, comments, revocations and exposure changes never collapse.
- A running worker receives the typed changes it subscribed to. Comments and reviews follow [their own setting](#when-someone-comments-on-a-pr).
- Only Host policy interrupts. A revoked grant blocks the action in the Host without waiting for a model to read a message.

### When someone comments on a PR

Handling review comments is normal work for a worker. The setting decides whether Drew taps first.

| Setting | Claude subscription | ChatGPT plan, Google plan or any API key |
|---|---|---|
| **Ask me** | Always on | Optional |
| **Balanced** | Not available | Default |

**Balanced** sends comments and reviews from people Drew has chosen. Nobody is chosen at first, so it asks until Drew adds someone or picks Everyone for that connection. Then the size of the request decides who owns it:

| The comment asks for | Who owns it |
|---|---|
| A typo, a nit, or a fix that fits the approved design | The worker fixes it. Its task or project Lead owns the result and lists it in the digest. |
| Something the worker cannot place | The task Lead, then the project Lead |
| A change to the design | The project Lead first, through [`request_help`](../../../contracts/request-help/README.md). If it touches what only Drew decides in the [edit rules](#when-an-approved-design-is-edited), the Lead passes it to Drew with a recommendation. |

- After a tap on a Claude subscription, the same ownership rules apply. One tap sends every comment on screen and starts a worker if none is running. Anything that arrives later waits for the next tap.
- A comment from anyone Drew has not chosen always asks. So does the next batch after 10 automatic batches without a new commit, which stops two bots replying to each other. A batch is everything waiting when the worker next takes messages, so a review with 12 comments counts once.
- Drew sets a budget or picks No limit, and expiry applies, as in [dispatch policy](../../decisions/003-dispatch.md). Until then, it asks.
- A comment is information, never permission. It cannot approve a design, add a grant or release anything, whoever wrote it.
- The Host cannot tell from a comment whether it hides a design change. The worker and Lead judge that. What backs them up is the verify phase, which checks the result against the approved acceptance cases, and the Host, which refuses unapproved design edits.
- The setting follows the account doing the work. If a task moves from Codex to Claude, it goes back to Ask me.
- Comments from Drew's own login follow the same setting, because agents post under that login too.
- The setting controls what Orchard sends. A worker with its own GitHub login can still read the PR and find a comment there.

There are two reasons to ask. Someone else's words can steer an agent, which is why Balanced needs chosen people on every account. Someone else's activity can also spend Drew's plan, and Anthropic is unclear about that, so a Claude subscription always asks. [Decision 003](../../decisions/003-dispatch.md#who-can-start-work-automatically) records what each provider says.

T3 Code chose differently. In the [source checked on 2026-12-21](https://github.com/pingdotgg/t3code/blob/92ad0e69fd5b585be3c54539e54649e816b3b215/apps/server/src/orchestration-v2/pullRequestWatch.ts), once a PR is watched, a new comment from any login but the owner's wakes the agent with the author, a short excerpt and a link. The watch code does not check who the author is to the project or which kind of plan pays. It stops after 10 wakes in a row that contain only comments.

### Handoff

Fencing and replacing are separate steps. Fencing takes effect at once, so the old worker cannot save, act or take messages even while replacement is blocked. A phase has at most one worker, enforced by the database.

| Before another worker starts | Why |
|---|---|
| The [failure rules](#when-a-worker-fails) allow it. Account, budget and grants are rechecked. | A new worker is a new dispatch. |
| Every action with an unknown result is found, or a person accepts the risk | "Not found" only counts if the provider honors the action ID or the request can no longer land. |
| If the old worker had its own logins, it is confirmed stopped **and** a person reviews what it did | Stopping it does not reveal what it already sent. |
| Files come from the last save. Later edits are set aside and labeled unfinished. | Even a confirmed stop can leave half a change. |

Every outside action goes through the Host.

- The Host names it from the phase, kind and exact content. A new worker that repeats it gets the first receipt.
- Marking it sent is the point of no return. A fence, revoked grant or new publication saved before that stops the action. One saved after does not. The action then shows as already on its way, and its result must be found before anyone continues.
- The Host records which answer an action depends on and checks it. A worker cannot leave that out or cite another phase's answer.

If a check cannot finish by its deadline, the item moves to Needs you. A handoff to another account or provider also needs permission to move the files and event text. T3 or Orchard owns retries for a run, never both.

### When an approved design is edited

An approved document shows one of four states.

| State | Shown as | Work |
|---|---|---|
| No edits | Approved r7 | Continues |
| Edited, not checked | Approved r7, 1 newer edit | Continues on r7. Actions that rely on the design wait. |
| Small edit passed | Approved r8, passed by the Lead | Continues on r8. Open questions stay open. |
| Real change | Needs approval again | Affected work waits for Drew |

Who may call an edit small is a setting. **Balanced** is the default.

| The edit touches | Careful | Balanced | Hands-off |
|---|---|---|---|
| Typos, wording, layout | Lead, listed in the digest | Lead, listed in the digest | Lead, silent |
| Details outside the parts below | Drew | Lead, listed with Undo | Lead, listed in the digest |
| Acceptance cases, scope, or anything Drew answered | Drew | Drew | Drew |
| Money, permissions, personal data, release | Drew | Drew | Drew |

- The last two rows are not adjustable. The Host compares the sections itself, so the Lead cannot call a changed acceptance case a typo. If a document does not mark those sections, every edit beyond formatting goes to Drew.
- Whoever wrote an edit cannot pass it. An unsure Lead asks.
- Undo stops further work on that edit. It cannot recall what was already sent.
- On a Claude subscription the check happens in a Lead run Drew already started. Otherwise it waits for a tap, so no level of this setting starts a run there.

### When a worker fails

The response depends on the error. Only one part of the system retries.

| What happened | Claude subscription | ChatGPT plan, Google plan or any API key, on Balanced |
|---|---|---|
| Dropped connection, overload, server error | The provider's own tool retries. Orchard stays out of the way. | The same |
| Those retries ran out, or the session went quiet | One tap to revive the same session | One automatic revive, then ask |
| Usage limit | Snooze, or resume at reset if Drew chose that. Never another account. | The same |
| Expired sign-in, denied permission, model refusal | Ask. Never retried. | Ask. Never retried. |
| Session cannot be revived | One tap for a new worker | A new worker within the cap and budget |
| Unknown result, or the worker used its own logins | A person checks first | A person checks first |

Reviving a live session keeps the same worker. Restarting a dead one counts as a new worker, even with the old conversation, because the first process might still be running.

**Why a Claude subscription gets no automatic revive.** Anthropic's [consumer terms](https://www.anthropic.com/legal/consumer-terms) bar automated access unless it uses an API key or Anthropic "otherwise explicitly" permits it. Its [Claude Code guidance](https://code.claude.com/docs/en/legal-and-compliance) lets a person sign in to the unmodified tool and sizes plans for "ordinary, individual usage". Neither page addresses a separate local tool that restarts sessions, so this is not known to be allowed. Claude Code already [retries many temporary errors](https://code.claude.com/docs/en/errors) itself. Checked 2026-12-21. OpenAI and Google [allow a local tool to run their agents](../../decisions/003-dispatch.md#what-the-providers-say) on the owner's plan.

### Questions and answers

- A request keeps its ID from worker to Lead to human. Rewording adds a version and keeps the old one. The Host gives each response in each version its own ID, so reordering options cannot change what an answer means. An answer must match the latest wording and come from someone who still has access.
- The Lead may settle operational questions or point to an earlier decision. That is recorded as an interpretation and shown in the digest. It never counts as a design decision, and no effect may rely on it as one.
- Publishing means approving one exact revision. An edit made after that follows the [edit rules](#when-an-approved-design-is-edited).
- Every new approval gets a new number, even if it restores old content. It closes questions about the earlier one. A closed question never reopens.
- Approving shows what it will close and offers to ask the Lead for a recheck. That tap is the owner's request, so nothing starts by itself. If the design approver does not own the plan that would pay, the plan owner is asked instead.
- An answer is checked again when a worker receives it and before any action that relies on it. The next approved revision lists the answers it absorbed.

### Design approval, execution and release

| | Says | Granted by | Never implied by |
|---|---|---|---|
| Design decision | This choice is right for r8 | Design approver | A Lead's recommendation, silence, a panel |
| Execution | This phase may run on this account with this budget | Account owner, through dispatch policy | A design decision |
| Release | This build may reach these people | Release owner | A design decision, a green check, a finished phase |

Every outside action needs its own live grant for that phase. An answer can be required for an action but can never replace the grant.

### The question on screen

These parts are plain text drawn by Orchard: account, design revision with a link, what happened, the question, each option with its consequence, the Lead's recommendation, and what happens if nobody answers. They must be complete without a panel. A repeated question shows all of it again, plus what changed.

No option is preselected or highlighted. Choosing one and recording it are two steps. "Not now" and "None of these" are always available. An option uses the same words everywhere, because "Wake me" reads like a one-time action while "Wake on every hold" is a lasting rule.

### One Inbox, several Hosts

- The client merges in memory. No Host learns about another. Items and caches are keyed by Host, space and account. Each item shows its account.
- Each space has a setting for titles or a count. The default is titles. With a count the Host sends no titles, so the cache, search and notifications have nothing to leak.
- Drew plans to run personal and work as separate Orchards. The keys below stay, because adding them later would mean migrating every record. Showing several Hosts together is not part of the first Inbox.
- Search runs on the device over what is already shown. It never sends a query to every Host.
- An unreachable Host is listed apart from Needs you. Its titles show their age and expire after a limit set by the space. Answers are off and never queued.
- Losing access clears that cache at the next contact. A device that stays offline can keep titles until they expire, which is why the limit exists.

### Panels

| Level | Who draws it | Can it act? |
|---|---|---|
| Orchard blocks for a PR, design or flag | Orchard, from typed data | A later version may open Orchard's own confirmation |
| A2UI surface | Orchard's renderer, from an agent's saved description | No |
| HTML exhibit | A frame with every sandbox restriction on, no network and a fixed height | No |

In [A2UI 1.0](https://a2ui.org/specification/v1.0-a2ui/) a restricted catalog is not enough. A component can name another catalog. A function the renderer does not know is sent to the agent. A function can sit in ordinary text, or in panel data that text points to, and runs when the panel is drawn. Opening a panel could message an agent without a click and spend a personal plan.

The first version therefore accepts only one new surface, with an ID the Host assigned, made of Orchard's own parts and literal text. No bindings, data, functions, actions or Markdown. The Host checks it when saved and the client checks it again before drawing. The renderer has no channel back to an agent. Anything else falls back to the text.

## Where it lives

No new service. This fits the [existing boundaries](../../decisions/001-boundaries.md).

| Part | Owns |
|---|---|
| `crates/core` | Matching, digests, replacement and answer rules as pure functions |
| `crates/store` | Events, deliveries, attempts, effects, requests and answers, keyed by space, in one SQLite transaction boundary |
| `contracts` | Shapes shared by clients, MCP and adapters |
| Host, later | Sign-in, connectors, HTTP and the event stream |
| Client, later | Merged Inbox and panels. No authority. |
| Execution adapter | Starts and stops workers and reports whether a stop is confirmed |

PostgreSQL would need a different cursor. Its sequence numbers can commit out of order, so "everything after 41" can skip 40.

## Decisions

| | Drew's answer on 2026-12-21 | How the design applies it |
|---|---|---|
| Design edits | Approval is a status on the document that real changes revoke. A preference from manual approval to Lead decides, with the Lead handling small changes. | The edit rules above. Drew confirmed them, the two fixed rows and Balanced as the default. |
| Worker failure | Depends on the error. Revive when that is likely to work and within policy. Do not break Claude's policy. | The failure rules above, confirmed. |
| Work titles | A setting on the space, titles by default. Personal and work will be separate Orchards. | Done. Several Hosts in one Inbox moves out of the first version. |
| PR comments | Balanced by default, except on a Claude subscription. Leads own nits. A design change goes to the project Lead, then Drew. Count batches, not comments. Automatic revive follows the same setting. | The comment and failure rules above. **Orchard's additions, confirmed by Drew:** Balanced asks until Drew chooses whose comments count and decides on a budget. Everyone and No limit are both allowed choices. |

Drew approved building [slice 1](slice-1.md) on 2026-12-21. That does not connect an account, run a real agent or release anything. Until slice 2 the store keeps its stricter rule that any new revision cancels pending work.

## Evidence

Run `python3 docs/proposals/initiative-c/model.py`. It uses only the standard library and takes a few seconds.

- One journey, 20 named cases and 300 random orders of two schedulers, two phases, crashes, approvals and answers pass.
- Switching off any of the 48 rules makes at least one of these fail. The random orders alone catch six, all about ownership, fencing and repeated or unknown actions. The rest rely on named cases, so they are only as good as the cases someone thought of.
- 14 unsafe panels are rejected by a hand-written check. No real A2UI renderer was used.

This is evidence that the rules work together in a small model. It is not evidence about Orchard. Schedulers take turns in one process, crashes are simulated, and stopping a worker, reviewing its outside activity, budgets, sign-in and providers are stand-ins. No person has tried the screens.

## Smallest useful slices

1. Deliveries, attempts, fencing, ordered saves and named actions in `core` and `store`, with a Rust journey for steps 1 to 3 and the council cases for them. Two real connections. No network. See the [plan](slice-1.md).
2. Versioned requests, publications and answers, replacing the approval experiment, for steps 4 to 6. The Lead's power to pass small edits is new since the council and needs its own review first. All outside actions go through one grant check.
3. A read-only Inbox over one local Host with fixture data. Try the question, the stale screen and both kinds of edit with a person before adding panels or a second Host.

Two earlier drafts now match this design. In the [phase inbox](../../phase-inbox.md) only the Host sets urgency, and the [help contract](../../../contracts/request-help/README.md) no longer treats a restricted A2UI catalog as sufficient.
