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

export function worktreeRoots(cwd, worktreeHome, { run = git } = {}) {
  const gitDir = (dir, option) => {
    const value = run(dir, 'rev-parse', '--path-format=absolute', option).trimEnd();
    if (!path.isAbsolute(value)) throw new Error('Git did not return an absolute directory');
    return fs.realpathSync(value);
  };
  let common;
  try { common = gitDir(cwd, '--git-common-dir'); } catch { return []; }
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
