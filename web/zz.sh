#!/bin/bash
[ "$(uname -s) $(id -un)" = "Linux runner" ] || { echo "Only on a computer that GitHub throws away"; exit 9; }
export PLAYWRIGHT_BROWSERS_PATH=0
playwright install --with-deps webkit > /tmp/webkit.txt 2>&1 || { tail -20 /tmp/webkit.txt; exit 8; }
says() { grep -E "^ +[0-9]+ (passed|failed|flaky|skipped|did not run)|✘|Error:|Expected|Received|waiting for" | sed "s/^/$1 | /"; }
plays() {
  vite build > /tmp/build.txt 2>&1 || { tail /tmp/build.txt; exit 7; }
  playwright test tests/browser/own-words.spec.ts -g "letters stay while the page draws news" --repeat-each="$2" --reporter=list 2>&1 | says "$1 CHROME"
  playwright test --config zz.config.ts tests/browser/own-words.spec.ts -g "letters stay while the page draws news" --repeat-each="$2" --reporter=list 2>&1 | says "$1 SAFARI"
}
plays WITH 10
cp src/ui/typed.ts /tmp/typed.ts
sed -i '/setSelectionRange/d' src/ui/typed.ts; cmp -s src/ui/typed.ts /tmp/typed.ts && exit 6; plays "WITHOUT ITS PLACE" 2
cp /tmp/typed.ts src/ui/typed.ts
sed -i 's/write(field, was.value);/field.value = was.value;/' src/ui/typed.ts; cmp -s src/ui/typed.ts /tmp/typed.ts && exit 6; plays "THROUGH REACT" 2
cp /tmp/typed.ts src/ui/typed.ts
sed -i '/^keepTyped();/d; /import { keepTyped }/d' src/main.tsx; grep -q keepTyped src/main.tsx && exit 6; plays WITHOUT 3
exit 0
