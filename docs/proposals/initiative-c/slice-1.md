# Slice 1 · Work that survives its worker

Plan for steps 1 to 3 of the [accepted design](README.md). Drew approved building it on 2026-12-21.

**Outcome.** A worker can die at any moment. The next one receives everything unhandled, starts from the last save and never repeats an outside action that already happened. Someone else's comment does not start or reach a worker by itself on a Claude subscription.

**It fails if** a message is lost, two workers hold one phase, a fenced worker saves, an action is sent twice for one phase, or a comment on a Claude subscription is delivered without a tap.

**Not included.** Real workers, GitHub, sign-in, any network, any screen, design approvals and questions. Who owns a comment, and escalating it, needs questions and so comes in slice 2. The existing approval experiment stays as it is until slice 2. Tests stand in for the worker and the outside service.

## Pull requests

Each builds on the one before. Each starts with its case from the [council record](../../reviews/initiative-c.md) failing, then makes it pass. Case names refer to the [model](model.py).

| | Behavior | Cases first | Size |
|---|---|---|---|
| 1. Deliveries | An event is saved once and reaches each phase that asked for it. State and cursor come from one moment. An unknown cursor gets the current state. | a4 (both), b1, b4 | Medium |
| 2. One worker | A phase has one worker. Fencing takes effect at once. A worker leases its messages as one digest. | a2 two schedulers | Medium |
| 3. Saves | Progress and acknowledgements land together, on top of the save they name. A repeat returns its receipt. | a1, a2 crash while saving, b2 | Small |
| 4. Outside actions | The Host names an action from its phase, kind and content. Marking it sent is the point of no return. It needs a live grant. | b3, and a grant revoked on either side of sending | Medium |
| 5. Handoff | Unknown results, outside logins and moving files block replacement. On a Claude subscription only the owner starts the next worker. | a2 blocked handoff, a3, n4 | Medium |
| 6. Comments | One tap sends exactly what was shown. Balanced lets chosen people through, up to 10 batches. A Claude subscription always asks. | b4 review, d3 | Small |
| 7. The whole journey | Steps 1 to 3 in one runnable case, the random orders, and a real process killed right after marking an action sent. | Journey steps 1 to 3 | Medium |

Cases that used Drew's answer as the message (a1, b2 and two of a2) use a check result instead. Their answer versions return in slice 2.

## How it fits

| Place | What changes |
|---|---|
| `crates/core` | Pure functions for matching, digests, replacement and comment rules. Still no dependencies. The comment rule goes through the existing `RoutePolicy`, so there is one place that decides. |
| `crates/store` | New tables for events, heads, subscriptions, deliveries, attempts, saves, actions and grants. Every key includes the space. The database itself enforces one worker per phase and one action per phase, kind and content. |
| `journeys` | `survive-handoff.rs`, added in PR 1 and extended by each one |

Three choices to know about:

- **Actions are compared by full content, not a hash.** `core` has no dependencies and this keeps it that way.
- **No migration tool yet.** The new tables are additive and nobody keeps an Orchard database today. The first release that does needs migrations before it ships.
- **Callers are trusted.** The account and the comment's sender are inputs, as in the approval experiment. The store records them and does not prove them. That is the Host's job later.

## Proof

- Every storage case uses a file and two separate connections. Pure rules get unit tests.
- For each rule, break it once on purpose and record which test noticed. A rule nobody notices gets a test or is removed.
- The random orders run with a fixed set of seeds in the normal suite and print the seed on failure.
- Every PR passes [what its change needs](../../first-tasks/README.md#when-to-run-what).

## Progress

| PR | Rules broken on purpose | What building it taught us |
|---|---|---|
| 1. Deliveries | 22, all noticed | Reading the head from the source is not enough, because a slow reader can save an old one last. A save now names the head version it started from and is refused if another came first. Kinds the Host does not know are held like comments, so a new extension cannot skip the hold. An automated security review then showed that free text in other fields could skip it too, so the decision now uses every field a worker sees. The first race test was flaky under load and was rewritten. |
| 2. One worker | 16, all noticed | A fenced worker keeps its place, so nobody can start a second one before the handoff checks run. A pull request can name its own optional checks. The digest leaves those names out and never merges them with a required check. |
| 3. Saves | 12, all noticed. One was tested in PR 5. | A call cancelled at the wrong moment left the database locked, because of a bug in sqlx 0.8.6. The approval experiment had the same exposure. Such a connection is now closed instead of reused. |
| 4. Outside actions | 19, all noticed | An unknown result needs three ways out, not one. It landed, it can never land, or a person accepts not knowing. Only the second allows sending it again. |
| 5. Handoff | 27, all noticed | "One automatic revive, then ask" is now taken literally. An earlier version let progress reset it, and two reviews found ways around that. Ask me also covers API accounts. The Claude rule lives in `core`, so no setting can turn it off. The Host tells the store which account runs the next worker, because the store does not record accounts yet. |
| 6. Comments | 40 with PR 8, all noticed | Comments first went out as soon as they arrived. Neon showed that they then followed the job to a Claude subscription without a tap. Now nothing is decided until a worker takes its messages, using that worker's account. A new account decides again, except about comments Drew tapped. The count of 10 starts over only for a commit the PR never had before. |
| 7. The whole journey | 14 new, all noticed | Neon showed that the first random orders asked the store what to expect, so they missed lost messages. They now work out every handover themselves. The random orders and killed processes also catch the ordering and crash rules of PRs 3 and 4 by themselves. They use one space and correct input, so the named cases are still needed for the rest. After Neon's review they also include comments and moves between a ChatGPT and a Claude plan. Each run counts how often it reached a crash, a blocked handoff or a repeat send, and fails if that is rare. |
| 8. Everyone and budgets | Counted in PR 6 | Drew asked for both on 2026-12-21. Everyone is stored as its own flag, because an empty name could otherwise let everybody in. A budget is not set, no limit, left or spent. Before this, a missing budget also blocked a tap from Drew, which the design never said. |

## Review and stopping

One independent model reviews PRs 1 to 5 together at one pinned commit, because their failures appear between them. Astra ran out of usage partway. Neon finished the review for PRs 1 to 6 and asked for changes, which are made. See the [review record](../../reviews/slice-1.md). Neon then rechecked the fixes and read PRs 7 and 8.

Stop and ask Drew if a case can only pass by changing an accepted rule, or if a new dependency is needed in `core`. After two failed attempts at the same case, stop and write down what was learned. Every PR leaves the suite passing, so work can stop after any of them.

Nothing in this slice contacts a provider or uses a plan. Reviews by another model are separate and use Drew's accounts as before.
