#!/bin/sh
# The first program in the closed room of a run: Omnigent's host, which starts Codex there.
# $1 is Omnigent's folder, $2 the one with Codex, $3 the address of the shared server.
set -eu
# The first one is Orchard's and starts the second. The plugin's home.mjs says why.
export PATH="$HOME/bin:$2:/usr/bin:/bin"
# Codex's sandbox keeps the agent's commands from the access to Omnigent in this folder, and nothing
# else does. So it has to start here, and to keep a file here from them. If not, nothing starts.
in_the_sandbox() { "$2/codex" sandbox -P orchard -- "$1" "$3"; }
if ! in_the_sandbox /bin/true "$2" "" || in_the_sandbox /bin/cat "$2" "$HOME/host" > /dev/null 2>&1; then
  : > "$HOME/open"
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
