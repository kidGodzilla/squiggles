// What a repo says about itself, read straight from .git. A sync git call froze the whole room while it ran: under
// load one `git remote` took 0.3 to 1.3 s, and the Deploys listing ran one per app. Reading the files takes microseconds.
// A layout this doesn't know (reftable, a bare repo, config includes or rewrites) throws Unknown, and the caller asks git.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export class Unknown extends Error {}
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code)) return null; throw e; } };

// { git, common }: a worktree's own .git folder (HEAD lives there) and the one all its worktrees share (branches, config).
export function gitDirs(repo) {
  if (process.env.GIT_DIR || process.env.GIT_COMMON_DIR) throw new Unknown('GIT_DIR is set');
  for (let dir = fs.realpathSync(repo); ; dir = path.dirname(dir)) {
    const at = path.join(dir, '.git'); let st = null; try { st = fs.statSync(at); } catch {}
    if (st) {
      const git = st.isDirectory() ? at : path.resolve(dir, (/^gitdir: (.+)$/m.exec(read(at) || '') || [])[1] || '');
      const c = read(path.join(git, 'commondir')), common = c ? path.resolve(git, c.trim()) : git;
      if (!fs.existsSync(path.join(git, 'HEAD')) || fs.existsSync(path.join(common, 'reftable'))) throw new Unknown(`unusual git folder in ${repo}`);
      return { git, common };
    }
    if (dir === path.dirname(dir)) throw new Unknown(`no .git above ${repo}`);
  }
}
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const packed = (common) => { const m = new Map(); for (const l of (read(path.join(common, 'packed-refs')) || '').split('\n')) { const i = l.indexOf(' '); if (i >= 40 && l[0] !== '#' && l[0] !== '^') m.set(l.slice(i + 1), l.slice(0, i)); } return m; };
// The commit a full ref name (refs/heads/x) points at, or ''. A loose file wins over packed-refs, as in git.
export function refSha(repo, name, depth = 0) {
  const { common } = gitDirs(repo), v = read(path.join(common, name))?.trim();
  if (v?.startsWith('ref: ')) return depth > 5 ? '' : refSha(repo, v.slice(5).trim(), depth + 1);
  if (v != null && !SHA.test(v)) throw new Unknown(`${name} is not a commit in ${repo}`);
  return v || packed(common).get(name) || '';
}
// What a symbolic ref names (refs/remotes/origin/HEAD -> refs/remotes/origin/main), or ''. HEAD is the worktree's own.
export function symRef(repo, name) {
  const d = gitDirs(repo), v = read(path.join(name === 'HEAD' ? d.git : d.common, name))?.trim();
  return v?.startsWith('ref: ') ? v.slice(5).trim() : '';
}
// Local branch names, sorted.
export function branchNames(repo) {
  const { common } = gitDirs(repo), root = path.join(common, 'refs/heads'), out = new Set([...packed(common).keys()].filter((r) => r.startsWith('refs/heads/')).map((r) => r.slice(11)));
  let l = []; try { l = fs.readdirSync(root, { recursive: true, withFileTypes: true }); } catch {}
  for (const e of l) if (e.isFile() && !e.name.endsWith('.lock')) out.add(path.relative(root, path.join(e.parentPath, e.name)));
  return [...out].sort();
}
// A config value: quotes and escapes undone, a trailing comment dropped.
function valueOf(s) {
  let out = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { const n = s[++i]; if (n === undefined) throw new Unknown('a config value goes over two lines'); out += { n: '\n', t: '\t', b: '\b' }[n] ?? n; }
    else if (c === '"') q = !q;
    else if (!q && (c === '#' || c === ';')) break;
    else out += c;
  }
  return out.trim();
}
// Remotes sorted by name: { name, urls, push }, push being the URLs a push goes to.
export function remotesOf(repo) {
  const { git, common } = gitDirs(repo), odd = /^\s*\[\s*(include|includeif|url)\b/im;
  const home = [path.join(os.homedir(), '.gitconfig'), path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'git/config')];
  const text = read(path.join(common, 'config')) || '';
  if (odd.test(text) || fs.existsSync(path.join(git, 'config.worktree')) || home.some((f) => /^\s*\[\s*(url|remote|include|includeif)\b/im.test(read(f) || ''))) throw new Unknown(`unusual git config in ${repo}`);
  const by = new Map(); let cur = null;
  for (const l of text.split('\n')) {
    const h = /^\s*\[\s*([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\](.*)$/.exec(l);
    if (h) {
      cur = h[1].toLowerCase() === 'remote' && h[2] !== undefined ? h[2].replace(/\\(.)/g, '$1') : null;
      if (cur !== null && !by.has(cur)) by.set(cur, { name: cur, urls: [], pushurls: [] });
      if (h[3].trim() && !/^\s*[#;]/.test(h[3])) throw new Unknown('a config key on its section line');
      continue;
    }
    const kv = cur !== null && /^\s*(url|pushurl)\s*=(.*)$/i.exec(l);
    if (kv) by.get(cur)[kv[1].toLowerCase() === 'url' ? 'urls' : 'pushurls'].push(valueOf(kv[2]));
  }
  return [...by.values()].filter((r) => r.urls.length || r.pushurls.length).sort((a, b) => (a.name < b.name ? -1 : 1)).map((r) => ({ name: r.name, urls: r.urls, push: r.pushurls.length ? r.pushurls : r.urls }));
}
// git check-ref-format's rules for refs/heads/<b>.
export const badRefName = (b) => /[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|\/$|\.$|^\/|(^|\/)\.|\.lock(\/|$)/.test(b) || !b;
