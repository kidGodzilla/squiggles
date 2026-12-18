// Provider CLIs. The login item's PATH may lack Homebrew or ~/.local/bin, so a bare name
// is looked up on PATH first (test stubs win), then in the usual install folders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BIN_DIRS = [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];

export function resolveBin(name, envPath = process.env.PATH || '') {
  if (!name || name.includes('/')) return name;
  for (const d of [...envPath.split(':').filter(Boolean), ...BIN_DIRS]) {
    const f = path.join(d, name);
    try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch {}
  }
  return name;
}

// The server runs at the priority of the user's apps and its children would inherit that; nice alone doesn't undo it.
// taskpolicy runs the program in its own place, same pid. A missing CLI stays bare, so it still fails as missing.
export function lowBin(bin, args, tool = '/usr/sbin/taskpolicy') {
  try {
    if (path.isAbsolute(bin)) for (const f of [bin, tool]) fs.accessSync(f, fs.constants.X_OK);
    else return [bin, args];
    return [tool, ['-c', 'utility', bin, ...args]];
  } catch { return [bin, args]; }
}

// A failed spawn (missing CLI) emits 'error' and never 'exit', and an unhandled 'error' kills the server
// and every running turn. Log it and fake exit 127 so that squiggle's own exit path ends its turn.
export function guardSpawn(proc, log) {
  proc.stdin?.on('error', () => {});
  let faked = false;
  proc.on('error', (e) => {
    log(`could not start: ${e.message}`);
    if (proc.pid === undefined && !faked) { faked = true; setImmediate(() => proc.emit('exit', 127, null)); }
  });
}
