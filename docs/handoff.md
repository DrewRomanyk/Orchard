# Handoff · night of 2026-12-21

This is both the morning handoff for Drew and the Lead's own checkpoint. Read it first after any interruption. Update it at every merge into `next`.

## Mandate

Drew made the Lead (Claude Opus 5.6) project lead for the night and authorized completing as much as possible: an MVP with a UI, a running daemon and example packs that help build Orchard itself. Work is local only, on `next`, in worktrees as needed. Decisions we had not aligned on go in the list below. Reviews should come from another model where possible, such as Astra or Neon.

**Still not allowed:** pushing, publishing, deploying, releasing, changing global settings, buying credits, touching `main`, or letting anything run on the Claude plan without Drew's tap.

**Drew's answers:**

| Question | Answer | How the Lead applies it |
|---|---|---|
| May Orchard start real agents tonight on Drew's plans? | Yes, to test itself, without risking a ban. Use different tools for different tests. | Small real runs with Codex and Antigravity, whose rules allow a local tool to run them. Orchard does not start Claude Code tonight, because Anthropic's rule on that is unclear. |
| May open-source packages be downloaded? | Yes, only what is needed, no licensing trouble | Permissive licenses only (MIT, Apache-2.0, BSD, ISC and similar). Each is listed below. |
| Should the UI open only on this Mac? | Yes. iPhone is low priority. | Local only |
| What comes first? | All we talked about: contracts, UI, daemon, MCP, plugins, extensions, project Lead. A question goes to the Lead before the human. | The Lead moved into the MVP |

## Where things are

| Branch | What | State |
|---|---|---|
| `main` | Untouched since before this work | |
| `slice-1/*` | Nine stacked branches, one small PR each | Done, reviewed by Neon |
| `next` | Everything merged so far. Review this one. | In progress |

## Done

