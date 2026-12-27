#!/bin/bash
# The runner starts this before each job, and before any code of the repository is fetched or run. runner.sh puts a copy of it beside the runner,
# so what a branch changes here counts only once somebody installs it.
#
# A step with `if: always()` runs also after this failed. So whoever is refused loses the process that would run its
# steps, and a repository that everybody can read also loses the runner.
set -uo pipefail
allowed=DrewRomanyk/Orchard
service=orchard-checks.service
home=$HOME/.local/share/orchard-checks

refuse() {
  echo "Refused: $1"
  # So that the line above still reaches GitHub.
  sleep "${ORCHARD_REFUSE_AFTER:-3}"
  [ -z "${2:-}" ] || systemctl --user disable --now --no-block "$service"
  local pid=$PPID
  while [ "${pid:-0}" -gt 1 ]; do
    if [ "$(cat "/proc/$pid/comm")" = Runner.Worker ]; then kill -KILL "$pid"; break; fi
    pid=$(sed -n 's/^PPid:\t//p' "/proc/$pid/status")
  done
  exit 1
}

[ "${GITHUB_REPOSITORY:-}" = "$allowed" ] || refuse "this runner only works for $allowed."
# What GitHub says about the event. Nothing of it is ever a part of a command.
says=$(jq -r --arg allowed "$allowed" '
  if .repository.full_name != $allowed then "the event is of another repository."
  elif .repository.private != true then "public"
  elif (.pull_request // null) != null and .pull_request.head.repo.full_name != $allowed then "the pull request comes from a fork."
  else "fine" end' "${GITHUB_EVENT_PATH:-/nowhere}" 2>/dev/null) || says="nobody can read what started this job."
[ "$says" != public ] || refuse "$allowed is public. The runner stops, and starts no more by itself." stop
[ "$says" = fine ] || refuse "$says"
case ${GITHUB_EVENT_NAME:-} in pull_request|push) ;; *) refuse "it only works for a push and a pull request." ;; esac

# The event can be older than a change of the setting. So this asks without signing in, and only a private one is not there.
code=
for _ in 1 2 3; do
  code=$(curl -q -s -o /dev/null -m 20 -w '%{http_code}' "https://github.com/$allowed")
  case $code in 200|404) break ;; esac
  sleep "${ORCHARD_REFUSE_AFTER:-3}"
done
[ "$code" != 200 ] || refuse "$allowed is public. The runner stops, and starts no more by itself." stop
[ "$code" = 404 ] || refuse "nobody can tell whether $allowed is still private: GitHub answers $code."

# As in scripts/light. Whatever is no number is refused too.
read -r used free < <(df --output=used,avail -BG / | tail -1 | tr -d G)
if ! { [ "$used" -le "${LIGHT_MOST_USED:-300}" ] && [ "$free" -ge "${LIGHT_LEAST_FREE:-25}" ]; } 2>/dev/null; then
  refuse "the disk has $used GB used and $free GB free. Allowed are 300 GB used at most and 25 GB free at least."
fi

# What a job left that was cut, and what the runner writes about itself.
for left in "${ORCHARD_LEFT_IN:-/tmp}"/orchard-from-github-*; do
  [ -d "$left" ] && [ ! -L "$left" ] || continue
  # Tests leave folders that nobody may open. Only folders, because a file can have a second name elsewhere.
  find "$left" -type d ! -perm -700 -exec chmod u+rwx {} \;
  rm -rf "$left"
done
[ ! -d "$home/runner/_diag" ] || find "$home/runner/_diag" -type f -mtime +7 -delete
echo "Allowed: $allowed is private, and the disk has $free GB free."
