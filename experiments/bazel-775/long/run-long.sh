#!/bin/bash
set -euo pipefail
root=$PWD
dir="$TEST_TMPDIR/work"
mkdir -p "$dir/target/debug" "$dir/tools" "$dir/home/.local/share/mise/installs/node/22/bin"
cp -LR packs extensions "$dir/"
cp -L orchard "$dir/target/debug/orchard"
cp -L tools/node "$dir/home/.local/share/mise/installs/node/22/bin/node"
cp -L tools/git "$dir/home/.local/share/mise/installs/node/22/bin/git"
export HOME="$dir/home" PATH="$dir/home/.local/share/mise/installs/node/22/bin:/usr/bin:/bin" ORCHARD_OWN_PROGRAMS="$dir/target/debug"
if [ "$1" = page ]; then
  cp -LR web crates kinds "$dir/"
  tar xf tools/packages.tar -C "$dir/web"
  tar xf page.tar -C "$dir/web"
  export PLAYWRIGHT_BROWSERS_PATH="$dir/tools"
  tar xf tools/chrome.tar -C "$PLAYWRIGHT_BROWSERS_PATH"
  cd "$dir/web"
  exec node node_modules/@playwright/test/cli.js test --config playwright.host.config.ts --workers=1 --project=desktop "tests/host/$2.spec.ts"
fi
cd "$dir"
"$root/$1" --list --format terse | grep -Fx "$2: test"
"$root/$1" --exact "$2" --nocapture
