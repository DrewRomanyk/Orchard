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

- **Host and the join, merged 01:08 at `0e38f04`. The full check passes with 386 Rust tests.** All seven steps work over real HTTP and in a browser with stand-in agents. The Host was killed at 33 points. No message or edit was lost. The test does not yet prove that each action happened exactly once. See [decision 005](decisions/005-join.md).
- Store and core, merged 00:40 after [Astra's review](reviews/mvp.md#store-and-core-by-astra-gpt-63-astra-high-at-3fb856f). All six blockers fixed. 247 rules broken on purpose, each caught.
- Web client, merged 00:20 after [Astra's review](reviews/mvp.md#web-client-by-astra-gpt-63-astra-high-at-7aface0). All findings fixed. Tested against a mock, apart from sign-in and the event stream.
- Runner and agent adapters, merged 00:15 after [Neon's review](reviews/mvp.md#runner-by-neon-gemini-4-neon-high-at-16f2432). Small real runs passed with Codex and Antigravity, through Orchard's own tools. No Claude Code run.
- Packs, workflows and extensions, merged 23:35 after [Neon's review](reviews/mvp.md#packs-and-extensions-by-neon-at-ff19bd7). The builder's fixes were not read by a second model.
- Slice 1: see [progress](proposals/initiative-c/slice-1.md) and [reviews](reviews/slice-1.md).

## In progress

The builders are finished. All their branches are merged into `next`.

## Next steps, in order

1. Done: the demo works in a browser. Screenshots are in `.local/morning`.
2. Done: the [first real run](reviews/first-real-run.md) with Codex as the worker and Antigravity as Lead and verifier. It worked, and it found a real bug.
3. The final council on the joined program. Astra is done and says **hold before real use**: [seven must-fix findings](reviews/mvp.md#final-council-on-the-joined-program-at-a86d3fa), being fixed. Neon is done too and says **not on real or untrusted repositories yet**: five must-fix findings, being fixed. The web page and sign-in held against every attempt. Neon tries to break in, Astra checks correctness and experience. The Host builder fixes what the real run showed.
4. Fix what they find. Finish this file.

The council's T3 threads are "Final council · try to break in (Neon)" and "Final council · correctness and experience (Astra)". The fixes from the real run are on `mvp/host`, in the thread "Host · HTTP, sign-in, MCP bridge, then the join".

Housekeeping: the Lead deleted its own scratch copies and the finished builders' compiled output to free 21 GB. The review worktrees with their evidence are still there.

**Fix round after the final council, started 01:35:**

| Part | Branch | State |
|---|---|---|
| Store: taps from an old screen, the Lead's deadline | `mvp/store` at `c8146c2` | Done. The Host merges it first, because its code must change with it. |
| Runner, packs, extensions: Neon's findings 1 to 4, 6 and 8 | `mvp/runner` at `de53b1e` | Done, full check green (418 Rust tests). Findings 2 and 3 stay open in the program until the Host uses the new calls. |
| Host and client: everything else, plus the lessons of the real run | `mvp/host` | Running. The runner is merged into it at `975374c`. The Host is being switched to its new calls. |

After that: merge `mvp/host`, which then holds all three, into `next`, run the full check, then Neon and Astra each recheck their own findings. The reports are in `.local/council`.

**Interruptions:** some hours were lost. No work was.

Astra is available again since 23:08. Its late slice 1 findings went to the store builder. See the [review record](reviews/slice-1.md#astras-completed-review-of-2843ea0).

[First tasks](first-tasks/README.md) for Orchard's own project are written and wait for Drew's approval. They are also good real runs.

## Decisions for Drew

1. **A question may start the Lead by itself** on Codex or Antigravity once you turn a Lead on for a project, for up to 10 questions without an action from you. Its runs are not reviewed one by one. It writes only its notes, but it can read a copy of the project, and on Antigravity it can search the web by itself. The proposal is in [decision 003](decisions/003-dispatch.md#a-question-may-start-the-project-lead). Claude never. This is a new exception to decision 003, based on your answer that questions go to the Lead first. Say so if you want a tap for that too.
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
