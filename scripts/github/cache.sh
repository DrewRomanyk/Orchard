#!/usr/bin/env bash
# Builds what stays the same between changes, for the cache of github.yml: the crates of others, for tests and for the linter. What is
# ours goes again, because Cargo would take a program for new by the times of its files, and these are those of another commit.
set -euo pipefail
mise exec -- cargo test --no-run --locked --workspace --all-features
mise exec -- cargo clippy --locked --workspace --all-targets --all-features
packages=()
while read -r name; do packages+=(-p "$name"); done < <(mise exec -- cargo metadata --format-version=1 --no-deps --locked | jq -r '.packages[].name')
mise exec -- cargo clean "${packages[@]}"
rm -rf target/debug/incremental target/check target/tmp
