// Flags for the server's git calls on repos and worktrees (board, branches). A worktree is a folder a jailed turn
// writes: never open a bare repo planted there and never run core.fsmonitor. Hooks stay on: merges and worktree adds
// keep the repo's own hooks, which the jail locks. commit-guard.mjs keeps its own copy (it runs as a standalone hook).
export const NO_BARE = ['-c', 'safe.bareRepository=explicit', '-c', 'core.fsmonitor=false'];
