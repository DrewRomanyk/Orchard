#!/bin/bash
[ "$(uname -s) $(id -un)" = "Linux runner" ] || { echo "Only on a computer that GitHub throws away"; exit 9; }
export PLAYWRIGHT_BROWSERS_PATH=0
playwright install --with-deps webkit > /tmp/webkit.txt 2>&1 || { tail -20 /tmp/webkit.txt; exit 8; }
says() { grep -E "^ +[0-9]+ (passed|failed|flaky|skipped|did not run)|SECTION|LINE|stands still|Expected:|Received:" | sed "s/^/$1 | /"; }
plays() {
  vite build > /tmp/build.txt 2>&1 || { tail /tmp/build.txt; exit 7; }
  playwright test tests/browser/artifacts.spec.ts -g "said right before it" --repeat-each="$2" --reporter=list 2>&1 | says "$1 CHROME"
  playwright test --config zz.config.ts tests/browser/artifacts.spec.ts -g "said right before it" --repeat-each="$2" --reporter=list 2>&1 | says "$1 SAFARI"
  playwright test --config zz.config.ts tests/browser/zzsection.spec.ts -g "by itself 30" --repeat-each=60 --reporter=list 2>&1 | says "$1 SAFARI by itself"
}
plays WITH 10
playwright test --config zz.config.ts tests/browser/artifacts.spec.ts --reporter=list 2>&1 | tee /tmp/whole.txt | says "WITH SAFARI whole file"; grep -E "✘" /tmp/whole.txt
sed -i 's/still(() => flushSync(() => setHeight(\(.*\))));$/still(() => setHeight(\1));/' src/screens/Panel.tsx; sed -i '/import { flushSync }/d' src/screens/Panel.tsx
if grep -q flushSync src/screens/Panel.tsx; then echo "THE REPAIR IS STILL THERE"; exit 6; fi
grep -n "setHeight(Math" src/screens/Panel.tsx
plays WITHOUT 5
exit 0
