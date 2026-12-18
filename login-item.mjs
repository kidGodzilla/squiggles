// The server's login item. launchd reads the plist only when the item is loaded, so a restart that just exits comes
// back on the old definition. When the installed plist is newer than this process, the restart loads the item afresh.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const LABEL = 'local.squiggles.server';
export const plistOf = (label = LABEL) => path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
export function plistChanged(since, file = plistOf()) { try { return fs.statSync(file).mtimeMs > since; } catch { return false; } }

// Unloading ends this process, so a detached shell does both halves. Loading is refused while the old item closes, hence
// the retries. If unloading fails the item is still loaded, and KeepAlive brings the server back.
const RELOAD = 'launchctl bootout "$1/$2"; n=0; until launchctl bootstrap "$1" "$3" 2>/dev/null; do n=$((n+1)); [ $n -ge "$4" ] && exit 1; sleep 1; done';
export function reloadItem(label = LABEL, file = plistOf(label), { tries = 60, env = process.env } = {}) {
  const p = spawn('/bin/sh', ['-c', RELOAD, 'reload', `gui/${process.getuid()}`, label, file, String(tries)], { cwd: '/', detached: true, stdio: 'ignore', env });
  p.unref();
  return p;
}
