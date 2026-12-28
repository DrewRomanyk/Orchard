#!/bin/bash
# Puts GitHub's runner on this computer, for this repository alone and without root. docs/decisions/005-join.md says what it may do.
#
#   scripts/github/runner.sh install    also brings a new version of the service and of before-job.sh, and ends a check that runs
#   scripts/github/runner.sh remove     stops it, signs it off at GitHub and deletes its folder
#   scripts/github/runner.sh name <name>        gives the runner of this computer another name at GitHub, which each log shows. It ends a check that
#                                       runs, keeps what is built and needs a sign-in here
#   scripts/github/runner.sh let <login>...     only these people start something here from now on, and then the repository may be public. The
#                                       owner decides that. Without a name nobody is on the list, and a public repository stops the runner.
#   scripts/github/runner.sh whole <computer>   lets that one check next from now on, and no other. This works from any computer with a sign-in
#
# Without a sign-in to GitHub on this computer, after either word: --token-from-input. Then a computer that has one asks
# for the token, which is good for an hour and for nothing but this, and gives it to the input:
#
#   gh api -X POST repos/<repository>/actions/runners/registration-token --jq .token | ssh <computer> <folder>/scripts/github/runner.sh install --token-from-input
#
# For `remove` that is remove-token. All runners have the label orchard-quick, so whichever is free takes the next pull request, and
# one of them has orchard-whole too, for main. A check that runs goes on where it is. Each needs a name of its own at GitHub, which
# is the one of its computer until `name` gives it another.
#
# To stop it for now: systemctl --user disable --now orchard-checks. To go on: systemctl --user enable --now orchard-checks
set -euo pipefail
repository=DrewRomanyk/Orchard
label=orchard-quick
whole=orchard-whole
# From the release at https://github.com/actions/runner/releases, which names the sum. Later the runner renews itself,
# because GitHub gives an old one no more work.
version=2.339.1
sum=54f810059f43463d2caf9d57fec2fc04fab8f57fd207c6d77be57ff7f07ba11f
here=$(cd "$(dirname "$0")" && pwd)
home=$HOME/.local/share/orchard-checks
units=$HOME/.config/systemd/user

