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
| Repeat a worker's call, or accept work, without doing it twice | [Receipt tests](told-once.rs) over two connections to one SQLite file | `mise exec -- cargo test --locked --test told-once` |
| Correct a project's checks while tasks are under way | [Settings, a task's own checks and accepted results](change-checks.rs) in one SQLite file, also with data from before. Git and the check runner are stand-ins. | `mise exec -- cargo test --locked --test change-checks` |
| Take a task from an idea to a branch in my repository | [All seven steps](seven-steps.rs) over HTTP with the real `orchard` program, git, checks in their sandbox and agents as processes. The agents follow scripts. The same file clicks the demo through. | `mise exec -- cargo test --locked --test seven-steps` |
| Lose nothing when Orchard is killed | [One kill at each point](killed-host.rs) where the database, git and a process can disagree, and at random moments. Same program and stand-ins. | `mise exec -- cargo test --locked --test killed-host` |
| Hear what really happened | [Words on the page and in a worker's messages](what-is-told.rs), above all when something went wrong. Same program and stand-ins. | `mise exec -- cargo test --locked --test what-is-told` |
| Trust a check, whatever the one before it did | [Checks that leave programs and files behind](held-checks.rs), a Host killed during one, and one that nobody could look after. Same program. | `mise exec -- cargo test --locked --test held-checks` |
| Connect the repository I mean, and no other | [Folders that lead to another repository](right-repository.rs), before connecting and after. Same program. | `mise exec -- cargo test --locked --test right-repository` |
| Do the same in a browser | [The main path](../web/tests/host/main-path.spec.ts) at desktop and phone size against the real Host. Needs Chrome, so it is not part of the full check. | `mise exec -- pnpm --dir web test:host` |
| See which PRs are prerequisites | [Graph unit tests](../crates/core/src/stack.rs) for the branch and diamond cases | `mise exec -- cargo test --locked -p orchard-core stack::` |
| Never start a step before what it waits for is there | [Rules for waits](../crates/core/src/wait.rs), [points](../crates/core/src/point.rs) and [the listed cases](../crates/core/src/cases.rs), with many random orders. Nothing is stored or offered yet. | `mise exec -- cargo test --locked -p orchard-core --lib` |
| Keep a received message from spending my personal subscription | [Routing policy tests](../crates/core/src/lib.rs) with pre-evaluated authority inputs | `mise exec -- cargo test --locked -p orchard-core tests::` |

None of these proves live provider behavior. The two about sign-in and MCP share [one stand-in](host/mod.rs) for everything behind the Host. Those with the whole program share [its driver](program/mod.rs). Keep fixture setup, actions and assertions in the executable cases. Add links here when a new journey becomes runnable.
