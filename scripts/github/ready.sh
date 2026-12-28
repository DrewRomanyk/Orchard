#!/usr/bin/env bash
# Makes one of GitHub's own computers ready for a part of a check: the tools of mise.toml, and with `room` also what the closed
# room needs. Only for a computer that is thrown away after the job. It changes the whole system.
set -euo pipefail
[ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || { echo "Only a computer that GitHub throws away after the job may be changed like this."; exit 1; }
version=2026.10.25
case $(uname -s)-$(uname -m) in
  Linux-x86_64) kind=linux-x64 sum=5d362ecc578dc7c146679b841dda949d6472cbf86ff5635db7afdca1b6b3fd87 ;;
  Darwin-arm64) kind=macos-arm64 sum=8a3ef00765b009278197aba627ac00d6e9c63f6aeb04d4f4b2cfe0e59ddc2fd6 ;;
  *) echo "Nobody wrote down the sum of mise for this computer."; exit 1 ;;
esac
if [ "${1:-}" = room ] && [ "$(uname -s)" = Linux ]; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq bubblewrap apparmor-profiles socat > /dev/null
  # The lines of docs/start-on-linux.md. Ubuntu lets no program build a sandbox without them.
  sudo install -m 644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
  for name in bwrap-userns-restrict unpriv_bwrap; do echo 'allow px /usr/bin/bwrap -> bwrap,' | sudo tee -a "/etc/apparmor.d/local/$name" > /dev/null; done
  sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
fi
bin=$HOME/.local/bin
mkdir -p "$bin"
curl -fsSL --retry 3 -o "$bin/mise" "https://github.com/jdx/mise/releases/download/v$version/mise-v$version-$kind"
echo "$sum  $bin/mise" | shasum -a 256 -c - > /dev/null
chmod +x "$bin/mise"
echo "$bin" >> "$GITHUB_PATH"
"$bin/mise" trust --quiet
"$bin/mise" install
