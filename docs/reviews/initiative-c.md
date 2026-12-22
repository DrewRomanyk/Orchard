# Initiative C · Architecture and experience council

**Changes requested, then made.** Both reviewers requested changes on C1. Astra rechecked C2 and requested changes again. The Lead reproduced every executable finding and wrote C3. **C3 passed its own checks and has not been independently reviewed.** Drew's answers then produced C4, which adds two rules the council has not seen. The Lead agent may pass small design edits, and failures are handled by type. C5 adds a setting for PR comments, also unseen by the council. C6 lets it run by default on accounts other than a Claude subscription. Drew accepted the design on 2026-12-21 with that gap known. The [slice 1 plan](../proposals/initiative-c/slice-1.md) includes a review of the code, and the small-edit rule gets its own before slice 2. The question was whether the [proposal](../proposals/initiative-c/README.md) is sound enough to plan a first slice. This is a design review. Nothing described here is implemented.

## Independent reviews

Each reviewer received the same frozen files, a different scope and no sight of the other. T3 reported the model that ran.

| Reviewer | Scope | C1 verdict | Strongest finding |
|---|---|---|---|
| Codex Astra, `gpt-6.3-astra`, high effort | Authority, event replay and handoff | Request changes | One phase could acknowledge another phase's message and lose Drew's answer for good. |
| Antigravity Gemini Neon, `gemini-4-neon-high` | Experience, account isolation, panels and fit | Request changes | A function hidden in a panel's data passed the safety check and would run when the panel opened. |

Claude Opus 5.6 led and wrote both candidates, so it did not take a review seat.

## Findings and what changed

| Finding | Source | C2 |
|---|---|---|
| Acknowledgement checked the attempt number but not the phase | Astra, reproduced | A delivery belongs to one phase and attempt |
| Two schedulers could each start a worker. A blocked handoff left the old worker active. | Astra, reproduced | One worker per phase in the database. Fencing takes effect before replacement is considered. |
| A confirmed stop does not reveal what a worker did with its own login | Astra, reasoned | A person reviews outside activity. The main claim now states this limit. |
| Files could be copied during an edit | Astra, reasoned | Only a frozen copy moves on |
| The first event after a read could be lost. A late event could restore an old head. Two PRs shared a digest line. | Astra, reproduced | Host cursor, head read from the source, separate digest lines |
| Refusing a release and sending an effect were unconnected paths | Astra, reproduced | One Host check for every outside action |
| Rewording could change what a recorded answer meant. Restoring r7 revived a closed question. An answer could land on another Host. | Astra, reproduced | Kept wordings, Host response IDs, publication numbers, full address |
| "21 rules proven" claimed too much | Astra, reproduced | Added the counterexamples and random orders, and narrowed the claim |
| Panel check missed data bindings, other cards' surfaces, loops and malformed input | Neon, reproduced and confirmed in the A2UI text | Literal text on one Host-assigned surface, or no panel |
| The repeated question dropped its context. A lasting rule was labeled "Wake me". "Recommended" existed only in CSS. | Neon, confirmed | Full plain text every time, exact labels, no highlighted option, two steps to record |
| Space missing from keys. Another account could list Drew's questions. Lost access and offline were treated alike. | Neon, reproduced | Keys by space, caller checks, purge on lost access, expiry while offline |
| Restarting workers and asking the Lead to recheck would start personal-plan work without Drew | Neon, reasoned from [003](../decisions/003-dispatch.md) | Both need Drew's tap. Decision 2 was rewritten. |
| Subscription types were closed to extensions | Neon, confirmed | Open type names, with built-in kinds still checked |
| The three decisions hid the cost of the recommended option | Neon, confirmed | Costs shown for every option |

While reconciling, the Lead found one more conflict with 003. C1 sent teammates' PR comments straight to a worker on Drew's personal plan. C2 holds them until Drew sends them. C2 to C4 held them only on a personal plan, so an API route sent them without anyone opting in, which 003 also forbids. The Lead found this while writing C5, where every route asks by default.

Neon also asked for titles to disappear from an offline device when a space tightens its setting. The device cannot learn of the change until it reconnects. C2 states that limit and relies on expiry.

## Recheck of C2

Astra rechecked the authority, replay and handoff changes against a frozen C2. It confirmed the cross-phase, republication and evidence-claim fixes. It found these gaps, all reproduced by the Lead.

| Finding | Affects | C3 |
|---|---|---|
| A change landing during a read could still be skipped | Slice 1 | State and cursor come from one moment |
| Repeating an older save undid acknowledged work | Slice 1 | Each save names the one it builds on |
| A new worker could repeat a found comment under a new ID | Slice 1 | The Host names the action from its content. Rewording it remains possible and is stated as a limit. |
| It was unclear when a fence or revoked grant is too late | Slice 1 | A defined point of no return, tested on both sides |
| A confirmed stop could still pass on half an edit | Slice 1 | Always continue from the last save |
| A second subscription was ignored, one tap sent later comments, and reviews skipped the hold | Slice 1 | Each subscription matched, exact text sent, reviews held |
| An old card could carry a new response ID. A revoked person could answer. Another phase could borrow an answer. | Slice 2 | Wording, access and phase all checked by the Host |

The first of the slice 2 findings came from the Lead removing a wording check as redundant between C1 and C2. It is back, with Astra's case as its test.

## Evidence

- C1 manifest SHA-256 `23956b30fc1c819f6082e450723b3fe72cb67a766be2fb401923007549f639b9`, 75 files including uncommitted work.
- C2 manifest SHA-256 `9567b6a02842fe9765e76424b3e1b1f5085ba468eb456c8bded5611d257a6acf`, 76 files.
- The [model](../proposals/initiative-c/model.py) carries the reviewers' cases. The first version of the random orders recorded only 72 answers in 300 runs. After adjustment, a separate count on C3 found 590 answers, 489 replacements and 194 redeliveries.
- The [help](../../contracts/request-help/README.md) and [subscription](../../contracts/subscribe/README.md) schemas are tested. No Host, connector, renderer, provider or sign-in was exercised.

## Was the council worth it?

Yes. The Lead's own model passed all of its checks on C1 while losing answers and allowing two workers. Astra found the ordering and authority failures. Neon found the panel bypass and the missing context on a phone. The scopes differed, so this does not rank the models. Time and cost per review were not recorded.

The lesson for later slices is to write the reviewer's kind of case first. Rules checked only by their author's script looked stronger than they were. Slice 1 should start from these cases against two real connections, and get its own focused review.
