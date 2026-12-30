#!/bin/bash
# The runner starts this before each job, and before any code of the repository is fetched or run. runner.sh puts a copy of it beside the runner,
# so what a branch changes here counts only once somebody installs it.
#
# A step with `if: always()` runs also after this failed. So whoever is refused loses the process that would run its
# steps. A repository that everybody can read also loses the runner: at once, or at the second time where a list says who may start something. A job
# from before the opening does not count there.
#
# The runner starts this with `bash -e`. Then any command that fails would end it at once, and GitHub would run such a step all the same. So nothing
# but the last line allows a job, and however else this ends, the job ends too. Only SIGKILL leaves no time for that.
set +e -uo pipefail
isAllowed=
end() {
  [ -z "$isAllowed" ] || return 0
  # The runner starts this itself, so whoever started this is the worker that would run the steps, whatever its name is. It is systemd only if that one
  # is gone already. Nothing else decides here, because a program or a free file can be missing. If you try this by hand, it ends your shell.
  local name=
  read -r name < "/proc/$PPID/comm"
  [ "$name" = systemd ] || [ "$PPID" -le 1 ] || kill -KILL "$PPID"
}
trap end EXIT
allowed=Zulbi-Labs/Orchard
service=orchard-checks.service
home=$HOME/.local/share/orchard-checks
# The branch that every change merges into, as in scripts/trunk.mjs. A push of any other runs nothing where the list below is, and a whole run
# that somebody asks for or that begins at night runs nothing from any other. The workflow itself comes from the branch that it is started for.
# No workflow asks for a push any more. It stays allowed, so that this can be installed before or after the workflow that changed that.
trunk=main
# Who may start something here, each in a line with the number and the name at GitHub. runner.sh writes it. While it is not there, a public
# repository gets nothing at all, and stops the runner.
may=$home/may-start

refuse() {
  echo "Refused: $1"
  # So that the line above still reaches GitHub.
  sleep "${ORCHARD_REFUSE_AFTER:-3}"
  [ -z "${2:-}" ] || systemctl --user disable --now --no-block "$service"
  exit 1
}

# The event can be older than a change of the setting. So this asks without signing in, and only a private one is not there.
ask_github() {
  code=
  for _ in 1 2 3; do
    code=$(curl -q -s -o /dev/null -m 20 -w '%{http_code}' "https://github.com/$allowed")
    case $code in 200|404) break ;; esac
    sleep "${ORCHARD_REFUSE_AFTER:-3}"
  done
}

[ "${GITHUB_REPOSITORY:-}" = "$allowed" ] || refuse "this runner only works for $allowed."
if [ -e "$may" ] || [ -L "$may" ]; then
  # Then the repository may be public, and only these people start anything here. While it is public they start only pushes and whole runs, because a pull request can be
  # of anybody, and GitHub's own computers shall check it. Whoever wrote the event is GitHub, and a workflow cannot set these
  # variables. The number counts too, because somebody else can take a name that was given up. A rerun keeps the first person and names the second one.
  says=$(jq -r --rawfile may "$may" --arg allowed "$allowed" --arg trunk "$trunk" --arg kind "${GITHUB_EVENT_NAME:-}" --arg ref "${GITHUB_REF:-}" \
    --arg actor "${GITHUB_ACTOR_ID:-} ${GITHUB_ACTOR:-}" --arg again "${GITHUB_TRIGGERING_ACTOR:-}" '
    ($may | split("\n") | map(select(. != "") | ascii_downcase)) as $people
    | def known: ascii_downcase | IN($people[]);
    if any($people[]; test("^[1-9][0-9]* [a-z0-9-]+$") | not) then "nobody can read who may start something here."
    elif .repository.full_name != $allowed or (.repository.id | type) != "number" then "the event is of another repository."
    elif $kind == "push" and (.ref != "refs/heads/" + $trunk or .deleted != false) then "of what is pushed, only \($trunk) runs here."
    elif $kind == "pull_request" and (.pull_request.head.repo.id != .repository.id or .pull_request.head.repo.full_name != $allowed) then "the pull request comes from a fork."
    elif $kind == "pull_request" and .repository.private != true then "\($allowed) is public, and then a pull request never runs here."
    elif ($kind | IN("schedule", "workflow_dispatch")) and $ref != "refs/heads/" + $trunk or $kind == "workflow_dispatch" and .ref != "refs/heads/" + $trunk then "a whole run starts only from \($trunk)."
    elif ($kind | IN("push", "pull_request", "schedule", "workflow_dispatch") | not) then "it only works for a push, a pull request and a whole run."
    # Nobody sends what begins at night, so GitHub may name no sender there. It names an actor all the same.
    elif (($kind == "schedule" and .sender == null | not) and ("\(.sender.id) \(.sender.login)" | known | not)) or ($actor | known | not) then "whoever started this may start nothing here."
    elif ($again | ascii_downcase | IN($people[] | split(" ")[1]) | not) then "whoever started this again may start nothing here."
    else "fine" end' "${GITHUB_EVENT_PATH:-/nowhere}" 2>/dev/null) && [ -n "$says" ] || says="nobody can read what started this job."
  if [ "$says" != fine ]; then
    # A second time somebody tries on purpose, or GitHub lets through what it should not. Then nothing runs until a person looked.
    [ "$(jq -r .repository.private "${GITHUB_EVENT_PATH:-/nowhere}" 2>/dev/null)" != true ] || refuse "$says"
    [ ! -e "$home/refused" ] || refuse "$says It is the second time, so the runner stops, and starts no more by itself." stop
    : > "$home/refused" || refuse "$says Nobody can write that down, so the runner stops, and starts no more by itself." stop
    refuse "$says The next time the runner stops."
  fi
  # A pull request can wait, or start again, from before the opening. That can happen without anybody trying something, so it is not counted.
  if [ "$GITHUB_EVENT_NAME" = pull_request ]; then
    ask_github
    [ "$code" != 200 ] || refuse "$allowed is public by now, and then a pull request never runs here."
    [ "$code" = 404 ] || refuse "nobody can tell whether $allowed is still private: GitHub answers $code."
  fi
  is="$allowed, and whoever started this may do so"
else
  # What GitHub says about the event. Nothing of it is ever a part of a command.
  says=$(jq -r --arg allowed "$allowed" '
    if .repository.full_name != $allowed then "the event is of another repository."
    elif .repository.private != true then "public"
    elif (.pull_request // null) != null and .pull_request.head.repo.full_name != $allowed then "the pull request comes from a fork."
    else "fine" end' "${GITHUB_EVENT_PATH:-/nowhere}" 2>/dev/null) || says="nobody can read what started this job."
  [ "$says" != public ] || refuse "$allowed is public. The runner stops, and starts no more by itself." stop
  [ "$says" = fine ] || refuse "$says"
  case ${GITHUB_EVENT_NAME:-} in
    pull_request|push) ;;
    schedule|workflow_dispatch) [ "${GITHUB_REF:-}" = "refs/heads/$trunk" ] || refuse "a whole run starts only from $trunk." ;;
    *) refuse "it only works for a push, a pull request and a whole run." ;;
  esac

  ask_github
  [ "$code" != 200 ] || refuse "$allowed is public. The runner stops, and starts no more by itself." stop
  [ "$code" = 404 ] || refuse "nobody can tell whether $allowed is still private: GitHub answers $code."
  is="$allowed is private"
fi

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
echo "Allowed: $is. The disk has $free GB free."
isAllowed=yes
exit 0
