# Handoff · night of 2026-12-21

This is both the morning handoff for Drew and the Lead's own checkpoint. Read it first after any interruption. Update it at every merge into `next`.

## Mandate

Drew made the Lead (Claude Opus 5.6) project lead for the night and authorized completing as much as possible: an MVP with a UI, a running daemon and example packs that help build Orchard itself. Work is local only, on `next`, in worktrees as needed. Decisions we had not aligned on go in the list below. Reviews should come from another model where possible, such as Astra or Neon.

**Still not allowed:** pushing, publishing, deploying, releasing, changing global settings, buying credits, touching `main`, or letting anything run on the Claude plan without Drew's tap.

**Asked, with the default used if there is no answer:**

| Question | Default |
|---|---|
| May Orchard start real agents tonight on Drew's plans? | No. Build the adapters, test with a stand-in. Drew's tap starts the first real run. |
| May open-source packages be downloaded for the service and the UI? | Yes, few and pinned, each listed here |
| Should the UI open only on this Mac? | Yes, local only, with a layout that fits a phone |
| What comes first? | Task, approved design, Start, agent in its own worktree, questions and results in the Inbox, approve or send back |

## Where things are

| Branch | What | State |
|---|---|---|
| `main` | Untouched since before this work | |
| `slice-1/*` | Nine stacked branches, one small PR each | Done, reviewed by Neon |
| `next` | Everything merged so far. Review this one. | In progress |

## Done

- Slice 1: see [progress](proposals/initiative-c/slice-1.md) and [reviews](reviews/slice-1.md).

## In progress

- MVP plan and shared contracts.

## Decisions for Drew

None yet.

## Known limits

None yet beyond [slice 1](proposals/initiative-c/slice-1.md).
