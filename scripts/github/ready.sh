#!/usr/bin/env bash
# Makes one of GitHub's own computers ready for a part of a check: the tools of mise.toml, and with `room` also what the closed
# room needs, and with `room service` a systemd of its own for whoever runs the tests. Only for a computer that is thrown away after the
# job. It changes the whole system.
set -euo pipefail
[ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || { echo "Only a computer that GitHub throws away after the job may be changed like this."; exit 1; }
version=2026.10.25
[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || { echo "Nobody wrote down the sum of mise for this computer."; exit 1; }
# Now and then such a computer reaches nothing for a while. mise tries again for 5 seconds only, and a part that has no tools makes
# a whole run of `main` worth nothing. So whatever is downloaded here gets two minutes more.
patiently() {
  local pause
  for pause in 5 15 40 60; do
    "$@" && return
    echo "That failed, so it runs once more in $pause seconds: $1" >&2
    sleep "$pause"
  done
  "$@"
}
kind=linux-x64 sum=5d362ecc578dc7c146679b841dda949d6472cbf86ff5635db7afdca1b6b3fd87
if [ "${1:-}" = room ]; then
  # By itself it ends well without a network, and only warns.
  patiently sudo apt-get -o APT::Update::Error-Mode=any update -qq
  patiently sudo apt-get install -y -qq bubblewrap socat tmux > /dev/null
  # Ubuntu lets no program do much in a namespace of its own, and these tests need it as on a Linux without that limit. Its narrower
  # way, in docs/start-on-linux.md, is not enough for the tests that play a network. An owner never needs this and should not do it.
  sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0
  # Nobody here needs these 8 GB, and tests and their programs do.
  sudo rm -rf /usr/share/dotnet /opt/hostedtoolcache/CodeQL
fi
bin=$HOME/.local/bin
mkdir -p "$bin"
patiently curl -fsSL --connect-timeout 10 --max-time 60 -o "$bin/mise" "https://github.com/jdx/mise/releases/download/v$version/mise-v$version-$kind"
echo "$sum  $bin/mise" | shasum -a 256 -c - > /dev/null
chmod +x "$bin/mise"
echo "$bin" >> "$GITHUB_PATH"
"$bin/mise" trust --quiet
patiently "$bin/mise" install
# Only mise asks GitHub something.
unset GITHUB_TOKEN
if [ "${1:-}" = room ]; then
  # Two programs of tests run the real Codex against a played model. Without it they say "Not tried". It may not stand beside Node,
  # where the journeys want no agent. npm ends well without the program for this system, so only a Codex that answers counts.
  codex() {
    rm -rf "$HOME/.local/share/codex" && "$bin/mise" exec -- npm install --global --prefix "$HOME/.local/share/codex" --silent --ignore-scripts @openai/codex@0.179.0 \
      && "$bin/mise" exec -- "$HOME/.local/share/codex/bin/codex" --version > /dev/null
  }
  patiently codex
  ln -s "$HOME/.local/share/codex/bin/codex" "$bin/codex"
  # A test builds with packages that were downloaded before.
  patiently "$bin/mise" exec -- cargo fetch --quiet --locked
fi
if [ "${2:-}" = service ]; then
  # The systemd that somebody who signed in has. The tests of Orchard as a service make units there.
  sudo loginctl enable-linger "$USER"
  XDG_RUNTIME_DIR=/run/user/$(id -u)
  export XDG_RUNTIME_DIR
  timeout 30 sh -c 'until systemctl --user show-environment > /dev/null 2>&1; do sleep 1; done' || echo "No systemd runs for $USER after 30 seconds."
  echo "XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR" >> "$GITHUB_ENV"
fi
