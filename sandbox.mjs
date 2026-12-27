// OS-level key fence for Codex squiggles. fence.mjs reads command text, so a variable holding a key path or an
// archive of its folder slips past it; the OS sandbox doesn't.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEY_FILES, HOME_FENCE } from './fence.mjs';

// Unreadable to the squiggle's commands: the room link key files in the data dir.
export const denied = (data) => KEY_FILES.map((f) => path.join(data, f));

// Claude's deny list (~/.claude/settings.json) as home paths. "~/x/**" is ~/x; "//**/x" is its copy under home;
// literal paths go in whether or not they exist; a * in the last part is matched against that folder ("*.pem"
// finds home's .pem files only). Globs that can't be one path (".env" anywhere, a * mid-path) stay with the text
// fence. `more` adds the room fence's own folders (Downloads, Desktop, Documents, .ssh).
const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
function denyRules(file) {
  // No settings file: no deny list. One that can't be read or parsed throws, so the turn is refused, not run
  // without the list; so does a deny list that isn't a list of rules.
  let deny;
  try { deny = JSON.parse(fs.readFileSync(file, 'utf8')).permissions?.deny; } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`Can't read the deny list in ${file}: ${e.message}`); }
  if (deny == null) return [];
  if (!Array.isArray(deny) || deny.some((r) => typeof r !== 'string')) throw new Error(`The deny list in ${file} isn't a list of rules`);
  return deny;
}
function rulePaths(rules, kinds, home, list, keep = new Set()) {
  const out = new Set();
  for (const rule of rules) {
    const m = /^(\w+)\((.+)\)$/.exec(rule);
    if (!m || !kinds.includes(m[1])) continue;
    let rel = m[2];
    if (rel.startsWith('~/')) rel = rel.slice(2);
    else if (rel.startsWith('//**/')) rel = rel.slice(5);
    else continue;
    rel = rel.replace(/\/\*\*$/, '');
    if (keep.has(rel)) continue;
    const parts = rel.split('/'), last = parts.pop();
    if (!last || parts.some((x) => x.includes('*')) || last.includes('**')) continue;
    const dir = path.join(home, ...parts);
    // Literal paths go in even when node can't see them: macOS privacy protection hides some folders from node
    // while a Codex command may still reach them, and Codex accepts a rule on a missing path (blocks creating it).
    if (!last.includes('*')) { out.add(path.join(dir, last)); continue; }
    const re = new RegExp(`^${last.split('*').map(esc).join('.*')}$`);
    let names = [];
    try { names = list(dir); } catch { /* no such folder */ }
    for (const n of names) if (re.test(n)) out.add(path.join(dir, n));
  }
  return [...out];
}
// Read denies: unreadable. KEEP is what tools still need to read: gh's login, the keychains git and gh ask for
// credentials, npm's config. So a Codex squiggle can read the gh token, as a Claude one can through gh.
const KEEP = new Set(['.config/gh/hosts.yml', 'Library/Keychains', '.npmrc']);
export const secretPaths = (home = os.homedir(), file = path.join(home, '.claude', 'settings.json'), list = (d) => fs.readdirSync(d), more = HOME_FENCE) =>
  rulePaths([...denyRules(file), ...more], ['Read'], home, list, KEEP);
// Edit and Write denies: read-only, plus what a squiggle could rewrite to loosen its own fence next turn: Claude's
// settings and hooks, Codex's config and hooks.
const LOCKED = ['.claude/settings.json', '.claude/settings.local.json', '.claude/hooks', '.codex'];
export const lockedPaths = (home = os.homedir(), file = path.join(home, '.claude', 'settings.json'), list = (d) => fs.readdirSync(d), more = HOME_FENCE) =>
  [...new Set([...rulePaths([...denyRules(file), ...more], ['Edit', 'Write'], home, list), ...LOCKED.map((p) => path.join(home, p))])];

// Permission profiles arrived in Codex 0.180; older Codex keeps sandbox_mode="workspace-write" and the hook alone.
export const hasProfiles = (version = '') => { const m = /(\d+)\.(\d+)\.\d+/.exec(version); return !!m && (+m[1] > 0 || +m[2] >= 180); };

