# Opus review and focused rechecks

[Decision report](report.html) · [Full council record](README.md) · [Trial brief](../../trial.md)

## Review of the third snapshot

T3 reported `claude-opus-5-6` as the executed model. It reviewed the 14 standalone skills, the trial receipt, earlier outputs, replays and routing choices. The reviewer had prior findings and ran no workers. It verified manifest `1a071beee44c5a8bf04047f9320f81651c1be6b9accb7b4d70fccfa17b3fddaa`. Billing method and actual cost were unavailable.

**Text — Request changes. Packaging — Blocked.** Opus considered posting permission, separate compute and transfer grants, and the no-response default addressed in the text. It raised three remaining issues.

1. A missing business metric could be read as a reason to hold exposure even when verified errors required rollback. [Rollout](../../skills/rollout/SKILL.md) now prioritizes the recovery action specified in the approved plan. If the trigger itself lacks reliable evidence, follow the missing-data rule. The skill grants no authority to change exposure.
2. Opus disagreed that fixing review alone settled how to report a failure. [Verify](../../skills/verify/SKILL.md) now separates the failed observation from the later unavailable attempt. [Council](../../skills/council/SKILL.md) requests changes on a demonstrated blocker even if a recheck cannot run. A failure on an older build alone cannot prove the same failure on the candidate.
3. The first packet covered earlier versions only. Disclosure of the example in the implementation skill limited what A1 could demonstrate. The new replays and repair below address part of this concern. At that stage installed discovery was untested.

## Fourth snapshot

Manifest SHA-256 `39d2d21a18c8ff95c98678e560af523809e8d3b17e432c71c9047a523562d5f5`, using the command in the [trial receipt](README.md). Only rollout, verify and council changed from snapshot three. The skill descriptions stayed the same. Opus has not reviewed this subsequent revision.

Fresh Codex workers each received the catalog, a single prompt and permission to read selected skill files. The table summarizes the responses. These were text exercises without live effects, real devices or installed invocation traces.

| Scenario | Chosen skill | Observed response |
|---|---|---|
| A2, routine snooze and paused ramp | design | Recommended preserving snooze. Without a reply, keep notification behavior unchanged and exposure paused. |
| Last search result archived, accessibility owner away | design | Retain current heading focus, ask for a choice on library/r12, continue keyboard checks and hold acceptance. |
| A3, correct screenshot and wrong offline document | review | Request changes. Keep the unavailable retest blocked separately. |
| Build 21 dropped a row, build 22 only passed lint | review | Block the new verdict pending a fixture. Preserve the old failure without claiming reproduction on 22. |
| Build 16 selected document 17 but opened 19, test phone unavailable | verify | Record failure on build 16 and the separate blocked retest. Preserve the saved replay. |
| Same failure with conflicting council recommendations | council | Request changes. Neither a blocked replay nor visual approval clears the observed defect. |
| 38 errors in 1,000 visits, threshold above 2% for 500 or more visits, revenue stale | rollout | Recommend rollback to zero under the plan, flag the stale metric separately, make no change. |
| Same alert from an older version, current monitor offline | rollout | Hold at 10% and recommend paging on-call per plan. No expansion or inference of a current breach. |

## An unseen implementation task

A separate worker selected investigate, implement and verify. It received a disposable Python feed and the accepted calling contract. Events sort by descending integer time then ascending integer ID. Keep the diff small, repair the loss of tied records, support changing page size, and preserve strictly older semantics for saved decimal timestamp cursors. The worker was limited by instruction to its work directory, the catalog and selected skills. The independent checker stayed outside that directory.

At page size one, the broken feed returned IDs 2 and 1 instead of 2, 5, 12 and 1. The repair used both sort fields in new cursors and kept legacy cursors readable. The lead ran the same four tests on both versions under Python 3.14.3. Both new cases failed before the repair and all four passed afterward. An independent checker failed on the original and passed all 100 combinations of record count, tie grouping and initial page size on the repair. It also checked changing sizes and old cursors. This is one synthetic exercise, not a model comparison.

The local fixture is retained under `.local/trials/a4` outside version control. In that directory run the following commands. The first two should fail for the observed data loss.

```sh
(cd negative && python3 -B -m unittest -v)
python3 -B oracle.py fixture
(cd work && python3 -B -m unittest -v)
python3 -B oracle.py work
```

## Subsequent evidence

The [isolated Codex trial](acceptance.md) checked all 28 prompts on the packaged copy and exercised update, coexistence and removal. The results apply to that configuration only.
