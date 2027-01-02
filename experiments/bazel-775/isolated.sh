#!/bin/bash
set -euo pipefail
list=$("$1" --list --format terse | sed -n 's/: test$//p')
scan=review_requests::repair::tests::every_use_of_a_repair_names_its_authority
case $2 in
  scan) list=$(grep -Fx "$scan" <<< "$list");;
  rest) list=$(grep -Fvx "$scan" <<< "$list");;
esac
test -n "$list"
echo "$list" | xargs -P4 -n1 "$1" --exact
