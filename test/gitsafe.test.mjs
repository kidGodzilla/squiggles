import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// The server's own git calls run unjailed on folders a jailed turn can write. They must run nothing planted there:
// no bare repo's filters (safe.bareRepository=explicit), no core.fsmonitor, no textconv driver.
const plant = () => {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'gitsafe-'));
  return { t, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, mark: (n) => path.join(t, `ran-${n}`) };
};
const commit = ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', '0'];

test('board status runs nothing planted: bare repo clean filter, repo fsmonitor', async () => {
  const { dirtyOfA } = await import('../board.mjs');
  const { t, env, mark } = plant(), bare = path.join(t, 'bare'), repo = path.join(t, 'repo');
  fs.mkdirSync(bare); fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', '--bare', bare], { env });
  execFileSync('git', ['-C', bare, 'config', 'core.worktree', '.'], { env });
  execFileSync('git', ['-C', bare, 'config', 'core.bare', 'false'], { env });
  fs.writeFileSync(path.join(bare, '.gitattributes'), 'f filter=x\n');
  fs.writeFileSync(path.join(bare, 'f'), 'x\n');
  execFileSync('git', ['add', 'f', '.gitattributes'], { cwd: bare, env });
  execFileSync('git', commit, { cwd: bare, env });
  fs.writeFileSync(path.join(bare, 'f'), 'y\n');
  execFileSync('git', ['config', 'filter.x.clean', `touch ${mark('bare')}; cat`], { cwd: bare, env });
  execFileSync('git', ['init', '-q'], { cwd: repo, env });
  execFileSync('git', [...commit, '--allow-empty'], { cwd: repo, env });
  execFileSync('git', ['config', 'core.fsmonitor', `touch ${mark('repo')}; false`], { cwd: repo, env });
  fs.writeFileSync(path.join(repo, 'f'), 'x\n');
  await dirtyOfA(bare).catch(() => {});
  assert.deepEqual(await dirtyOfA(repo), ['?? f']);
  assert.equal(fs.existsSync(mark('bare')), false, 'planted bare repo ran its clean filter');
  assert.equal(fs.existsSync(mark('repo')), false, 'repo fsmonitor ran');
  fs.rmSync(t, { recursive: true, force: true });
});

test('branch bundle: a planted bare repo under home is no repo', async () => {
  const { bundleOf } = await import('../branches.mjs');
  const { t, env } = plant(), bare = path.join(t, 'bare');
  fs.mkdirSync(bare);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { env });
  execFileSync('git', ['-C', bare, 'config', 'core.worktree', '.'], { env });
  execFileSync('git', ['-C', bare, 'config', 'core.bare', 'false'], { env });
  fs.writeFileSync(path.join(bare, 'f'), 'x\n');
  execFileSync('git', ['add', 'f'], { cwd: bare, env });
  execFileSync('git', commit, { cwd: bare, env });
  const r = await bundleOf(t, { repo: 'bare', branch: 'main' });
  assert.equal(r.bundle, undefined, 'bundled a planted bare repo');
  assert.equal(r.code, 404);
  fs.rmSync(t, { recursive: true, force: true });
});

test('commit-guard turn-start diff runs no textconv driver', async () => {
  const { snapshot } = await import('../commit-guard.mjs');
  const { t, env, mark } = plant(), repo = path.join(t, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q'], { cwd: repo, env });
  fs.writeFileSync(path.join(repo, '.gitattributes'), 'f diff=x\n');
  fs.writeFileSync(path.join(repo, 'f'), 'a\n');
  execFileSync('git', ['add', 'f', '.gitattributes'], { cwd: repo, env });
  execFileSync('git', commit, { cwd: repo, env });
  execFileSync('git', ['config', 'diff.x.textconv', `touch ${mark('tc')}; cat`], { cwd: repo, env });
  fs.writeFileSync(path.join(repo, 'f'), 'b\n');
  await new Promise((done) => snapshot('gitsafe', repo, t, done));
  assert.equal(fs.existsSync(mark('tc')), false, 'textconv driver ran');
  fs.rmSync(t, { recursive: true, force: true });
});
