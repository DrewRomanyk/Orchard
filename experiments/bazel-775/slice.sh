#!/bin/bash
set -eu
test "$PWD" = "${D:?}/small" || test "$PWD" = "$D/bz"
# Run only on a disposable archive of the base.
sed -i 's/, "crates\/packs", "crates\/runner"//' Cargo.toml
sed -i '/^\[\[bin\]\]/,$d' crates/host/Cargo.toml
cat >> crates/host/Cargo.toml <<'MANIFEST'
[lib]
path = "src/export.rs"
[dev-dependencies]
orchard-store = { path = "../store" }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
ts-rs = "12.0.1"
MANIFEST
echo '#![allow(dead_code, unused_imports)]
mod types;' > crates/host/src/export.rs
cargo metadata --offline --format-version 1 --filter-platform x86_64-unknown-linux-gnu > /dev/null
rm -f web/src/api/generated.ts
