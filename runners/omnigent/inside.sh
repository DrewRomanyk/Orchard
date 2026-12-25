#!/bin/sh
# The first program in the closed room of a run: Omnigent's host, which starts Codex there.
# $1 is Omnigent's folder, $2 the one with Codex, $3 the address of the shared server.
set -eu
# The first one is Orchard's and starts the second. The plugin's home.mjs says why.
export PATH="$HOME/bin:$2:/usr/bin:/bin"
# Codex's sandbox keeps the agent's commands from the two sign-ins in this folder and from every server,
# and nothing else does. So here it has to start, and to keep these from them. If not, nothing starts.
in_the_sandbox() { codex sandbox -- "$@"; }
way=${HTTPS_PROXY:-$3} way=${way#*://}
connect="exec 3<> /dev/tcp/${way%:*}/${way##*:}"
holds() {
  in_the_sandbox /bin/bash -c true || return 1
  for secret in "$HOME/host" "$HOME/.omnigent/auth_tokens.json" "$HOME/.codex/auth.json"; do
    # It is there to be read, but not from in there.
    [ -r "$secret" ] || return 1
    if in_the_sandbox /usr/bin/head -c 1 "$secret"; then return 1; fi
  done
  if in_the_sandbox /bin/bash -c "$connect"; then return 1; fi
}
if ! /bin/bash -c "$connect" 2> /dev/null; then
  echo "Nothing answers where this room has its way out." >&2
  exit 1
fi
if ! holds > /dev/null 2>&1; then
  : > "$HOME/sandbox-is-open"
  exit 1
fi
# Codex runs what a person writes behind `!` in a login shell, and the plugin's profile ends that. Codex
# takes the owner's shell if it is one of these three, and else one that it finds. So each has to end.
refuse() {
  its=$(getent passwd "$(id -u)" | cut -d: -f7)
  case ${its##*/} in
    bash | zsh | sh) ;;
    pwsh* | powershell*) return 1 ;;
    *) its= ;;
  esac
  for shell in $its bash zsh sh; do
    command -v "$shell" || continue
    ended=0
    "$shell" -lc true < /dev/null || ended=$?
    [ "$ended" = 77 ] || return 1
  done
}
if ! refuse > /dev/null 2>&1; then
  : > "$HOME/shell-is-open"
  exit 1
fi
# A host of its own for each run, so that the plugin finds just this room at the server.
OMNIGENT_HOST_ID=$(cat "$HOME/host")
export OMNIGENT_HOST_ID OMNIGENT_HOST_NAME="orchard-$(printf %.8s "$OMNIGENT_HOST_ID")"
export OMNIGENT_DISABLE_TELEMETRY=1 OMNIGENT_NO_UPDATE_CHECK=1
# One agent for each run. Without these Omnigent offers it tools to start and call others.
export OMNIGENT_FEATURES=-session_orchestration,-sibling_sessions,-scripted_sessions,-peer_session_messaging,-automations,-workflows,-user_inbox,-session_loops
# What Omnigent starts for Codex gets only the variables that are named here.
export OMNIGENT_RUNNER_ENV_PASSTHROUGH=HTTPS_PROXY,NO_PROXY
# After an hour without a word Omnigent would end Codex. A question to the owner can take longer.
export OMNIGENT_HARNESS_IDLE_TIMEOUT_S=0 OMNIGENT_NATIVE_PANE_IDLE_TIMEOUT_S=0
exec "$1/bin/python" "$1/bin/omnigent" host --server "$3" --no-open --non-interactive
