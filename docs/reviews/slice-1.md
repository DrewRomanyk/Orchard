# Slice 1 code review

Scope: PRs 1 to 5 of the [plan](../proposals/initiative-c/slice-1.md), pinned at commit `2843ea0`.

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
