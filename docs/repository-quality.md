# Initiative B · Repository quality

**[Council review](reviews/initiative-b.md) complete.** Local repairs passed. Fresh installations remain open. Can a fresh checkout reject an architectural shortcut, a permission regression or a broken handoff before model review? Run `mise exec -- node scripts/check.mjs` locally. The [workflow](../.github/workflows/check.yml) uses the same entry point for Linux, macOS and Windows. These checks never call a model.

| Boundary | Current check | Counterexample |
|---|---|---|
| [Core and store](decisions/001-boundaries.md) | Cargo metadata checks production and build dependencies, package visibility and direct local dependencies, including excluded paths. Store and packs may use core. The Host joins core, store, packs and the runner. Nothing else is allowed today. | Introduce a dependency into core or allow publishing a crate. |
| Agent context | [Repository checks](../scripts/check-repo.mjs) verify skill names and trigger pairs, sibling instruction files and relative documentation links. | Replace the compatibility pointer with separate guidance or reuse a routing prompt. |
| Help and feedback | [Schema examples](../scripts/check-contracts.py) run under a locked dependency set. | Allow an agent to set the recipient or omit a required permission scope. |
| Distribution | [Archive checks](../scripts/pack-engineering.py) build twice and inspect packaged names, handoffs and inline relative links. | Ship a skill whose folder and name disagree. |
| Execution | Rust formatting, strict Clippy and tests cover dispatch, PR ancestry and [approval recovery](../journeys/README.md). | A repeated acknowledgement reports success or a replay reactivates obsolete work. |

## First evidence

On macOS, the clean run passed 14 skill manifests, 28 prompt definitions, archive reproducibility, six contract tests and ten Rust tests. Both actionlint and ShellCheck passed locally. A disposable copy rejected seven independent changes for the intended reasons. Those changes added a core dependency, enabled store publishing, broke a context pointer, duplicated a prompt, opened the help schema to extra fields, changed a packaged skill name and removed the acknowledgement guard. Restoring them produced a clean run.

These are local observations. The hosted matrix has not run. CI definitions alone cannot prove a clean setup on all three systems. Schema tests do not authenticate actors. Release and merge checks belong to their respective owners.

## Remaining verification

1. Resolve the [tool lock failure](reviews/initiative-b.md#toolchain-findings) and exercise fresh installs on the three runners. Inspect first-run tool acquisition, locked dependencies, timeouts and Windows paths.
2. Keep the [reproduced counterexamples](reviews/initiative-b.md#what-the-replays-showed) as regression cases when changing a boundary. Require an architectural reason before expanding allowed dependencies.

CodeGraph remains optional. Use focused search for known symbols and check changed code directly. See the [retrieval experiment](../packs/engineering/reviews/initiative-a/retrieval.md). No index or Git hook is required.
