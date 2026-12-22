# Initiative B · Repository quality council

**Request changes on B1.** A passing checkout allowed a local crate to bypass the architecture rules and a skill package to refer to missing instructions. Several changes to the approval rules would also have escaped the tests. The original store and help schema correctly rejected those cases. **Local repairs passed. Portability remains blocked** on a verified tool installation and clean hosted runs. The council reviewed B1 once. The lead tested the changes locally.

## Independent reviews

The [council](../../packs/engineering/workflows/council.md) asked what a fresh checkout can reject before model review. Each reviewer received the same frozen files and preflight results. The review covered repository checks, excluding product design and live providers.

| Reviewer | Scope | B1 verdict | Strongest finding |
|---|---|---|---|
| Claude Opus 5.6 | Architecture and distribution | Request changes | Cargo can omit an excluded path dependency from the workspace list even when store uses it. |
| Codex Astra | Approval recovery and contracts | Request changes | A weaker revision guard could make an early approval take effect on a later edit. |
| Antigravity Gemini 4 Neon High | CI and portability | Request changes | Windows would reject valid nested instructions because the path separators differ. |

## What the replays showed

Each case used a disposable Git repository. The second column describes what passed on B1. The last column describes the successful B2 replays. All eight deliberate changes to code, contracts, configuration and skill content were detected. A genuine aliased store → core dependency still passed. The path simulation ran separately.

| Boundary | Counterexample | Decisive check |
|---|---|---|
| [Local dependencies](../../scripts/check-repo.mjs) | Exclude a host crate from the workspace, add it to store under an alias and refresh the lock. Even the full suite passed. | Reject local paths except store → the actual core directory. Try another local package named orchard-core as well as an alias to the genuine core. |
| [Skill handoffs](../../scripts/pack-engineering.py) | Rename verify to prove, updating its folder, metadata, routing key **and** the old review link. Five skills still name verify. The initial example omitted the link update and failed the existing docs check. | Resolve backticked skill names against the packaged names after renaming review. |
| Installed links | Link a skill to the practice guide two levels up. The guide exists in the checkout only. | Resolve inline relative Markdown links against ZIP entries. |
| [Future approval](../../journeys/recover-approval.rs) | Reject only missing and older revisions. The stale case still passed. | Reject r8 while r7 is current. Advancing to r8 must leave the queue empty until a new approval attempt succeeds. |
| Task isolation | Drop task from the pending join. A second task at the same revision can keep obsolete work visible. | Advance A alone and require exactly B’s pending ID. Also reject reuse of A’s command for B at the same revision. |
| [Decision revision](../../scripts/check-contracts.py) | Remove the revision requirement for decisions. The design attachment in the example independently required that field. | Validate a decision without a design attachment, then remove its subject revision and require rejection. |
| [Context files](../../scripts/check-repo.mjs) | Git returned no Markdown files inside the ignored snapshot directory. The check still reported success. Windows path joins also changed the separators in nested names. | Require the root instructions in Git’s list and use slash-separated paths to match siblings. A simulated Windows join and an empty list exercise both cases. |

## Toolchain findings

- The simulated Windows failure matched Neon’s finding. Requiring the root instructions also addresses Opus’s concern about empty discovery. This still needs a native Windows run.
- After B2, the [runner](../../scripts/check.mjs) selects Python 3.13.12 for both uv commands. Local uv offered this version for all matrix architectures. The [mise config](../../mise.toml) requests [Rust components](https://mise.jdx.dev/lang/rust.html) explicitly. Restore pnpm when a JavaScript package needs it. The [workflow](../../.github/workflows/check.yml) limits cancellation to superseded pull request runs. A minimal Rust profile and cancellation on GitHub were risks raised by Neon. Neither failed in a live run here.
- **Open.** The project has exact tool versions without a mise checksum lock. That leaves a reproducibility gap. The claim that downloads therefore skip verification was too broad. Two attempts to run `mise lock --platform linux-x64,windows-x64,macos-arm64,macos-x64` in a disposable directory with the updated configuration stopped during uv provenance verification. The verbose run reported a failure loading the TUF trust root. Retry with working trust metadata, review the generated entries, and test [locked installation](https://mise.jdx.dev/dev-tools/mise-lock.html) before enforcing it in CI. No verification was disabled.

## Evidence and limits

- The local manifests cover 68 files, including uncommitted work. B1 SHA-256 was `cba727e61f56fe60c7fa92094bbe5bbbbffe46bb1803a9e26acdb29a17cb47f7`. The B2 repair before this report was `8df155a16a0e28ccd5d5ec50cba3ca7a48cb67c537de5db961d365c850a3aced`. These identify the sorted file checksum lists.
- On macOS ARM64 with mise 2026.10.25, Node 22.23.4, Rust 1.95.0 and uv 0.10.2, the [suite](../../scripts/check.mjs) passed 12 Rust tests, six contract tests, 14 manifests, 28 routing prompts and the archive check. ShellCheck and actionlint passed locally. The rebuilt ZIP matched the [Initiative A digest](../../packs/engineering/reviews/initiative-a/acceptance.md). The [seven original mutations](../repository-quality.md#first-evidence) still failed for the intended reasons.
- The [hosted matrix](../../.github/workflows/check.yml) has no run. This checkout has no Git remote. Locally, mise used the matching Homebrew uv after an attestation download failed. A successful local run leaves first-install behavior on the three runners open.


## Was the council worth it?

Yes for these separate risks. Taking Astra as the baseline, Opus added a dependency escape and two distribution defects. Neon independently caught a Windows failure and raised a toolchain risk that failed during local lock generation. The scopes differed, so these results cannot rank models. The run had one round and no comparable per-review time or billing records. Retain the counterexamples as cheap checks. Reserve another council for a material change in architecture or authority.

The repository owner can review Initiative C’s design independently. Keep cross-platform readiness open until a fresh installation and the full suite succeed on all three runners.
