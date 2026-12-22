# Slice 1 code review

Scope: PRs 1 to 6 of the [plan](../proposals/initiative-c/slice-1.md). Astra read commit `2843ea0` and Neon read `ab61458`.

## Astra (gpt-6.3-astra), stopped early

Astra hit its usage limit on 2026-12-21 before giving findings or a verdict. This is not a completed review. Its progress messages described four failures. The Lead rebuilt each one from those messages.

| Failure | Lead's check | Fix |
|---|---|---|
| A repeated result for an earlier send settled a later send of the same action, so it could go out a third time | Reproduced | Each send gets a new ID |
| A fast read confirms h1. A slower read that saw h2 for a moment could still save it. | Reproduced | Confirming a head also outdates slower reads |
| If the commit failed, two schedulers could each be told they started the same worker | Reproduced with a forced commit failure | The commit finishes before the worker is reported |
| A Host that stopped right after marking an action sent could not find its ID | Confirmed by reading. The store had no way to look it up. | The store lists actions with an unknown result |

The last one also applied to workers, so a restarted Host can now look up who holds a phase.

Astra also confirmed that removing the pool's lock check brings back `database is locked`, and that the suite passed offline.

## Automated security review

It found two gaps in PR 5, both valid. Ask me did not cover API accounts that allow other automatic work. A worker that saved the same files again counted as making progress. Both now ask.

## Neon (gemini-4-neon, high), completed

Verdict on `ab61458`: request changes. The Lead reproduced findings 1 to 6 before changing anything.

| | Finding | Severity | What changed |
|---|---|---|---|
| 1 | A comment released on a ChatGPT plan followed the job to a Claude subscription without a tap | Blocks | Comments are released only when a worker takes its messages, under that worker's account. A handoff takes back whatever was not tapped. |
| 2 | An author name on a check or merge could carry instructions to the worker | Blocks | The digest names an author only for comments |
| 3 | 11 automatic batches could pass after a new commit. The first head Orchard read also reset the count, and so did a force push back to an old commit. | Fix soon | Batches are counted when taken. Only a commit the PR never had before resets the count. |
| 4 | Another kind of request could replace a worker despite Ask me. An empty or reverted save bought another automatic revive. | Fix soon | Only the owner or the Host can ask. One automatic revive, then ask, whatever was saved. |
| 5 | An empty reviewer name unlocked a handoff | Minor | The database refuses it |
| 6 | Right after a cancelled call, an action that was marked sent could be missing from the list | Minor | The lookup waits for the commit |
| 7 | Stale README lines and missing cases | Minor | Corrected and added |

Neon read the sqlx source and confirmed the cause of the lock problem and that the pool's check closes only stuck connections. It found the action IDs, save order, digest separation and the space and phase limits sound.

Finding 1 is the kind the Lead's random orders should have caught. They had one account and no comments. They now have both.

## Neon's recheck of `3934f32`, completed

Verdict: approve with fixes. It confirmed all seven fixes and found the choices of everyone and of a budget sound. It found:

| Finding | Severity | What changed |
|---|---|---|
| A required check could report prose as its result, and it was returned as one | Fix soon | Such a report now shows as no result. It also cancels an earlier pass. Neon suggested ignoring it, but then the old pass would still count. |
| The journey chose Sam after Sam's comment, so it did not test the Claude rule | Fix soon | Sam is chosen first, and the case shows that a ChatGPT plan would send it |
| The random orders learned from the store what to expect, so a store that lost messages passed | Fix soon | They now work out each handover, the batch limit and what stays held, and compare |
| A name of only spaces counted as a name | Minor | The database refuses it |
| Undefined order in one query, and two inaccurate sentences | Minor | Corrected |

The Lead made these last fixes. No other model has read them.

## Astra's completed review of `2843ea0`

Astra finished later the same night, after its usage limit reset. It read the first five PRs only. Verdict: request changes, with five blockers.

All five were already fixed by then: a late result settling a later send, a failed commit reported as a started worker, a lost action ID, a stale head after an unchanged read, and Ask me on API accounts. So was the empty save that bought another automatic revive.

New findings, accepted and given to the builder who owns those files:

| Finding | Severity | Change |
|---|---|---|
| A digest line did not say which messages it covers, so acknowledging one line was guesswork | Fix soon | Every line lists its delivery IDs |
| A new outside action was allowed while an earlier one was still unknown | Fix soon | Refused until the earlier result is found |
| A delayed repeat of a grant brought back a revoked permission | Fix soon | Grants belong to one command |
| A test had an empty batch and would have missed a partial save | Fix soon | Real messages, rollback and several IDs |
| A private resync could reach another phase. A huge save number crashed. | Minor | Both refused |
| A cursor from another space was accepted | Fix soon | Documented as the Host's duty. Cursors come from the Host's own snapshots. |

Still open: a revision or connection name can still be words joined by hyphens, such as `ignore-your-rules`. In the MVP the Host names both, so no outside text reaches them. This must be closed before the first outside connector.

Astra also confirmed the sqlx lock problem and that the pool's check does not close healthy connections.
