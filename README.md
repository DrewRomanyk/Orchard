# Orchard

An early local experiment in design-led engineering. One approval should survive retries, client changes and agent handoffs.

## Run locally

Review [mise.toml](mise.toml) and use mise to install the pinned tools. From the repository root run

```sh
mise install
mise exec -- npm ci --prefix web
mise exec -- ./scripts/check
```

The first build downloads dependencies. Checks use temporary databases and require no model credentials or external accounts. The [journey index](journeys/README.md) lists individual commands.

Try it without any account. This needs no setup and leaves nothing behind:

```sh
mise exec -- npm run --prefix web build
mise exec -- cargo run -p orchard-host -- serve --demo
```

Open the link it shows. A made-up project fills within seconds, and scripts play the agents. Without `--demo`, Orchard keeps its data in your home folder and asks each agent tool it finds whether it is signed in. No agent starts until you start one, or let a project's Lead start.

See the [glossary](docs/glossary.md) for how work, people and execution fit together.

On any platform, including Windows, run `mise exec -- node scripts/check.mjs`. The shell entry point above calls the same checks. This includes the locked contract tests, reproducible skill package check, Rust formatting, lint and tests.

## Current scope

- Rust policy examples covering personal and managed execution, plus PR ancestry and cycle detection.
- A file-backed SQLite approval experiment with an idempotent simulated runner. No network calls or production authority.
- [Slice 1](docs/proposals/initiative-c/slice-1.md) in progress: durable change delivery, one worker per phase, ordered saves, outside actions that are never sent twice, a checked handoff to the next worker, and comments held until you send them or chosen people are let through. Built and tested locally with stand-ins. Reviewed by a second model, with its findings fixed.
- The [Host](crates/host/src/lib.rs) of the [MVP](docs/proposals/mvp/README.md) joins the store, git, agent processes, checks, packs and the web client. All [seven steps](journeys/seven-steps.rs) work with stand-in agents. Runs with real agents are not part of the tests.
- [Fourteen engineering skills](packs/engineering/skills) with [isolated Codex acceptance](packs/engineering/reviews/initiative-a/acceptance.md). Build a local ZIP with `mise exec -- uv run --no-project scripts/pack-engineering.py`. No automatic install.
- [Packs](contracts/pack/README.md) that hand out skills and workflows, and [extensions](contracts/extension/README.md) that report what they see. The [engineering](packs/engineering/pack.json) and [Orchard](packs/orchard/pack.json) packs and [two extensions](extensions/README.md) are for building Orchard itself. The Host hands their skills to workers and runs a project's checks through `run-checks`.
- [Contributor guide](AGENTS.md) and five design decisions covering [boundaries](docs/decisions/001-boundaries.md), [task context](docs/decisions/002-artifacts.md), [execution](docs/decisions/003-dispatch.md), [access to the Host](docs/decisions/004-host-access.md) and [the order of things](docs/decisions/005-join.md).

Hosted storage is planned. The store assumes a trusted caller, which is the Host. It does not authenticate users.

See the [first council findings](packs/engineering/reviews/initiative-a/README.md), [feedback loop](packs/engineering/workflows/retrospective.md) and [model experiments](docs/model-experiments.md). The workflows are manual proposals.

## Review order

1. **Engineering pack · complete for Codex trials.** See the [review and distribution record](packs/engineering/reviews/initiative-a/README.md).
2. **Repository quality · local repairs verified.** [Council results](docs/reviews/initiative-b.md) and [remaining installation checks](docs/repository-quality.md#remaining-verification).
3. **Architecture and experience · design accepted, [first slice](docs/proposals/initiative-c/slice-1.md) in progress.** See the [Initiative C proposal](docs/proposals/initiative-c/README.md), its [walkthrough](docs/proposals/initiative-c/design.html) and [council record](docs/reviews/initiative-c.md). Background: [phase inbox](docs/phase-inbox.md), [help contract](contracts/request-help/README.md) and [execution profiles](docs/execution-profiles.md). Review these before implementing live integrations.
