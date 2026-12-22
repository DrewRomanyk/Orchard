# Proposal · Durable delivery to phases

Design for discussion. The current repository tests PR ancestry, dispatch policy and SQLite approval recovery separately. There is no live subscription service yet.

## Ownership and attention

One Orchard client can aggregate multiple authorized Hosts. Key every reference by host, space and resource ID. Keep sessions, event cursors and caches separate per Host and account. Show offline state and stale data. Send actions to the owning Host after checking current permissions. Do not replicate event bodies between accounts just to populate a combined list.

Give a long-lived product or team-owned domain its own Project and Lead. A monorepo may contain several Projects with overlapping paths. Use an optional Initiative for an epic with an exit criterion and an optional target date. Tasks deliver individual outcomes. Each phase has an ID, owner and completion criteria. A subphase is a phase with a parent ID. A [checkpoint](glossary.md) records an observation. Each execution attempt is a run. Split a Project when ownership, permissions or long-term priorities diverge.

The default Inbox is a view over decisions, work and personal preferences. Keep execution state independent from what a person sees.

| Section | Rule |
|---|---|
| Needs you | The Lead needs your decision, a proposed message awaits your send, or an urgent alert needs acknowledgement. |
| Unsettled | A meaningful outcome or failure has no disposition yet. Show one summary per task. |
| Working | An active lease is making progress. Suppress routine updates. |
| Waiting | Show what will wake the phase, who owns it and the fallback deadline. |
| Snoozed | A personal reminder is deferred. Ingestion and critical alerts continue. |
| Settled | The user has dealt with the item. A new decision or regression can reopen it. |

A task can keep working while one phase needs you. Promote that decision to the top and leave independent work running. Snoozing does not pause execution. Freezing pauses new execution and fences an old worker. Neither loses evidence.

## One observation, many recipients

1. A connector identifies an [artifact](decisions/002-artifacts.md) by connection and stable source ID. Its type defines supported event kinds, revision semantics and available inspector views. Share upstream observation within the same authorized scope. Keep separate subscriptions for each interested phase.
2. Save the source delivery ID, immutable event, source revision and local sequence before acknowledging a webhook. Deduplicate by connection and delivery ID. Polling advances its source cursor only with durable ingestion. Reconcile missed notifications against authoritative state. A timestamp alone can skip events that arrive late or share the same time.
3. Match authorized subscriptions by artifact, event kind and condition, such as a required check changing on the current head. Use deterministic filters. Persist a unique delivery per subscription and event. Commit routing progress with the resulting deliveries. Register waits with a cursor and reconcile already-arrived events so a check finishing just before registration still wakes the right phase.
4. Default to a digest at the next safe boundary. Coalesce superseded status updates by artifact and revision, keeping transitions needed to explain a failure or recovery. Bound batch age and size. Never collapse decisions, revocations, independent comments or exposure changes into a single latest value.
5. Urgent events can wake a waiting owner or request a safe interruption if supported. Only trusted policy assigns priority. A revoked grant or breached release guardrail should block the affected Host action immediately even if the model is busy or unavailable. Priority changes delivery timing only. It cannot bypass [dispatch policy](decisions/003-dispatch.md).
6. Lease a batch to a phase attempt. Persist the recovery point, resulting commands and acknowledgement together. Acknowledge only records actually handled. For out-of-order urgent delivery use per-delivery acknowledgements and advance the contiguous cursor only over settled entries. Retry expired deliveries and quarantine repeated failures with a visible recovery action.

Keep three independent facts. The connector knows what it last fetched and when. The phase knows which deliveries it processed. The recipient knows which summary or decision was already surfaced. Acknowledging one must never suppress another. Preserve a stable summary ID per recipient and material change.

## Recovery exercise

See [execution profiles](execution-profiles.md) for safe changes to an active run, including quota resets.

A verifier watches PR B. A second phase watches the same PR for merge. While verification runs, three CI updates arrive and a new head replaces the old one. Send the verifier one digest identifying the invalidated proof and new head. Do not wake the merge waiter for CI noise. Block stale actions immediately.

Freeze the verifier after it reads the batch but before it commits a recovery point. Stop renewing its lease and reject writes from its old generation. Reconcile any uncertain provider effects. Resume with a different compatible runner using the approved revision, plan, branch and commit, workspace changes, evidence, unresolved decisions, unacknowledged deliveries and remaining budget. A replacement needs the real working state or must report what is missing. Never assume another harness can resume the original chat. Redelivery is expected. Deduplicate external effects by stable action identity.

## Tools and escalation

| Proposed operation | Meaning |
|---|---|
| link_artifact | Attach a reference and optional revision to a task or phase. |
| subscribe | Request future matching changes with filter, batching and expiry. The Host sets urgency, never the agent. |
| attach_evidence | Bind a claim, case, revision, build, environment, observed outcome and artifact to the current attempt. |
| [request_help](../contracts/request-help/README.md) | Explain an unresolved need. The Host routes it based on the caller and authority required. A request never grants approval. |
| [submit_feedback](../contracts/submit-feedback/README.md) | Report a concrete improvement opportunity for later triage without blocking this phase. |
| complete_phase | Propose completion for any phase ID, including a child. The Host validates the lease, required checks, child outcomes and current revision. |

The Lead can answer from a recorded decision, narrow scope, reassign within budget or propose a plan change. If the decision exceeds authority, route it to the human. Escalate a silent Lead to a backup at the deadline. Silence grants nothing. Keep the durable queue in the Host. The MCP bridge only exposes scoped operations.

## GitHub integration

Import native [stack chains](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs) when available. A Git base branch, a logical prerequisite and a merge policy are distinct. For a branching graph, maintain explicit reviewed edges alongside inferred stack relationships. Reject cycles. A child may be reviewed before its parents merge.

Where the repository requires parents landed first, use a [required check from a trusted GitHub App](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) on the current head. Validate parent merge and intended target integration. Re-evaluate affected descendants on parent merge, retarget, head change or edge edit. Treat closed-unmerged and unknown as blocking. Never return neutral or skipped for an unsatisfied prerequisite. Recheck the [merge group](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks) if using a merge queue. Avoid a parent-first check on a native atomic stack that requires every layer green before merging any layer. Pick one merge strategy per dependency.
