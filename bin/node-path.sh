#!/bin/sh
# Prints a Node that starts, or nothing. The server hands squiggles its own path in AGENTS_NODE, which names a version
# folder: a Homebrew upgrade deletes it, or breaks its libraries, under a running server. Then Homebrew's links answer.
# Fixed paths only, never PATH. Each try gets 2 s, so a Node that hangs can't outlast a hook's timeout.
for f in "$AGENTS_NODE" /opt/homebrew/bin/node /usr/local/bin/node; do
  [ -n "$f" ] && [ -f "$f" ] && [ -x "$f" ] || continue
  if [ -x /usr/bin/perl ]; then v="$(/usr/bin/perl -e 'alarm 2; exec @ARGV' "$f" -p '"node" + "-ok"' 2>/dev/null </dev/null)"; else v="$("$f" -p '"node" + "-ok"' 2>/dev/null </dev/null)"; fi
  [ "$v" = node-ok ] && { printf '%s\n' "$f"; exit 0; }
done
exit 1
