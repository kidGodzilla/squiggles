# Sourced before every squiggle Bash command (CLAUDE_ENV_FILE). A login shell runs `brew shellenv`, which puts
# Homebrew's Node first; squiggles use nvm's Node instead: the nearest .nvmrc (this folder or a parent) if installed,
# else the newest of its major when that patch isn't (.nvmrc 24.22.1 with only 24.24.0), else nvm's default.
# Braces also silence zsh's "no matches found".
__sq_pick() { { ls -d "$HOME/.nvm/versions/node/v${1#v}"*; } 2>/dev/null | sort -V | tail -1; }
__sq_rc=$(d=$PWD; while [ -n "$d" ] && [ ! -f "$d/.nvmrc" ]; do d=${d%/*}; done; [ -n "$d" ] && tr -d '[:space:]' < "$d/.nvmrc")
__sq_node=$( { [ -n "$__sq_rc" ] && { __sq_pick "$__sq_rc" | grep . || __sq_pick "$(v=${__sq_rc#v}; echo "${v%%.*}.")"; }; } || true)
[ -n "$__sq_node" ] || __sq_node=$(__sq_pick "$(cat "$HOME/.nvm/alias/default" 2>/dev/null)")
[ -x "$__sq_node/bin/node" ] && export PATH="$__sq_node/bin:$PATH"
unset __sq_node __sq_rc; unset -f __sq_pick
# Builds go through the cap (bin/builds). Again here because a login shell reorders the PATH the server gave.
[ -n "$AGENTS_BUILDS" ] && export PATH="$AGENTS_BUILDS:$PATH"
