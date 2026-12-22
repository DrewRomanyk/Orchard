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

- Slice 1: see [progress](proposals/initiative-c/slice-1.md) and [reviews](reviews/slice-1.md).

## In progress

- Wave 1, each in its own worktree: `mvp/store`, `mvp/runner`, `mvp/packs`, `mvp/web`.
- Neon is challenging the [MVP plan](proposals/mvp/README.md).

## Decisions for Drew

1. **A question may start the Lead by itself** on Codex or Antigravity once you turn a Lead on for a project, up to 10 starts without an action from you. Claude never. This is a new exception to decision 003, based on your answer that questions go to the Lead first. Say so if you want a tap for that too.
2. **The Lead cannot pass small design edits yet.** Every change to an approved design still comes to you, until that rule has its own review.

## Known limits

None yet beyond [slice 1](proposals/initiative-c/slice-1.md).
