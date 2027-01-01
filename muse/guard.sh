#!/bin/sh
# Muse PreToolUse hook, set per run by muse/hooks.mjs. Any failure refuses, even node failing to start.
# The CPU and wall limits, and the committed guard when the working one is broken, are bin/guard-run.sh's.
sh "$(dirname "$0")/../bin/guard-run.sh" "$(dirname "$0")/guard.mjs"; c=$?
[ "$c" -eq 0 ] && exit 0
[ "$c" -eq 2 ] || echo "fence guard failed (exit $c): refused" >&2
exit 2
