#!/bin/sh
# First on a jailed squiggle's PATH (Pi, Cursor) as swift and xcodebuild. macOS won't apply a sandbox inside another,
# so Swift package builds fail there ("sandbox_apply: Operation not permitted"). These skip SwiftPM's and Xcode's own
# package sandbox; the room's jail still holds. Anything else passes through to the next one on PATH.
name=${0##*/}
here=$(cd "$(dirname "$0")" && pwd -P)
PATH=$(printf '%s\n' "$PATH" | tr : '\n' | while IFS= read -r d; do [ -n "$d" ] && [ "$(cd "$d" 2>/dev/null && pwd -P)" != "$here" ] && printf '%s:' "$d"; done)
export PATH="${PATH%:}"
case "$name" in
  swift) case "$1" in build|test|run|package) sub=$1; shift; exec swift "$sub" --disable-sandbox "$@";; esac;;
  xcodebuild) exec xcodebuild -IDEPackageSupportDisableManifestSandbox=YES -IDEPackageSupportDisablePluginExecutionSandbox=YES "$@";;
esac
exec "$name" "$@"
