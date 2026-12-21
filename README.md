# Orchard

An early local experiment in design-led engineering. One approval should survive retries, client changes and agent handoffs.

## Run locally

Review [mise.toml](mise.toml) and use mise to install the pinned tools. From the repository root run

```sh
mise install
mise exec -- ./scripts/check
```

The first build downloads dependencies. Checks use temporary databases and require no model credentials or external accounts. The [journey index](journeys/README.md) lists individual commands.

## Current scope

- Rust policy examples covering personal and managed execution, plus PR ancestry and cycle detection.
- A file-backed SQLite approval experiment with an idempotent simulated runner. No network calls or production authority.
- [Fourteen draft engineering skills](packs/engineering/skills) and [selection examples](packs/engineering/routing.json). They are not installed by this repository. Check for existing names, especially review, before enabling them.
- [Contributor guide](AGENTS.md) and three design decisions covering [boundaries](docs/decisions/001-boundaries.md), [task context](docs/decisions/002-artifacts.md) and [execution](docs/decisions/003-dispatch.md).

The Host, web client, real adapters, MCP bridge and hosted storage are planned. The policy and storage experiments are independent. The store assumes a trusted caller. It does not authenticate users or enforce the policy itself.

The next design review should open one task with a linked PR stack, inspect a failed prerequisite and approve an exact revision. Agree on what the client must show before connecting a live runner.
