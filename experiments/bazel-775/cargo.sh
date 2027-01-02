#!/bin/bash
set -eu
mode=$1
export ORCHARD_WRITE_TYPES=1
gen=types::page::the_page_has_the_types_of_the_host
if [ "$mode" = nextest ]; then
  cargo nextest run --locked --offline --lib -p orchard-core -p orchard-store -p orchard-host -j 4 --no-fail-fast -E "package(=orchard-core) | package(=orchard-store) | (package(=orchard-host) & test(=$gen))"
else
  node scripts/rust-tests.mjs --at-once 4 --only crates/core/src/lib.rs --only crates/store/src/lib.rs --only "crates/host/src/lib.rs $gen" -- --offline --lib -p orchard-core -p orchard-store -p orchard-host
fi
pnpm --dir web exec node --test tests/unit/talk.test.ts
