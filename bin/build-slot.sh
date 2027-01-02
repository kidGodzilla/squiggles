#!/bin/sh
# Build cap: several builds at once can drive load far past the core count. Squiggle shells find this first as xcodebuild,
# gradle and node (bin/builds). It takes one of a few slots, then execs the real tool, so the slot's pid is the run's:
# when the run dies the slot is free, with nothing to release. Past the wait it runs anyway; a cap must
# not turn into a hang. A race can let a third one in; that costs load, not correctness.
# Node: only full test suites and browser runs wait, every other node command starts at once. Not caught: Chrome
# started straight from a shell or Python, a script on stdin, a browser started by a file the script imports.
name=${0##*/}

# This script, or another checkout's copy of it: two on PATH that took each other for the real tool would loop forever.
ours() { [ "$1" -ef "$0" ] || [ "$(readlink "$1" 2>/dev/null)" = ../build-slot.sh ]; }

# Is this node command a full test suite (no files named, a folder, a pattern, more than 8 files) or a browser run?
browser() { case "$1" in *headless*|*playwright*|*puppeteer*) return 0;; esac; return 1; }
opens() { [ -f "$1" ] && grep -qE 'headless|playwright|puppeteer' "$1"; }
heavy() {
  suite=; files=0
  while [ $# -gt 0 ]; do
    a=$1; shift
    case "$a" in
      --test) suite=1;;
      --version|--help|-v|-h) return 1;;
      -e|--eval|-p|--print|-pe) browser "$1"; return;;
      -c|--check) [ -n "$suite" ] || return 1; [ $# -eq 0 ] || shift;;
      -r|--require|--import|--loader|--env-file|-t|--config|--project|--reporter|--test-name-pattern|--testNamePattern|--test-reporter|--test-reporter-destination|--test-concurrency|--test-timeout) [ $# -eq 0 ] || shift;;
      -*) ;;
      */.bin/tsx|*/tsx/dist/cli.*) ;;
      */.bin/playwright|*/playwright/cli.js|*/@playwright/test/cli.js) case "$1" in test|screenshot|pdf) return 0;; esac; return 1;;
      */.bin/vitest|*/vitest/vitest.mjs|*/.bin/jest|*/jest/bin/jest.js) suite=1;;
      *)
        if [ -z "$suite" ]; then # the script itself
          case "$a" in */node_modules/*|agents.mjs|*/agents.mjs|server.mjs|*/server.mjs) return 1;; *.js|*.mjs|*.cjs|*.ts|*.mts) opens "$a"; return;; esac
          return 1
        fi
        case "$a" in run|watch) continue;; list) return 1;; *\**) return 0;; esac
        if [ -d "$a" ] || opens "$a"; then return 0; fi
        files=$((files + 1));;
    esac
  done
  [ -n "$suite" ] && { [ "$files" -eq 0 ] || [ "$files" -gt 8 ]; }
}

if [ "$name" = node ]; then
  real=; old=$IFS; IFS=:; for p in $PATH; do [ -x "$p/node" ] && ! ours "$p/node" && { real=$p/node; break; }; done; IFS=$old
  [ -n "$real" ] || { echo "node: not found" >&2; exit 127; }
  # A run inside a run that has its turn doesn't wait for itself.
  if [ -n "$AGENTS_TURN" ] || ! heavy "$@"; then exec "$real" "$@"; fi
  slots=${AGENTS_RUN_SLOTS:-2}; wait=${AGENTS_RUN_WAIT:-900}; poll=${AGENTS_RUN_POLL:-3}; dir=${AGENTS_RUN_DIR:-/tmp/agents-run-slots}; max=${AGENTS_RUN_MAX:-30}
  busy="waiting for a turn ($slots test suites or browser runs already going on this machine). This can outlast your command's time limit: run it in the background"
  AGENTS_TURN=$$; export AGENTS_TURN
  renice 15 $$ >/dev/null 2>&1
else
  rest=; old=$IFS; IFS=:; for p in $PATH; do ours "$p/$name" || rest=${rest:+$rest:}$p; done; IFS=$old
  PATH=$rest; export PATH
  real=$(command -v "$name") || { echo "$name: not found" >&2; exit 127; }
  for a in "$@"; do case "$a" in -version|--version|-v|-help|--help|-usage|-list|-show*|-find*|-license|--status|--stop) exec "$real" "$@";; esac; done
  slots=${AGENTS_BUILD_SLOTS:-2}; wait=${AGENTS_BUILD_WAIT:-900}; poll=${AGENTS_BUILD_POLL:-5}; dir=${AGENTS_BUILD_DIR:-/tmp/agents-build-slots}; max=
  busy="waiting for a build slot ($slots builds already running on this machine)"
fi

mkdir -p "$dir" 2>/dev/null
# The folder belongs to the first account that built here. Another account on this Mac keeps its own, or it would wait for a slot it can never write.
[ -w "$dir" ] || { dir=$dir-$(id -u); mkdir -p "$dir" 2>/dev/null; }
# A slot is free when its run is gone, or (node) has held it past $max minutes: a server left running must not keep a place.
free() { ! kill -0 "$1" 2>/dev/null || { [ -n "$max" ] && [ -n "$(find "$2" -mmin "+$max" 2>/dev/null)" ]; }; }
take() {
  i=1
  while [ "$i" -le "$slots" ]; do
    ln -s "$$" "$dir/$i" 2>/dev/null && return 0 # one atomic step: the slot and its pid
    p=$(readlink "$dir/$i" 2>/dev/null)
    if [ -n "$p" ] && free "$p" "$dir/$i"; then rm -f "$dir/$i"; ln -s "$$" "$dir/$i" 2>/dev/null && return 0; fi
    i=$((i + 1))
  done
  return 1
}
start=$(date +%s); said=
until take; do
  [ -n "$said" ] || { echo "$name: $busy" >&2; said=1; }
  if [ $(($(date +%s) - start)) -ge "$wait" ]; then echo "$name: waited ${wait}s, running without a slot" >&2; break; fi
  sleep "$poll"
done
exec "$real" "$@"