# Straight from GitHub into the one program that needs it, so that no list of processes and no file has it.
token() {
  if [ -z "$given" ]; then gh api -X POST "repos/$repository/actions/runners/$1-token" --jq .token; else printf %s "$given"; fi
}
# Whoever is not signed in finds a private repository as little as one that is not there, as in before-job.sh.
is_private() {
  if [ -z "$given" ]; then [ "$(gh api "repos/$repository" --jq .private)" = true ]
  else [ "$(curl -q -s -o /dev/null -m 20 -w '%{http_code}' "https://github.com/$repository")" = 404 ]; fi
}

# The name is $1.
sign_on() {
  (cd "$home/runner" && ACTIONS_RUNNER_INPUT_TOKEN=$(token registration) ./config.sh --unattended --url "https://github.com/$repository" \
    --name "$1" --no-default-labels --labels "$label" --work "$home/work")
}

given=
if [ "${1:-}" = name ]; then
  [[ ${2:-} =~ ^[a-z0-9-]+$ ]] || { echo "Name the runner with small letters, digits and hyphens." >&2; exit 2; }
  runners=$(gh api "repos/$repository/actions/runners?per_page=100" --jq '.runners[].name')
  ! grep -qx "$2" <<< "$runners" || { echo "There is a runner $2 already." >&2; exit 2; }
  systemctl --user stop orchard-checks
  # Whatever goes wrong here, the runner starts again if GitHub still or again knows it.
  trap '[ ! -f "$home/runner/.runner" ] || systemctl --user start orchard-checks' EXIT
  [ ! -f "$home/runner/.runner" ] || (cd "$home/runner" && ACTIONS_RUNNER_INPUT_TOKEN=$(token remove) ./config.sh remove)
  sign_on "$2"
  echo "It has only the label $label now. If it checked main before: scripts/github/runner.sh whole $2"
  exit 0
fi
if [ "${1:-}" = whole ]; then
  runners=$(gh api "repos/$repository/actions/runners?per_page=100" --jq '.runners[] | "\(.id) \(.name)"')
  id=$(awk -v name="${2:-}" '$2 == name { print $1 }' <<< "$runners")
  [ -n "$id" ] || { printf 'Name the computer that shall check next, one of these:\n%s\n' "$(cut -d" " -f2 <<< "$runners")" >&2; exit 2; }
  # First the new one, so that main always has a computer.
  gh api -X POST "repos/$repository/actions/runners/$id/labels" --silent -f "labels[]=$whole"
  for other in $(cut -d" " -f1 <<< "$runners"); do
    [ "$other" != "$id" ] || continue
    if gh api "repos/$repository/actions/runners/$other/labels" --jq '.labels[].name' | grep -qx "$whole"; then gh api -X DELETE "repos/$repository/actions/runners/$other/labels/$whole" --silent; fi
  done
  exit 0
fi
if [ "${1:-}" = let ]; then
  shift
  rm -f "$home/refused"
  [ $# -gt 0 ] || { rm -f "$home/may-start"; echo "Nobody is on the list. A public repository stops this runner."; exit 0; }
  mkdir -p "$home"
  people=
  for login; do
    [[ $login =~ ^[A-Za-z0-9-]+$ ]] || { echo "Nobody at GitHub can have the name $login." >&2; exit 2; }
    # Everybody can read the number, so this needs no sign-in.
    one=$(curl -q -fsS -m 20 "https://api.github.com/users/$login" | jq -er 'select(.type == "User") | "\(.id) \(.login)"') || { echo "GitHub names no person $login. The list stays as it was." >&2; exit 1; }
    people+=$one$'\n'
  done
  # In one step, so that no job reads half of it.
  printf %s "$people" > "$home/may-start.new"
  mv "$home/may-start.new" "$home/may-start"
  printf 'Only these start something here:\n%s' "$people"
  exit 0
fi
case ${2:-} in
"") ;;
--token-from-input)
  IFS= read -r given || true
  [[ $given =~ ^[A-Za-z0-9_-]+$ ]] || { echo "The input has no token." >&2; exit 1; }
  ;;
*) set -- ;;
esac

case ${1:-} in
install)
  [ -f "$home/may-start" ] || is_private || { echo "Nobody can tell that $repository is private, and no list says who may start something, so no runner belongs here." >&2; exit 1; }
  mkdir -p "$home/runner" "$units"
  if [ ! -x "$home/runner/run.sh" ]; then
    file=$(mktemp)
    trap 'rm -f "$file"' EXIT
    curl -fsSL -o "$file" "https://github.com/actions/runner/releases/download/v$version/actions-runner-linux-x64-$version.tar.gz"
    echo "$sum  $file" | sha256sum --check --quiet
    tar -xzf "$file" -C "$home/runner"
  fi
  install -m 755 "$here/before-job.sh" "$home/before-job.sh"
  install -m 644 "$here/orchard-checks.service" "$units/orchard-checks.service"
  [ -f "$home/runner/.runner" ] || sign_on "$(uname -n)"
  systemctl --user daemon-reload
  systemctl --user enable orchard-checks
  systemctl --user restart orchard-checks
  [ "$(loginctl show-user "$USER" -p Linger --value)" = yes ] || echo "It only runs while you are signed in here. To change that, once: sudo loginctl enable-linger $USER"
  ;;
remove)
  systemctl --user disable --now orchard-checks || true
  if [ -f "$home/runner/.runner" ]; then (cd "$home/runner" && ACTIONS_RUNNER_INPUT_TOKEN=$(token remove) ./config.sh remove); fi
  rm -rf "$home" "$units/orchard-checks.service"
  systemctl --user daemon-reload
  ;;
*)
  echo "Usage: scripts/github/runner.sh install | remove [--token-from-input], let [<login>...], name <name>, or whole <computer>" >&2
  exit 2
  ;;
esac
