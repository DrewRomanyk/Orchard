#!/bin/bash
[ "$(uname -s) $(id -un)" = "Linux runner" ] || { echo "Only on a computer that GitHub throws away"; exit 9; }
export PLAYWRIGHT_BROWSERS_PATH=0
playwright install --with-deps webkit > /tmp/webkit.txt 2>&1 || { tail -20 /tmp/webkit.txt; exit 8; }
says() { grep -E "^ +[0-9]+ (passed|failed|flaky|skipped|did not run)|SECTION|LINE|stands still|Expected:|Received:" | sed "s/^/$1 | /"; }
plays() {
  vite build > /tmp/build.txt 2>&1 || { tail /tmp/build.txt; exit 7; }
  playwright test tests/browser/artifacts.spec.ts -g "said right before it|larger while it opens" --repeat-each="$2" --reporter=list 2>&1 | says "$1 CHROME"
  playwright test --config zz.config.ts tests/browser/artifacts.spec.ts -g "said right before it|larger while it opens" --repeat-each="$2" --reporter=list 2>&1 | says "$1 SAFARI"
  playwright test --config zz.config.ts tests/browser/zzsection.spec.ts -g "by itself 30" --repeat-each=60 --reporter=list 2>&1 | says "$1 SAFARI by itself" ; true
}
plays WITH 10
cp src/screens/Panel.tsx /tmp/Panel.tsx
node - <<'N' || exit 6
const fs = require("node:fs"), p = "src/screens/Panel.tsx"; let s = fs.readFileSync(p, "utf8");
const wish = "          setWanted(Math.ceil(asked.height));\n", next = "          said = true;\n";
if (s.split(wish).length !== 2 || s.split(next).length !== 2) process.exit(1);
fs.writeFileSync(p, s.replace(wish, "").replace(next, wish + next));
N
vite build > /tmp/build.txt 2>&1 || exit 7
for c in "" "--config zz.config.ts"; do playwright test $c tests/browser/artifacts.spec.ts -g "larger while it opens" --repeat-each=3 --reporter=list 2>&1 | says "SWAPPED"; done
cp /tmp/Panel.tsx src/screens/Panel.tsx
sed -i 's/still(() => flushSync(() => setHeight(\(.*\))));$/still(() => setHeight(\1));/' src/screens/Panel.tsx; sed -i '/import { flushSync }/d' src/screens/Panel.tsx
if grep -q flushSync src/screens/Panel.tsx; then echo "THE REPAIR IS STILL THERE"; exit 6; fi
plays WITHOUT 5
exit 0
