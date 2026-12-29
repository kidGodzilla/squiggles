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
// What a squiggle may do with each path: 'write', 'read' (read-only) or 'deny'. The most specific path wins.
// Codex gets it as its permission profile, Pi and Cursor as a Seatbelt profile.
export function fsTable(cwd, roots, data, deny = [], locked = [], code = '', others = squiggleLocks(data)) {
  const fs = { [cwd]: 'write' };
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  for (const p of [...locked, data, ...(code && !inside(cwd, code) ? [code] : [])]) fs[p] = 'read';
  for (const p of [path.join(data, 'files'), path.join(data, 'research'), ...roots]) fs[p] = 'write';
  // Its own folder is writable, but every squiggle's squiggle.json and settings.json (its own included) grant mode,
  // model, cwd and tools, so they stay read-only, also for a cwd above them in the data folder.
  for (const p of others) fs[p] = 'read';
  for (const d of [cwd, ...roots].filter((r) => inside(r, data))) for (const f of OWN_FILES) fs[path.join(d, f)] = 'read';
  for (const d of [...denied(data), ...deny]) fs[d] = 'deny';
  return fs;
}
export function codexProfile(cwd, roots, data, deny = [], locked = [], code = '', others = squiggleLocks(data)) {
  const fs = { ':root': 'read', ':tmpdir': 'write', '/private/tmp': 'write', ...fsTable(cwd, roots, data, deny, locked, code, others) };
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
// #"..." takes backslashes as written, so only a quote can't go in (refuse rather than mangle).
const rx = (list) => list.map((r) => { if (r.includes('"')) throw new Error(`Can't lock git files under a path with a quote: ${r}`); return `(regex #"${r}")`; }).join(' ');
// A path table (fsTable) as a Seatbelt profile. Paths are resolved; rules go from least to most specific, so the
// later, more specific one wins, as in a Codex profile. Two entries that resolve to the same path keep the stricter
// (deny, then read, then write). A writable entry that is itself a link (cwd aside) is dropped: a turn could have
// pointed it inside a locked folder. Rules match on path, so no entry, `keep` path or parent of one can be renamed
// or removed, or a turn could swap a folder for a link the next profile follows. Files inside them still can.
const STRICT = { write: 0, read: 1, deny: 2 };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
// With `only`, every write is refused first (but /dev), and the table's writable entries carve back in.
// `regex` paths can't be written either (Seatbelt regexes, for git files that may appear mid-turn).
// `unlink` regexes can't be renamed or removed; `allow` paths (literal) stay writable despite `regex`.
export function seatbelt(table, keep = [], cwd = '', only = false, regex = [], { unlink = [], allow = [] } = {}) {
  const t = new Map();
  for (const [p, v] of Object.entries(table)) {
    if (v === 'write' && p !== cwd && isLink(p)) continue;
    const set = (r) => { if (!t.has(r) || STRICT[v] >= STRICT[t.get(r)]) t.set(r, v); };
    set(real(p));
    // A locked link (a .git/hooks pointing elsewhere) is locked as itself too, or it could be swapped for a real folder.
    if (v !== 'write' && isLink(p)) set(path.join(real(path.dirname(p)), path.basename(p)));
  }
  const depth = (p) => p.split(path.sep).length;
  const all = [...t.keys()].sort((a, b) => depth(a) - depth(b));
  const up = new Set();
  for (const p of [...all, ...keep.map((k) => real(k))]) for (let d = p; !up.has(d); d = path.dirname(d)) { up.add(d); if (d === path.dirname(d)) break; }
  const rule = { write: 'allow file-write*', read: 'deny file-write*', deny: 'deny file-read* file-write*' };
  return '(version 1)(allow default)' + (only ? '(deny file-write* (subpath "/"))(allow file-write* (subpath "/dev"))' : '') + all.map((p) => `(${rule[t.get(p)]} (subpath ${sbq(p)}))`).join('')
    + (regex.length ? `(deny file-write* ${rx(regex)})` : '') + (allow.length ? `(allow file-write* ${allow.map((p) => `(literal ${sbq(p)})`).join(' ')})` : '')
    + (unlink.length ? `(deny file-write-unlink ${rx(unlink)})` : '')
    + (up.size ? `(deny file-write-unlink ${[...up].sort().map((d) => `(literal ${sbq(d)})`).join(' ')})` : '');
}
// Temp folders: /tmp and, for a per-user one under /var/folders, its parent (T and the C cache folder). Any other
// TMPDIR counts as itself only.
export const tempDirs = (tmp = os.tmpdir()) => { const t = real(tmp); return [real('/private/tmp'), /^\/private\/var\/folders\/[^/]+\/[^/]+\/T$/.test(t) ? path.dirname(t) : t]; };
// The repo's shared git folder (a worktree's lives elsewhere), so commits work; [] when cwd isn't in a repo.
// The git folder a jailed turn may write, read from the files alone (never asking git, which follows pointers the
// turn can write). The nearest folder at or above cwd with a `.git` entry is the repo, unless it holds the home
// folder (a dotfiles repo). A real `.git` folder is allowed itself (`commondir` ignored). A `.git` file (a worktree)
// is followed to `<common>/worktrees/<name>`, and `<common>` is allowed only if that folder's `gitdir` points back
// here: a turn can't write that in a repo it has no access to. Anything else (a link, a submodule) allows nothing.
const gitRoot = (cwd) => {
  let root = fs.realpathSync(cwd);
  while (!fs.existsSync(path.join(root, '.git')) && !isLink(path.join(root, '.git'))) { const up = path.dirname(root); if (up === root) return ''; root = up; }
  return root;
};
export const gitCommon = (cwd, home = os.homedir()) => {
  try {
    const h = fs.realpathSync(home), root = gitRoot(cwd);
    if (!root) return [];
    if (h === root || h.startsWith(root === '/' ? '/' : root + '/')) return [];
    const dot = path.join(root, '.git'), st = fs.lstatSync(dot);
    if (st.isDirectory()) return [dot];
    if (!st.isFile()) return [];
    const m = /^gitdir: (.+)$/m.exec(fs.readFileSync(dot, 'utf8'));
    if (!m) return [];
    const wt = fs.realpathSync(path.resolve(root, m[1].trim())), common = path.dirname(path.dirname(wt));
    // The turn can write its own folder, so a back-pointer it could have written there proves nothing.
    if (wt === root || wt.startsWith(root + '/') || path.basename(path.dirname(wt)) !== 'worktrees') return [];
    if (!['HEAD', 'objects', 'refs'].every((f) => fs.existsSync(path.join(common, f)))) return [];
    const back = fs.readFileSync(path.join(wt, 'gitdir'), 'utf8').trim();
    if (fs.realpathSync(path.resolve(wt, back)) !== dot) return [];
    if (h === common || h.startsWith(common + '/')) return [];
    return [common];
  } catch { return []; }
};
// In a git folder only config and hooks run code later (hooksPath, fsmonitor, a pre-commit), unjailed when the owner
// or the server runs git there; commits need neither, so both stay read-only. So do the files that point git at
// another git folder (a planted one with its own config and hooks): commondir, each worktree entry's commondir, gitdir
// and config.worktree, and the repo's `.git` file in a worktree. Covers `git` and a `.git` folder in cwd.
const GIT_DIR_FILES = ['config', 'config.worktree', 'hooks', 'commondir'], WT_FILES = ['commondir', 'gitdir', 'config.worktree'];
export function gitLocks(cwd, git = []) {
  let root = ''; try { root = gitRoot(cwd); } catch { /* cwd gone */ }
  const dot = root && path.join(root, '.git'), out = dot && fs.lstatSync(dot).isFile() ? [dot] : [];
  const dirs = new Set(git), own = path.join(cwd, '.git');
  // No `.git` in cwd: none can be made, or the server's next git call there (turn-start snapshot) runs its config.
  try { if (fs.lstatSync(own).isDirectory()) dirs.add(own); } catch { out.push(own); }
  for (const g of dirs) {
    out.push(...GIT_DIR_FILES.map((f) => path.join(g, f)));
    let names = []; try { names = fs.readdirSync(path.join(g, 'worktrees')).sort(); } catch { /* no worktrees */ }
    for (const w of names) out.push(...WT_FILES.map((f) => path.join(g, 'worktrees', w, f)));
  }
  return out;
}
// Worktree entries made mid-turn (by the server, unjailed): their pointer files can't be written, and the worktrees
// folder and its entries can't be made, renamed or removed, or one could be swapped for a link to a planted folder.
// Files inside an entry (HEAD, index) still change, so commits in a worktree work.
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const gitRegex = (git = []) => git.flatMap((g) => [`^${reEsc(real(g))}/worktrees/[^/]+/(commondir|gitdir|config\\.worktree)$`, `^${reEsc(real(g))}/worktrees(/[^/]+)?$`]);
// Git runs config and hooks from any repo it walks into, so in a writable folder no `.git` can be made at any depth
// (no git init or clone there), and the run-code and pointer files of one already there can't be written; nor can
// a submodule's, at any depth under `<git>/modules`, and its folder (and each folder above it there) can't be made,
// renamed or removed, or a copy with its own config could be swapped in. Branches and tags (`refs/`, `logs/`) may
// be named anything in the repo's own git folder; in a submodule's they fail closed. Nor can a HEAD be made outside
// a `.git` folder, or a planted bare repo in a subfolder would run its config when git is used there; inside one,
// see headIn. Case-blind, as the disk is.
const ci = (s) => s.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const cc = (c) => (/[a-z]/i.test(c) ? c.toLowerCase() + c.toUpperCase() : c);
// A path segment that is none of `words` (no lookahead in Seatbelt's regex): a word's prefix then another letter,
// a bare proper prefix, or the word and more.
const notSeg = (words) => {
  const alt = new Set(), pre = new Set(['']);
  for (const w of words) for (let i = 1; i < w.length; i++) pre.add(w.slice(0, i));
  for (const p of pre) {
    const next = [...new Set(words.filter((w) => w.startsWith(p) && w.length > p.length).map((w) => w[p.length]))];
    // Seatbelt ignores a bare dot in a negated class, so a dot is excluded as the range `.-/`.
    const not = next.map(cc).join('');
    alt.add(`${ci(reEsc(p))}${not.includes('.') ? `[^.-/${not.replace('.', '')}]` : `[^/${not}]`}[^/]*`);
    if (p && !words.includes(p)) alt.add(ci(reEsc(p)));
  }
  for (const w of words) alt.add(`${ci(reEsc(w))}[^/]+`);
  return `(${[...alt].join('|')})`;
};
// Folders under a git folder; only a first refs/ or logs/ (branch and tag names) is skipped, anything deeper fails closed.
const UNDER = `(${notSeg(['refs', 'logs'])}/(.+/)?)?`;
const RUNS = `(${['config', 'config\\.worktree', 'hooks', 'commondir', 'gitdir'].map(ci).join('|')})(/|$)`;
// Each folder under `<git>/modules` down to every submodule's git folder, and on into its own `modules`.
const subGits = (dir, out = [], depth = 0) => {
  let names = []; try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return out; }
  for (const d of names) {
    const p = path.join(dir, d.name); out.push(p);
    if (depth < 8) subGits(fs.existsSync(path.join(p, 'HEAD')) ? path.join(p, 'modules') : p, out, depth + 1);
  }
  return out;
};
// In a git folder HEAD may sit only where git keeps one: <git>/HEAD, logs/HEAD, worktrees/<n>/HEAD and its logs/HEAD,
// and a submodule's own two, and a remote's refs/remotes/<r>/HEAD and its reflog for a remote already there at launch (`headKeep`).
// Elsewhere (refs/, objects/, a submodule's refs, a remote added mid-turn) a folder holding HEAD could be built, or built
// elsewhere and moved in, as a bare repo; the folders holding an allowed HEAD (logs, a remote's) can't be renamed.
const H = ci('HEAD'), LOGS = ci('logs'), WT = ci('worktrees'), REFS = ci('refs');
const headIn = (G) => [`^${G}/${notSeg(['logs', 'worktrees', 'refs'])}/(.+/)?${H}$`, `^${G}/${REFS}/(.+/)?${H}$`,
  `^${G}/${LOGS}/${notSeg(['refs'])}/(.+/)?${H}$`, `^${G}/${LOGS}/${REFS}/(.+/)?${H}$`,
  `^${G}/${WT}/(${H}|[^/]+/${notSeg(['logs'])}/(.+/)?${H}|[^/]+/${LOGS}/[^/]+/(.+/)?${H})$`,
  // Nor can a folder holding an allowed HEAD get objects or a commondir, or it is a repo in place, run through a link to it.
  ...[LOGS, `${WT}/[^/]+`, `${WT}/[^/]+/${LOGS}`, `${REFS}/${ci('remotes')}/[^/]+`, `${LOGS}/${REFS}/${ci('remotes')}/[^/]+`]
    .map((f) => `^${G}/${f}/${NOREPO}`)];