- Runner and agent adapters, merged 00:15 after [Neon's review](reviews/mvp.md#runner-by-neon-gemini-4-neon-high-at-16f2432). Small real runs passed with Codex and Antigravity, through Orchard's own tools. No Claude Code run.
- Packs, workflows and extensions, merged 23:35 after [Neon's review](reviews/mvp.md#packs-and-extensions-by-neon-at-ff19bd7). The builder's fixes were not read by a second model.
- Slice 1: see [progress](proposals/initiative-c/slice-1.md) and [reviews](reviews/slice-1.md).

## In progress

Started 2026-12-21 22:20. Each builder commits only to its own branch and reports when done. The Lead merges into `next` after checks and a review by a different model.

| Piece | Branch | Builder | T3 thread ID ends in |
|---|---|---|---|
| Store and core | `mvp/store`, merged at `6194034` | Claude Opus 5.6. Astra found [six blockers](reviews/mvp.md#store-and-core-by-astra-gpt-63-astra-high-at-3fb856f). The builder is fixing them. | `2e60663a-c262-4cfb-946b-788f57ec04b5` |
| Web client | `mvp/web` at `7aface0` | Claude Opus 5.6. Built on a mock. Astra asked for [changes](reviews/mvp.md#web-client-by-astra-gpt-63-astra-high-at-7aface0). The builder is making them. | `677edc4b-5fcd-4d97-b27e-81dd22bc9e92` |
| Host | `mvp/host`, stage 1 merged | Claude Opus 5.6. Finishing Astra's stage 1 findings, then stage 2: joining everything. | `09c824fc-02ee-4e79-aeb8-dd11483703db`, under a different prefix: search T3 for "Host · HTTP" |

The full thread ID is `thread:delegated-task:command%3Amcp%3Ac5dfad11-ba78-4643-925c-55fb93522f62%3Adelegate-task%3A` followed by the ending.

## Next steps, in order

1. Done: [Neon's plan findings](reviews/mvp.md) are in the plan, the contract and the builders' briefs.
2. Host stage 2 is briefed and follows on `mvp/host`. `next` fails two contract tests until the Host mirrors the `was` field of `SetBudget` and `SetLead`. Everything else passes.
3. Merge each piece after its checks and a review by Astra or Neon.
4. The journey over real HTTP with a stand-in worker, killed at the worst moments.
5. A small real run with Codex, and one with Antigravity as the Lead, on a throwaway repository.
6. Load Orchard's own project and first tasks. Review the UI in a browser. Final council. Finish this file.

Notes for the join (Host stage 2):

- `types.ts` lacks a workflow's `version` and a phase's `proof`, which packs have.
- The Host must put the `work-on-orchard` skill into the brief. Nothing does yet.
- The list of protected headings may exist in both `core` and `packs`. Keep one.
- The web development proxy defaults to port 4317 and the Host to 4777. Use 4777 in both.
- `scripts/check.mjs` needs `mise exec -- npm ci --prefix web` once after the web merge.
- The Host test must overwrite `web/src/api/fixtures`. They come from the mock now.
- Look at the Inbox again with real data. Eight identical cards give no sense of what matters most.
- `orchard mcp` must answer unknown methods such as `server/discover` with an error. A finished run does not prove the agent reached Orchard, so record whether `get_brief` was ever called.
- `uv` works in the check sandbox after the owner prepares a small cache once. See the runner's README.
- Keep every Orchard folder out of `/tmp`. Pass real paths, never links.
- The web client must ignore the stream's `ping` for reloading, and open at `http://orchard.localhost:4777`. An ordinary `localhost` address would share its cookie with every other local server.
- Stage 2 implements `OwnerDesk` and `WorkerDesk` in `crates/host/src/desk.rs`, removes their default refusals, and calls `host.feed().changed` only after a commit.
- Test `run-checks` inside the runner's check sandbox. It must start Node again and signal its own children.
- Run one check per `run-checks` call, each on a freshly restored copy.
- `run-checks` needs a clean checkout with its `.git` and a full commit ID.

**Interruptions:** some hours were lost. No work was.

Astra is available again since 23:08. Its late slice 1 findings went to the store builder. See the [review record](reviews/slice-1.md#astras-completed-review-of-2843ea0).

## Decisions for Drew

1. **A question may start the Lead by itself** on Codex or Antigravity once you turn a Lead on for a project, for up to 10 questions without an action from you. Its runs are not reviewed one by one, because it has only its notes and no network. The proposal is in [decision 003](decisions/003-dispatch.md#a-question-may-start-the-project-lead). Claude never. This is a new exception to decision 003, based on your answer that questions go to the Lead first. Say so if you want a tap for that too.
2. **The Lead cannot pass small design edits yet.** Every change to an approved design still comes to you, until that rule has its own review.
3. **A new approval stops running workers** and makes undecided results outdated. The accepted design did not say this.
4. **Accepting a result adds a branch to your repository**, `orchard/<task>-<phase>`, and touches nothing else. You merge it yourself.
5. **A worker's question ends its run.** Continuing takes a tap, because an answer must never start work.
6. **No automatic revive of a worker in the MVP**, not even once. You had agreed to one on ChatGPT and Google plans. The store could not yet prove who had started the failed worker, so for tonight every restart is your tap. The rule stays in the design.

7. **Orchard's own checks inside Orchard leave out two test files**, `sandbox.rs` and `process.rs` of the runner, because macOS allows no sandbox inside a sandbox. Orchard's project names its checks without them and says so. Run `scripts/check.mjs` yourself before you merge anything.

## Known limits

- Before any outside connector such as GitHub: revision and connection names must be checked more strictly, because a worker sees them.
- The comparison of design sections only informs. It missed reordered sections and headings inside comments, so it must be rewritten and reviewed before a Lead may pass small edits.
- See also [slice 1](proposals/initiative-c/slice-1.md) and the [MVP limits](proposals/mvp/README.md#limits).