// A permission profile replaces sandbox_mode="workspace-write". Same reach as before (read everywhere, write the
// workspace, writable roots and temp, network on), plus: "deny" on the denied paths; "read" on the locked paths,
// the room's code and its data folder, except the drop folders a squiggle writes to (files, research) and its
// own folder (in roots). The most specific path wins, and a read-only folder can't be renamed out of the way.
// The room's code stays writable for a squiggle working in it.
export const PROFILE = 'squiggle';
const OWN_FILES = ['squiggle.json', 'settings.json'];
// Every squiggle's own config files. Only a missing squiggles folder means none; any other listing error throws,
// so the turn is refused rather than run with them writable. The server keeps this in its signature, so a new
// squiggle restarts Codex with its files locked.
export function squiggleLocks(data, list = (d) => fs.readdirSync(d)) {
  const sq = path.join(data, 'squiggles');
  let ids;
  try { ids = list(sq); } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`Can't list ${sq}: ${e.message}`); }
  return ids.flatMap((x) => OWN_FILES.map((f) => path.join(sq, x, f))).sort();
}
export function codexProfile(cwd, roots, data, deny = [], locked = [], code = '', others = squiggleLocks(data)) {
  const fs = { ':root': 'read', ':tmpdir': 'write', '/private/tmp': 'write', [cwd]: 'write' };
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  for (const p of [...locked, data, ...(code && !inside(cwd, code) ? [code] : [])]) fs[p] = 'read';
  for (const p of [path.join(data, 'files'), path.join(data, 'research'), ...roots]) fs[p] = 'write';
  // Its own folder is writable, but every squiggle's squiggle.json and settings.json (its own included) grant mode,
  // model, cwd and tools, so they stay read-only, also for a cwd above them in the data folder.
  for (const p of others) fs[p] = 'read';
  for (const d of [cwd, ...roots].filter((r) => inside(r, data))) for (const f of OWN_FILES) fs[path.join(d, f)] = 'read';
  for (const d of [...denied(data), ...deny]) fs[d] = 'deny';
  const table = `{${Object.entries(fs).map(([k, v]) => `${JSON.stringify(k)}=${JSON.stringify(v)}`).join(',')}}`;
  return ['-c', `permissions.${PROFILE}.filesystem=${table}`, '-c', `permissions.${PROFILE}.network.enabled=true`, '-c', `default_permissions="${PROFILE}"`];
}

// The sandbox part of `codex app-server`'s arguments: a profile when this Codex has them, else workspace-write.
export const codexSandboxArgs = (version, cwd, roots, data, deny = [], locked = [], code = '', others = []) => hasProfiles(version)
  ? codexProfile(cwd, roots, data, deny, locked, code, others)
  : ['-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.network_access=true', '-c', `sandbox_workspace_write.writable_roots=${JSON.stringify(roots)}`];

// thread/start and thread/resume name the profile: a resumed thread otherwise gets the permissions saved with it.
export const threadSandbox = (version) => (hasProfiles(version) ? { permissions: PROFILE } : { sandbox: 'workspace-write' });
// Why a started or resumed thread must not run, or '' when Codex reports the profile active (or has no profiles).
export const profileProblem = (version, res) => {
  if (!hasProfiles(version)) return '';
  const id = res?.activePermissionProfile?.id;
  return id === PROFILE ? '' : `Codex runs this thread under ${id ? `"${id}"` : 'unknown permissions'}, not the ${PROFILE} profile that fences key files, so the turn is refused`;
};

// Pi and Cursor have no permission profile the room can set, so the whole CLI runs under sandbox-exec, denied the
// same paths. Seatbelt matches real paths (/tmp is /private/tmp), so each path is resolved through its nearest
// existing parent; any error but a missing path throws, so the turn is refused.
export const real = (p, realpath = fs.realpathSync) => {
  let d = p; const rest = [];
  for (;;) {
    try { return path.join(realpath(d), ...rest); } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw new Error(`Can't resolve ${d}: ${e.message}`);
      const up = path.dirname(d); if (up === d) return p; rest.unshift(path.basename(d)); d = up;
    }
  }
};
const sbq = (s) => `"${s.replace(/[\\"]/g, '\\$&')}"`;
// Rules match on path, so renaming a parent would move a denied path out from under its rule: every parent of a
// denied path (the room's data folder included) can't be renamed or removed. Files inside them still can.
export function seatbelt(paths) {
  const all = [...new Set(paths.map((p) => real(p)))].sort();
  const up = new Set();
  for (const p of all) for (let d = path.dirname(p); !up.has(d); d = path.dirname(d)) { up.add(d); if (d === path.dirname(d)) break; }
  return `(version 1)(allow default)(deny file-read* file-write* ${all.map((p) => `(subpath ${sbq(p)})`).join(' ')})`
    + (up.size ? `(deny file-write-unlink ${[...up].sort().map((d) => `(literal ${sbq(d)})`).join(' ')})` : '');
}
// Denied: the room's key files in `data` and `extra`, except `own` (the CLI's own login, which it must read; never
// a room key file). Paths are compared resolved. A relative path (against the spawn's cwd) or a name found on the
// child's PATH is jailed too. Only a CLI that can't start runs bare, so spawn fails with ENOENT and the turn says
// it could not start; nothing runs unjailed.
export function sandboxed(bin, args, data, { extra = [], own = [], cwd = process.cwd(), PATH = process.env.PATH } = {}, exec = '/usr/bin/sandbox-exec') {
  const exe = (f) => { try { return fs.statSync(f).isFile() && (fs.accessSync(f, fs.constants.X_OK), true); } catch { return false; } };
  const full = bin.includes('/') ? path.resolve(cwd, bin) : (PATH || '').split(':').filter(Boolean).map((d) => path.join(d, bin)).find(exe);
  if (!full || !exe(full)) return [bin, args];
  const skip = new Set(own.map((p) => real(p)));
  const keys = denied(data).map((p) => real(p));
  const paths = [...keys, ...extra.map((p) => real(p)).filter((p) => !skip.has(p))];
  return [exec, ['-p', seatbelt(paths), full, ...args]];
}