const NOREPO = `(${ci('objects')}|${ci('commondir')})(/|$)`;
const nested = (w) => `${reEsc(real(w))}/(.+/)?${ci('\\.git')}`;
export const nestRegex = (writable = [], git = []) => [
  ...writable.flatMap((w) => [`^${nested(w)}$`, `^${nested(w)}/${UNDER}${RUNS}`,
    `^${reEsc(real(w))}/(${notSeg(['.git'])}/)*${H}$`, ...headIn(nested(w)), `^${nested(w)}/${WT}(/[^/]+)?$`]),
  ...git.flatMap((g) => { const m = `${reEsc(real(g))}/${ci('modules')}`;
    return [`^${m}/(.+/)?${RUNS}`, `^${m}(/[^/]+)?$`, `^${m}/(.+/)?${ci('modules')}(/[^/]+)?$`, ...subGits(path.join(real(g), 'modules')).map((p) => `^${reEsc(p)}$`),
      ...headIn(reEsc(real(g)))]; })];
// The folders that hold an allowed HEAD, and each between it and the git folder, can't be renamed or removed
// (`unlink`: a rename checks only its source, so moving refs/remotes would carry a remote's HEAD out); a submodule's HEAD and
// logs/HEAD, refused above with the rest of modules/, are let back in by name (`allow`), as is the HEAD and its reflog of each
// remote, each side (refs, logs) only if its own folder was there at launch, neither holding objects or commondir (fetch updates
// it; a side moved in later gets none).
// Clean is asked of the disk (lstat), not by name: a case-blind disk also opens e.g. 'object' + long s as objects. Any error
// but ENOENT counts as not clean.
const absent = (p) => { try { fs.lstatSync(p); return false; } catch (e) { return e.code === 'ENOENT'; } };
const remotesAt = (g) => {
  const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  const clean = (d) => ['objects', 'commondir'].every((n) => absent(path.join(d, n)));
  const ref = path.join(g, 'refs', 'remotes'), log = path.join(g, 'logs', 'refs', 'remotes');
  const ok = new Set([...dirs(ref), ...dirs(log)].filter((n) => clean(path.join(ref, n)) && clean(path.join(log, n))));
  return [[ref, dirs(ref)], [log, dirs(log)]].flatMap(([d, ns]) => ns.filter((n) => ok.has(n)).map((n) => path.join(d, n, 'HEAD')));
};
export const headKeep = (writable = [], git = []) => {
  const subs = git.flatMap((g) => subGits(path.join(real(g), 'modules'))).filter((p) => fs.existsSync(path.join(p, 'HEAD')));
  return { unlink: [...[...writable.map(nested), ...git.map((g) => reEsc(real(g)))].flatMap((G) => [`^${G}/${LOGS}$`, `^${G}/${WT}/[^/]+/${LOGS}$`,
    `^${G}/${REFS}(/${ci('remotes')}(/[^/]+)?)?$`, `^${G}/${LOGS}/${REFS}(/${ci('remotes')}(/[^/]+)?)?$`]),
    ...subs.map((p) => `^${reEsc(p)}/${LOGS}$`)], allow: [...subs.flatMap((p) => [path.join(p, 'HEAD'), path.join(p, 'logs', 'HEAD')]), ...git.flatMap((g) => remotesAt(real(g)))] };
};
// Git also takes a folder holding HEAD, objects and refs as a repo, so in cwd and each folder above it up to the repo
// (or /) no HEAD can be made: the server's next git call there would run that folder's config.
export const headRegex = (cwd) => {
  const out = [], top = (() => { try { return gitRoot(cwd); } catch { return ''; } })();
  for (let d = real(cwd); d !== top; d = path.dirname(d)) {
    out.push(`^${reEsc(d === '/' ? '' : d)}/${ci('HEAD')}$`);
    if (d === '/') break;
  }
  return out;
};
// The CLI runs under the Codex profile's table: the room's key files and `extra` (Claude's Read denies) denied,
// except `own` (the CLI's own login, which it must read; never a room key file); `locked`, the room's `code` and
// data folder and every squiggle's config (`others`) read-only; its cwd, own folder (`roots`), files and research
// writable. Writes are an allowlist, as in the Codex profile: also temp (`tmp`), the repo's git folder (`git`) and
// the CLI's own state (`state`); `readonly` keeps paths inside those locked. Anything else (login items, shell
// startup files, ~/.gitconfig, another repo's hooks) would later run unjailed. A cwd holding the home folder would
// make that allowlist cover home again, so it throws. Paths are compared resolved. A relative path (against the spawn's cwd) or a name found on the child's
// PATH (absolute folders only) is jailed too. A CLI that can't be found throws (code ENOENT), so the turn is refused.
// `own` is lifted only while it is a plain file under the home folder whose resolved path is where it is named under
// the resolved home folder (no link in the file or any folder below home), and its folders can't be renamed: one a turn swapped for
// a link stays denied, with whatever it points to.
export function sandboxed(bin, args, data, { extra = [], own = [], locked = [], code = '', others = [], roots = [], cwd = process.cwd(), PATH = process.env.PATH, home = os.homedir(),
  state = [], git = [], tmp = tempDirs(), readonly = [] } = {}, exec = '/usr/bin/sandbox-exec') {
  const exe = (f) => { try { return fs.statSync(f).isFile() && (fs.accessSync(f, fs.constants.X_OK), true); } catch { return false; } };
  const full = bin.includes('/') ? path.resolve(cwd, bin) : (PATH || '').split(':').filter((d) => path.isAbsolute(d)).map((d) => path.join(d, bin)).find(exe);
  if (!full || !exe(full)) throw Object.assign(new Error(`could not start: ${bin} not found`), { code: 'ENOENT' });
  const rh = real(home), rc = real(path.resolve(cwd));
  if (rh === rc || rh.startsWith(rc + path.sep)) throw new Error(`A jailed CLI can't work in ${cwd}: it holds the home folder, so every file there would be writable. Give the squiggle a project folder as its cwd.`);
  const under = (p) => { const r = path.relative(home, p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? path.join(real(home), r) : null; };
  const plain = (p) => { try { const l = fs.lstatSync(p); return l.isFile() && l.nlink === 1 && real(p) === under(path.resolve(p)); } catch { return false; } };
  const mine = own.filter(plain); const skip = new Set(mine.map((p) => real(p)));
  const table = fsTable(path.resolve(cwd), roots, data, extra.filter((p) => !skip.has(real(p))), locked, code, others);
  // A git folder under a read-only or denied entry (a worktree of the room's code, another squiggle's repo) stays so.
  const mode = (p) => { const r = real(p); let best, len = -1;
    for (const [k, v] of Object.entries(table)) { const rk = real(k); if ((r === rk || r.startsWith(rk + '/')) && (rk.length > len || (rk.length === len && STRICT[v] > STRICT[best]))) { best = v; len = rk.length; } }
    return best; };
  const gits = git.filter((g) => mode(g) !== 'read' && mode(g) !== 'deny');
  for (const p of [...tmp, ...gits, ...state]) table[p] ??= 'write';
  const writable = Object.keys(table).filter((p) => table[p] === 'write' && !gits.includes(p));
  for (const p of [...readonly, ...gitLocks(path.resolve(cwd), git)]) if (table[p] !== 'deny') table[p] = 'read';
  const keep = headKeep(writable, gits); keep.allow = keep.allow.filter((p) => mode(p) === 'write');
  return [exec, ['-p', seatbelt(table, mine.map((p) => path.dirname(p)), path.resolve(cwd), true, [...gitRegex(gits), ...nestRegex(writable, gits), ...headRegex(cwd)], keep), full, ...args]];
}
