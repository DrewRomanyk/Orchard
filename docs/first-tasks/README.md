# First tasks for Orchard, in Orchard

Each file is a design in the shape the workflows expect. Create a task in Orchard, pick the workflow named here, paste the text and approve it if you agree. Nothing here is approved yet.

| Order | Design | Workflow | Why it comes early |
|---|---|---|---|
| 1 | [Say what a new visitor should do first](first-run.md) | Build a change | Small and visible. A good first real run. |
| 2 | [Compare design sections safely](compare-sections.md) | Build a change | Needed before the Lead may pass small edits |
| 3 | [Bring in pull request comments](pull-request-comments.md) | Decide a design | Your comment rules are built in the store and wait for a connector |

For Orchard's own project use these checks. The full `scripts/check.mjs` cannot run inside the check sandbox, because the runner's own sandbox and process tests cannot. Run it yourself before you merge.

| Name | Command |
|---|---|
| Repository | `node scripts/check-repo.mjs` |
| Format | `cargo fmt --all -- --check` |
| Lint | `cargo clippy --offline --workspace --all-targets --all-features -- -D warnings -F unsafe-code` |
| Rust tests, without the runner | `cargo test --offline --workspace --exclude orchard-runner` |
| Web | `npm run typecheck --prefix web` |
