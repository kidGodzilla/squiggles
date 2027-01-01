// The per-run hooks file that puts muse/guard.sh in front of every Muse tool call.
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const GUARD = fileURLToPath(new URL('./guard.sh', import.meta.url)), q = (x) => `'${x.replace(/'/g, "'\\''")}'`;
// Written aside and renamed: another Muse starting now reads the old file or the new one, never an empty one.
// Throws when the guard can't run: Muse must not start on a hook it can't use.
export function museHooks(file) {
  fs.accessSync(GUARD, fs.constants.X_OK);
  const t = `${file}.${process.pid}.${randomBytes(3).toString('hex')}`;
  fs.writeFileSync(t, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: ['env', `AGENTS_NODE=${process.execPath}`, GUARD].map(q).join(' ') }] }] } }));
  fs.renameSync(t, file); return file;
}
