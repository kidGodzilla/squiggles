// OS-level key fence for Codex squiggles. fence.mjs reads command text, so a variable holding a key path or an
// archive of its folder slips past it; the OS sandbox doesn't.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEY_FILES, HOME_FENCE } from './fence.mjs';

// Unreadable to the squiggle's commands: the room link key files in the data dir.
export const denied = (data) => KEY_FILES.map((f) => path.join(data, f));

// Claude's Read deny list (~/.claude/settings.json) as home paths. "~/x/**" is ~/x; "//**/x" is its copy under
// home; literal paths go in whether or not they exist; a * in the last part is matched against that folder
// ("*.pem" finds home's .pem files only). Globs that can't be one path (".env" anywhere, a * mid-path) stay with
// the text fence. KEEP is what tools still need to read: gh's login, the keychains git and gh ask for
// credentials, npm's config. `more` adds the room fence's own folders (Downloads, Desktop, Documents, .ssh).
const KEEP = new Set(['.config/gh/hosts.yml', 'Library/Keychains', '.npmrc']);
const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
export function secretPaths(home = os.homedir(), file = path.join(home, '.claude', 'settings.json'), list = (d) => fs.readdirSync(d), more = HOME_FENCE) {
  // No settings file: no deny list. One that can't be read or parsed throws, so the turn is refused, not run
  // without the list.
  let deny = [];
  try { deny = JSON.parse(fs.readFileSync(file, 'utf8')).permissions?.deny || []; } catch (e) { if (e.code !== 'ENOENT') throw new Error(`Can't read the deny list in ${file}: ${e.message}`); }
  const out = new Set();
  for (const rule of [...deny, ...more]) {
    const m = /^Read\((.+)\)$/.exec(rule);
    if (!m) continue;
    let rel = m[1];
    if (rel.startsWith('~/')) rel = rel.slice(2);
    else if (rel.startsWith('//**/')) rel = rel.slice(5);
    else continue;
    rel = rel.replace(/\/\*\*$/, '');
    if (KEEP.has(rel)) continue;
    const parts = rel.split('/'), last = parts.pop();
    if (!last || parts.some((x) => x.includes('*')) || last.includes('**')) continue;
    const dir = path.join(home, ...parts);
    // Literal paths go in even when node can't see them: macOS privacy protection hides some folders from node
    // while a Codex command may still reach them, and Codex accepts "deny" on a missing path (blocks creating it).
    if (!last.includes('*')) { out.add(path.join(dir, last)); continue; }
    const re = new RegExp(`^${last.split('*').map(esc).join('.*')}$`);
    let names = [];
    try { names = list(dir); } catch { /* no such folder */ }
    for (const n of names) if (re.test(n)) out.add(path.join(dir, n));
  }
  return [...out];
}

// Permission profiles arrived in Codex 0.180; older Codex keeps sandbox_mode="workspace-write" and the hook alone.
export const hasProfiles = (version = '') => { const m = /(\d+)\.(\d+)\.\d+/.exec(version); return !!m && (+m[1] > 0 || +m[2] >= 180); };

// A permission profile replaces sandbox_mode="workspace-write". Same reach as before (read everywhere, write the
// workspace, writable roots and temp, network on) plus "deny" on the denied paths.
export const PROFILE = 'squiggle';
export function codexProfile(cwd, roots, data, extra = []) {
  const fs = { ':root': 'read', ':tmpdir': 'write', '/private/tmp': 'write', [cwd]: 'write' };
  for (const r of roots) fs[r] = 'write';
  for (const d of [...denied(data), ...extra]) fs[d] = 'deny';
  const table = `{${Object.entries(fs).map(([k, v]) => `${JSON.stringify(k)}=${JSON.stringify(v)}`).join(',')}}`;
  return ['-c', `permissions.${PROFILE}.filesystem=${table}`, '-c', `permissions.${PROFILE}.network.enabled=true`, '-c', `default_permissions="${PROFILE}"`];
}

// The sandbox part of `codex app-server`'s arguments: a profile when this Codex has them, else workspace-write.
export const codexSandboxArgs = (version, cwd, roots, data, extra = []) => hasProfiles(version)
  ? codexProfile(cwd, roots, data, extra)
  : ['-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.network_access=true', '-c', `sandbox_workspace_write.writable_roots=${JSON.stringify(roots)}`];

// thread/start and thread/resume name the profile: a resumed thread otherwise gets the permissions saved with it.
export const threadSandbox = (version) => (hasProfiles(version) ? { permissions: PROFILE } : { sandbox: 'workspace-write' });
// Why a started or resumed thread must not run, or '' when Codex reports the profile active (or has no profiles).
export const profileProblem = (version, res) => {
  if (!hasProfiles(version)) return '';
  const id = res?.activePermissionProfile?.id;
  return id === PROFILE ? '' : `Codex runs this thread under ${id ? `"${id}"` : 'unknown permissions'}, not the ${PROFILE} profile that fences key files, so the turn is refused`;
};
