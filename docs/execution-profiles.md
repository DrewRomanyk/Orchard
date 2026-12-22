# Proposal · Execution profiles and continuity

The profile records what the owner wants. An attempt records what actually ran. The Host must never infer an immutable model version from a display name.

## Changes and preferences

| Observation | Default |
|---|---|
| A new model ID appears in the account catalog | Add to the chooser. Notify in a digest if relevant. Leave current selections unchanged. |
| A provider publishes a new revision or changes the target of an alias | Record the observed change. Compare capabilities, policy and budget. Offer a trial. If the upstream revision is hidden, mark it unknown. |
| The owner promotes a new model for a role | Resolve the new profile for the next run. Leave in-flight work on its recorded profile where available. |
| A new workflow, skill, plugin or MCP configuration is released | Pin active work to the resolved bundle when possible. Show the diff and verify the runner's loaded capabilities before adopting. |
| Required access is revoked or an incompatible capability disappears | Stop the affected action immediately. Reconcile outstanding effects and ask for a compliant resolution. |

Keep adoption (manual or automatic within an approved set), timing (next run or recovery point) and notifications (immediate, digest or silent) independent. Silent applies to routine changes. A new account, billing basis, data destination or permission needs its own authorization. Keep an audit record even for silent changes.

A reproducible attempt records the approved reference, workflow and local overrides, role profile revision, provider, requested and observed model IDs, available revision, harness, loaded bundle digests, MCP capabilities and billing identity. Keep credentials outside this record. If a runner reloads files automatically, isolate versioned inputs or detect drift and hold affected work. A fresh thread alone cannot prove a pin.

See [model experiments](model-experiments.md) for paired replay and shadow runs before promoting a profile.

## Safe transitions

A [recovery point](glossary.md) requires committed state, known external effects and a restorable workspace. A completed acceptance check alone is insufficient. Keep the old plan for in-flight tasks by default. For a migration compare old and new phase IDs, active waits, evidence conditions, budgets and grants. Map pending events, preserve unaffected proof and reopen changed decisions. If mapping is ambiguous, hold for review.

Before replacing a worker, invalidate its lease, reconcile uncertain external writes and capture recoverable work including uncommitted changes. Restore the replacement from the plan, revisions, evidence, pending deliveries and remaining budget. Do not require the old agent to summarize itself. Treat a safety refusal as a separate escalation, never a reason to retry the same request on another provider.

## Quota reset

Pause dispatch on a confirmed usage limit. Continue observing artifacts. Offer snooze until reset separately from resume at reset, as in [T3](https://t3.codes/docs/thread-sidebar). Default to waking the inbox only. If reset time is unknown, show that and use a bounded availability check when supported. Keep urgent alerts visible.

Schedule a single retry owner. If the runtime already owns a resume timer, the Host must not schedule another dispatch. At wake, recheck quota, grant, budget, task relevance and earlier effects. If the owner chose a permitted handoff instead, fence the old attempt and invalidate the pending timer before starting the replacement. Reject a stale timer even if cancellation raced. No automatic account cycling. See [dispatch policy](decisions/003-dispatch.md).
