# Proposal · Handoff

What is left of the design that the owner accepted on 2026-12-21. The rest is built or stands in the [decisions](../../decisions/005-join.md). How news is delivered is in [decision 018](../../decisions/018-artifacts.md).

## Handoff

Fencing and replacing are separate steps. Fencing takes effect at once, so the old worker cannot save, act or take messages even while replacement is blocked. A phase has at most one worker, enforced by the database.

| Before another worker starts | Why |
|---|---|
| The [failure rules](../../decisions/003-dispatch.md#who-can-start-work-automatically) allow it. Account, budget and grants are rechecked. | A new worker is a new dispatch. |
| Every action with an unknown result is found, or a person accepts the risk | "Not found" only counts if the provider honors the action ID or the request can no longer land. |
| If the old worker had its own logins, it is confirmed stopped **and** a person reviews what it did | Stopping it does not reveal what it already sent. |
| Files come from the last save. Later edits are set aside and labeled unfinished. | Even a confirmed stop can leave half a change. |

Every outside action goes through the Host.

- The Host names it from the phase, kind and exact content. A new worker that repeats it gets the first receipt.
- Marking it sent is the point of no return. A fence, revoked grant or new publication saved before that stops the action. One saved after does not. The action then shows as already on its way, and its result must be found before anyone continues.
- The Host records which answer an action depends on and checks it. A worker cannot leave that out or cite another phase's answer.

If a check cannot finish by its deadline, the item moves to Needs you. A handoff to another account or provider also needs permission to move the files and event text. T3 or Orchard owns retries for a run, never both.
