# Critical user journeys

A journey is a user goal across actions and observable outcomes. Its evidence can include a unit test for an invariant, a storage integration test for recovery, an end-to-end replay through the shipping interface, or human judgment about the interaction. Mark the boundary each check actually crosses.

| User need | Evidence | Run from the repo root |
|---|---|---|
| Recover my approval after losing a reply | [File-backed SQLite integration tests](recover-approval.rs) with a simulated receiver, concurrent requests and an edited design | `mise exec -- cargo test --locked --test recover-approval` |
| Keep my work going when a worker dies | [Delivery, save, action and handoff tests](survive-handoff.rs) over two connections to one SQLite file. Connectors, the source and workers are stand-ins. | `mise exec -- cargo test --locked --test survive-handoff` |
| Keep my pull request moving through noise, a crash and a handoff | [Steps 1 to 3 of the accepted journey](keep-pr-moving.rs), with a worker process that is really killed and 40 fixed random orders. GitHub and the comment service are stand-ins. | `mise exec -- cargo test --locked --test keep-pr-moving` |
| Decide once, on exactly what I saw, while agents and a project Lead work | [Answer, approval, result, run and Lead tests](answer-once.rs) over two connections to one SQLite file, with cut writes. Workers, git and the check runner are stand-ins. | `mise exec -- cargo test --locked --test answer-once` |
| Sign in, and keep other pages and programs out | [Raw requests over real HTTP](sign-in.rs) to a real Host and the real `orchard serve`. What is behind the Host is a stand-in. | `mise exec -- cargo test --locked --test sign-in` |
| Let a model work, ask and finish through MCP | [The real `orchard mcp` process](worker-tools.rs) against a real Host that stops and restarts. The model and what is behind the Host are stand-ins. | `mise exec -- cargo test --locked --test worker-tools` |
| See which PRs are prerequisites | [Graph unit tests](../crates/core/src/stack.rs) for the branch and diamond cases | `mise exec -- cargo test --locked -p orchard-core stack::` |
| Keep a received message from spending my personal subscription | [Routing policy tests](../crates/core/src/lib.rs) with pre-evaluated authority inputs | `mise exec -- cargo test --locked -p orchard-core tests::` |

These are backend scenarios. Only the first four exercise persistence. None proves live provider behavior or a UI journey. The two about sign-in and MCP share [one stand-in](host/mod.rs). Keep fixture setup, actions and assertions in the executable cases. Add links here when a new journey becomes runnable.
