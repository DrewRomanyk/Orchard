# 006 · Who runs agents

**Replaced on 2026-12-29 by [the owner's decision](https://github.com/Zulbi-Labs/Orchard/issues/285).** Orchard starts the agent tools itself. A service that runs agents for other clients can no longer be attached.

The Host has to know which account pays, what the owner approved, and whether a previous run has stopped. A separate service could keep an agent working after the Host lost contact. Running a private copy of the service for every task gave up the shared workspace that made it useful.

The [Host](001-boundaries.md) decides whether work may start. The [runner](008-runner-contract.md) starts the chosen tool and watches it. The price is that each new tool needs support in Orchard. [Work on another computer](013-far-workers.md) remains a proposal.

For data from before this change, see [updating Orchard](../use-it.md#a-newer-orchard).
