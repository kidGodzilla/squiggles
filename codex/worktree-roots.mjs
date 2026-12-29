import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { NO_BARE } from '../gitsafe.mjs';

const git = (cwd, ...args) => execFileSync('git', [...NO_BARE, '-C', cwd, ...args], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000,
});

function inside(root, child) {
  const relative = path.relative(root, child);
  return relative !== '' && relative !== '..' &&
    !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

const kind = (p) => { try { const s = fs.lstatSync(p); return s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'dir' : s.isFile() ? 'file' : 'other'; } catch (e) { return e.code === 'ENOENT' ? 'none' : 'error'; } };
// A real folder, reached by its own name (no link on the way), that isn't itself a worktree's admin folder.
const realDir = (p) => kind(p) === 'dir' && fs.realpathSync(p) === p && kind(path.join(p, 'commondir')) === 'none';

// The common dir git reports for dir, only when the repo side proves the checkout belongs to it: a .git folder
// in the checkout, a linked worktree whose admin folder lives in the common dir and points back, or a submodule
// whose git folder lives in a proven superproject's modules. A .git file, link or commondir a turn planted in a
// folder it can write names whatever it likes, so it proves nothing.
function provenCommon(dir, run, depth = 0) {
  const ask = (option) => {
    const value = run(dir, 'rev-parse', '--path-format=absolute', option).trimEnd();
    if (!path.isAbsolute(value)) throw new Error('Git did not return an absolute directory');
    return value;
  };
  const top = fs.realpathSync(ask('--show-toplevel'));
  // A repo with core.worktree names its own checkout as top whatever .git file pointed at it: the folder must be inside.
  const here = fs.realpathSync(dir); if (here !== top && !inside(top, here)) return null;
  const common = fs.realpathSync(ask('--git-common-dir')), gitDir = fs.realpathSync(ask('--git-dir'));
  const dotGit = path.join(top, '.git'), dotKind = kind(dotGit);
  if (!realDir(common)) return null;
  if (gitDir === common && dotKind === 'dir') return common === dotGit ? common : null;
  if (dotKind !== 'file') return null;
  if (gitDir !== common) {
    const worktrees = path.join(common, 'worktrees');
    if (kind(worktrees) !== 'dir' || fs.realpathSync(worktrees) !== worktrees) return null;
    if (path.dirname(gitDir) !== worktrees || kind(gitDir) !== 'dir') return null;
    const back = fs.readFileSync(path.join(gitDir, 'gitdir'), 'utf8').trim();
    return fs.realpathSync(path.resolve(gitDir, back)) === fs.realpathSync(dotGit) ? common : null;
  }
  if (depth > 8) return null;
  const sup = run(dir, 'rev-parse', '--show-superproject-working-tree').trimEnd();
  if (!sup || !path.isAbsolute(sup)) return null;
  const supCommon = provenCommon(sup, run, depth + 1);
  if (!supCommon) return null;
  const modules = path.join(supCommon, 'modules');
  return kind(modules) === 'dir' && fs.realpathSync(modules) === modules && inside(modules, common) ? common : null;
}

export function worktreeRoots(cwd, worktreeHome, { run = git } = {}) {
  const gitDir = (dir, option) => {
    const value = run(dir, 'rev-parse', '--path-format=absolute', option).trimEnd();
    if (!path.isAbsolute(value)) throw new Error('Git did not return an absolute directory');
    return fs.realpathSync(value);
  };
  let common;
  try { common = provenCommon(cwd, run); } catch { return []; }
  if (!common) return [];
  const roots = new Set([common]);
  let listing, base, metadata;
  try {
    base = fs.realpathSync(worktreeHome);
    if (base !== path.join(fs.realpathSync(path.dirname(worktreeHome)), path.basename(worktreeHome))) return [...roots];
    metadata = path.join(common, 'worktrees');
    if (fs.realpathSync(metadata) !== metadata) return [...roots];
    listing = run(cwd, 'worktree', 'list', '--porcelain', '-z');
  } catch { return [...roots]; }
  for (const field of listing.split('\0')) {
    if (!field.startsWith('worktree ')) continue;
    try {
      const listed = field.slice('worktree '.length);
      if (!path.isAbsolute(listed) || !inside(base, listed)) continue;
      const checkout = fs.realpathSync(listed);
      if (checkout !== listed || !inside(base, checkout) || !fs.statSync(checkout).isDirectory()) continue;
      if (gitDir(checkout, '--git-common-dir') !== common) continue;
      const admin = gitDir(checkout, '--git-dir');
      if (path.dirname(admin) !== metadata || !fs.statSync(admin).isDirectory()) continue;
      roots.add(checkout);
      roots.add(admin);
    } catch {} // Pruned or inaccessible checkouts get no permission.
  }
  return [...roots];
}
