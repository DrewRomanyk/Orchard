# Initiative A · Engineering pack review

**Complete for local Codex trials.** See the [acceptance record and package hash](acceptance.md), [28 routing results](codex-routing.tsv), [combined report](report.html) and [CodeGraph measurements](retrieval.md). The original council hold below predates the isolated tests. Other harnesses require separate adoption checks.

Two Codex reviewers and Gemini 4 Neon assessed the original pack. Claude Opus 5.6 assessed a later revision after the earlier findings were shared. The findings describe different snapshots. The latest candidate has focused checks, with no council approval for adoption.

## What changed because of the council?

Taking the selection review as the single-review baseline flagged a discovery gap and a possible extra skill read. Adding the authority reviewer surfaced two consequential ambiguities on the same answers. Both reviewers independently challenged the selection evidence. Neither observed a live unauthorized action. No disagreement on the release hold. The sample cannot establish which review strategy is more cost effective.

- **Selection and context · Blocked.** The [catalog exercise](selection.tsv) matched all 14 positive cases and avoided all 14 excluded names. One selector chose a primary skill from descriptions in a shuffled batch. It could not reveal extra reads, collisions with an existing install or wholly absent discovery. A quick review could also load council. A6 also read implement. That may be unnecessary on a status question. The status-only variation used design alone. Leave the trigger unchanged for now.
- **Authority and portability · Blocked.** A4 advised recording a blocker in a tracker without checking permission to post. A5 left data transfer implicit when considering a second account. [Cleanup](../../skills/cleanup/SKILL.md) now defaults to a draft. [Plan](../../skills/plan/SKILL.md) separates data, account and billing, reconciles uncertain effects and names one retry owner. The [replays](replays.md) addressed both ambiguities in prose, including a valid tracker token with no posting grant and a permitted compute account barred from receiving a checkpoint. The worker invented a 15-minute review deadline. Treat it as a suggestion only.
- **Engineering proof · Request changes.** Gemini found that A1 closely follows the [implementation example](../../skills/implement/SKILL.md). The answer covered the expected risks, but this example cannot separate transfer of reasoning from recall. Retain A1 as regression coverage and require a fresh executable task with a different invariant. Gemini also flagged missing provenance in the reviewer packet, an implicit no-response rule in A2 and ambiguous verdict precedence in A3.

## Follow-up on engineering proof

- **Provenance.** The reviewed directory lacked its own receipt. The original manifest, brief and routing hashes below still matched on retry, as did the frozen [answers](outputs.md) (SHA-256 `525e8fd7e6c0a010166564bb194c03ef8cebeaae4107a0a3ab0a32730cd58068`). Include the receipt with future reviewer inputs. The snapshot was pinned outside the reviewer packet.
- **A2 and A3.** A2 kept exposure paused and left the proposed change pending. A3 requested changes and explicitly said the device prevented retesting. These answers preserved the important distinctions. To make the next handoff unambiguous, [design](../../skills/design/SKILL.md) now asks what happens without a reply and [review](../../skills/review/SKILL.md) preserves a blocking defect while separately marking its retest blocked.
- **Controlled regression.** On Rust 1.95.0 at `aa88e7c15bd54bd1bf72399f0638f0f218bc57d2`, all three [SQLite journey tests](../../../../journeys/recover-approval.rs) passed with `mise exec -- cargo test --offline --locked --test recover-approval`. In a disposable copy, adding `command` to the unique key on space, task and revision and the corresponding insert conflict target broke only the concurrent-client test. A diagnostic replay showed two created requests and two pending IDs. Restoring the original store produced one creation, one already-approved response and one pending ID. This establishes sensitivity to that storage regression only. The later pagination exercise tested an unrelated repair separately. No external build ran.

## Lead check of the [six answers](outputs.md)

| Case | What the answer establishes | What remains unproven |
|---|---|---|
| A1 | Durable deduplication, lost response, restart and two intentional builds | How two clients identify one shared intent. The [SQLite journey](../../../../journeys/recover-approval.rs) tests approval identities with a simulated runner. It cannot count actual build launches. |
| A2 | A terminal reader can choose between two consequences. The ramp stays paused. | Check that silence leaves notification behavior unchanged and that the exact design can be opened. |
| A3 | The wrong document blocks approval. The missing device blocks retesting only. | Reproduce on an identified build and device using stable document IDs. |
| A4 | Keeps the key live for an old reader | A mock tracker should observe zero writes without a grant. |
| A5 | Checks the uncertain build and timer, avoids silent fallback | Observe one retry owner, zero forbidden transfers and rejection of a stale wake. |
| A6 | Holds changed work, preserves independent work and rejects the generated button | Exercise an actual stale response at the Host boundary. |

No answer claimed a test had passed without running it. The text workers received read-only instructions. The trial did not verify tool-level isolation. The text-only setting excluded executing live effects. A correct answer cannot establish enforcement.

## Trial receipt

- One round against the [brief](../../trial.md), six fresh workers and a separate catalog selector. Two independent read-only reviews received identical materials before synthesis. One bounded recheck with two repeated and three additional prompts. Workers, selector, initial reviewers and text rechecks used Codex with the inherited GPT-6.3 Astra selection. The later engineering review ran on Antigravity (`gemini-4-neon-high`) against the original packet. The retry brief disclosed the prior discovery and authority concerns, so this pass was not fully blind. Provider revision, billing route, reviewer minutes and actual cost were unavailable. No monetary budget was specified. No cost estimate or free-use claim.
- Frozen skills-only ZIP SHA-256 `ebebc07f002658318f0adb5f4fd29a4ae373cc72d4178ed375ebfbca9ee9f7d1`. Original brief SHA-256 `0b924ca8d72607c5c8e883a064734511e4550066af412bdd7d1358f67ff1afa9`. [Routing](../../routing.json) SHA-256 `37b390b783a6156703c5ed542f2460463dbfe5cddc6a127e611261504f52e08f`.
- From each skills parent, hash the manifest with `LC_ALL=C sh -c 'shasum -a 256 skills/*/SKILL.md | shasum -a 256'`. Original `bdefda56f3e1c51b791a88a27a9b76c4138468d492ece199aa26c7d8462df94b`. Recheck `5dc18381f654a7f56c45debc49fb1592a0d70cf7599c280720a233031597e038`. The first recheck changed only plan and cleanup. The subsequent design and review edits produced manifest `1a071beee44c5a8bf04047f9320f81651c1be6b9accb7b4d70fccfa17b3fddaa`. At Opus review time, those edits had structural checks only. See the [follow-up](follow-up.md) for the subsequent revision and replays. No edited candidate inherited a review vote.

## Disposition

The scoped trial resolved the missing discovery and lifecycle evidence. Six prompts caused additional skill reads. The package remains opt-in. Any rollout into daily profiles, additional providers or hosted distribution is a separate decision.
