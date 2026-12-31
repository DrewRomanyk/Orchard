# Checking Orchard from inside an Orchard run

Leave `scripts/check.mjs` and its `--changed` mode to the owner. Both start sandboxes and open ports that a worker cannot use. Run the applicable commands below once on the final state.

- Always run the repository check and Rust formatting.
- Run contract and pack checks for contracts, packs, extensions or Python scripts.
- Run Clippy and Cargo tests for Rust, SQL, contracts, packs and extensions. Rust also reads web/src/api, web/src/text and docs/decisions/005-join.md.
- Run the web check for web changes. If unsure, run all the checks.

```sh
node scripts/check-repo.mjs
uv run --python 3.13.12 --locked scripts/check-contracts.py
uv run --python 3.13.12 --no-project scripts/pack-engineering.py --check
cargo fmt --all -- --check
cargo clippy --locked --workspace --all-targets --all-features -- -D warnings -F unsafe-code
cargo test --no-fail-fast --locked --workspace --all-features --lib --test adapters --test git --test contract --test extensions --test kinds --test overrides --test packs --test recover-approval --test survive-handoff --test follow-an-artifact --test hear-of-a-task --test act-only-once --test open-step-by-step --test ask-and-hear --test answer-once --test several-questions --test told-once --test one-conversation --test change-checks --test wait-for-others --test end-an-initiative --test a-right-to-open --test accept-a-list --test approve-a-design --test optional-phases --test act-on-an-artifact --test bring-in-a-kind --test name-an-entry --test act-without-asking --test make-a-kind-yours --test hear-the-outcome --test kinds-that-come-along --test pause-a-project --test taken-up-again --test archive-a-project --test name-a-project --test at-a-limit --test who-accepts --test lead-accepts --test talk-in-a-thread --test change-your-words --test interrupt-an-agent --test always-needs-a-person --test hold-a-merge --test several-changes
node web/scripts/check.mjs
```

First set UV_CACHE_DIR to a folder in $TMPDIR, and run `node web/scripts/offline.mjs`, which installs the web packages. The contract check still needs a download, and so does the web check if pnpm says ERR_PNPM_NO_OFFLINE_TARBALL. Leave those to the Host and name them as not run. While working, one crate is enough, such as `cargo test --locked -p orchard-core`.

- To see who uses a function, run `node scripts/callers.mjs <file> <name>…` with the file under a crate's src or web that defines it, and search for the text only where it says that it is not sure.
- For each rule you add, break it once on purpose and see a test notice.
- A new package needs a permissive license and a reason. Unsafe code is forbidden.
- Keep credentials and personal data out of notes and evidence too.

Report exactly what ran. For example, "The tests of crates/store pass on save 4. I did not run the contract check, because it needs a download."
