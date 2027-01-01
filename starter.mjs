// Which provider a brand new room starts on: Claude, unless it's missing or signed out and Codex is signed in.
import { execFileSync } from 'node:child_process';

// Exit code and stdout of a quick status command; code null when it never ran or hung.
const ask = (bin, args) => {
  try { return { code: 0, out: execFileSync(bin, args, { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }) }; }
  catch (e) { return { code: typeof e.status === 'number' ? e.status : null, out: String(e.stdout || ''), missing: e.code === 'ENOENT' }; }
};

// '' or why Claude can't run. Only a clear "no" counts: an old CLI without `auth status`, or a slow one, is taken as ready.
export function claudeOut(bin, run = ask) {
  const r = run(bin, ['auth', 'status']);
  if (r.missing) return 'not installed';
  try { return JSON.parse(r.out).loggedIn === false ? 'signed out' : ''; } catch { return ''; }
}

// Why the room should start on Codex, or '' to stay on Claude.
export function startOnCodex({ claude, codex }, run = ask) {
  const why = claudeOut(claude, run);
  return why && run(codex, ['login', 'status']).code === 0 ? why : '';
}
