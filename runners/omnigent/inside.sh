#!/bin/sh
# The first program in the closed room of a run: Omnigent's host, which starts Codex there.
# $1 is Omnigent's folder, $2 the one with Codex, $3 the address of the shared server.
set -eu
export PATH="$2:/usr/bin:/bin"
export OMNIGENT_DISABLE_TELEMETRY=1 OMNIGENT_NO_UPDATE_CHECK=1
# What Omnigent starts for Codex gets only the variables that are named here.
export OMNIGENT_RUNNER_ENV_PASSTHROUGH=HTTPS_PROXY,NO_PROXY
# After an hour without a word Omnigent would end Codex. A question to the owner can take longer.
export OMNIGENT_HARNESS_IDLE_TIMEOUT_S=0 OMNIGENT_NATIVE_PANE_IDLE_TIMEOUT_S=0
exec "$1/bin/python" "$1/bin/omnigent" host --server "$3" --no-open --non-interactive
