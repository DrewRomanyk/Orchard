# Proposal · The inbox, recovery and stacks

Design for discussion. How news of something outside reaches a phase stood here too. [Decision 018](decisions/018-artifacts.md) has that now, and it is built.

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

## Recovery exercise

A verifier works on a pull request. Freeze it after it read a batch of news but before it commits a recovery point. Stop renewing its lease and reject writes from its old generation. Reconcile any uncertain provider effects. Resume with a different compatible runner using the approved revision, plan, branch and commit, workspace changes, evidence, unresolved decisions, unacknowledged deliveries and remaining budget. A replacement needs the real working state or must report what is missing. Never assume another harness can resume the original chat. Redelivery is expected. Deduplicate external effects by stable action identity.

## Tools and escalation

| Proposed operation | Meaning |
|---|---|
| [link_artifact, wait_for, propose_action, create_artifact](../contracts/worker-tools/README.md#things-outside) | Link something outside to a task, end the run until news of it comes, leave an action there for the owner, and ask them for a pull request with the work. Built with [decision 018](decisions/018-artifacts.md). |
| attach_evidence | Bind a claim, case, revision, build, environment, observed outcome and artifact to the current attempt. |
| [request_help](../contracts/request-help/README.md) | Explain an unresolved need. The Host routes it based on the caller and authority required. A request never grants approval. |
| [submit_feedback](../contracts/submit-feedback/README.md) | Report a concrete improvement opportunity for later triage without blocking this phase. |
| complete_phase | Propose completion for any phase ID, including a child. The Host validates the lease, required checks, child outcomes and current revision. |

The Lead can answer from a recorded decision, narrow scope, reassign within budget or propose a plan change. If the decision exceeds authority, route it to the human. Escalate a silent Lead to a backup at the deadline. Silence grants nothing. Keep the durable queue in the Host. The MCP bridge only exposes scoped operations.

## GitHub integration

Import native [stack chains](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs) when available. A Git base branch, a logical prerequisite and a merge policy are distinct. For a branching graph, maintain explicit reviewed edges alongside inferred stack relationships. Reject cycles. A child may be reviewed before its parents merge.

Where the repository requires parents landed first, use a [required check from a trusted GitHub App](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) on the current head. Validate parent merge and intended target integration. Re-evaluate affected descendants on parent merge, retarget, head change or edge edit. Treat closed-unmerged and unknown as blocking. Never return neutral or skipped for an unsatisfied prerequisite. Recheck the [merge group](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks) if using a merge queue. Avoid a parent-first check on a native atomic stack that requires every layer green before merging any layer. Pick one merge strategy per dependency.
