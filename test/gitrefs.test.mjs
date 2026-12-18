// .git read straight from its files must say what git says, and throw Unknown where it can't know.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Unknown, gitDirs, refSha, symRef, branchNames, remotesOf, badRefName } from '../gitrefs.mjs';
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gitrefs-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
let made = 0;
const repo = () => { const d = path.join(root, `r${++made}`); fs.mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); git(d, 'commit', '-q', '--allow-empty', '-m', 'one'); return d; };
const gitBranches = (d) => git(d, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').split('\n').filter(Boolean).sort();
const same = (d) => {
  assert.deepEqual(branchNames(d), gitBranches(d));
  for (const b of gitBranches(d)) assert.equal(refSha(d, `refs/heads/${b}`), git(d, 'rev-parse', `refs/heads/${b}`), b);
  const { common, git: own } = gitDirs(d);
  assert.equal(common, git(d, 'rev-parse', '--path-format=absolute', '--git-common-dir')); assert.equal(own, git(d, 'rev-parse', '--absolute-git-dir'));
};

test('branches and their commits, loose, packed and both', () => {
  const d = repo(); git(d, 'branch', 't1-a'); git(d, 'branch', 'deep/er/name'); same(d);
  git(d, 'pack-refs', '--all'); same(d);
  git(d, 'commit', '-q', '--allow-empty', '-m', 'two'); same(d); // loose main over the packed one
  git(d, 'tag', '-a', 'v1', '-m', 'v1'); git(d, 'pack-refs', '--all'); same(d); // a peeled tag line
  git(d, 'branch', '-D', 't1-a'); same(d); assert.equal(refSha(d, 'refs/heads/t1-a'), ''); assert.equal(refSha(d, 'refs/heads/never'), '');
});
test('a worktree, a subfolder and a symlink read the same repo', () => {
  const d = repo(), w = path.join(root, 'wt'); git(d, 'worktree', 'add', '-q', '-b', 'side', w); same(w);
  fs.mkdirSync(path.join(d, 'sub')); same(path.join(d, 'sub'));
  fs.symlinkSync(d, path.join(root, 'link')); same(path.join(root, 'link'));
  assert.equal(symRef(w, 'HEAD'), 'refs/heads/side'); assert.equal(symRef(d, 'HEAD'), 'refs/heads/main');
});
test('origin/HEAD', () => {
  const a = repo(), b = path.join(root, 'clone'); execFileSync('git', ['clone', '-q', a, b], { stdio: 'ignore' });
  assert.equal(symRef(b, 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main'); assert.equal(symRef(a, 'refs/remotes/origin/HEAD'), '');
  assert.equal(refSha(b, 'refs/remotes/origin/HEAD'), git(b, 'rev-parse', 'origin/HEAD'));
});
test('remotes, with several URLs, push URLs and quoting', () => {
  const d = repo(); assert.deepEqual(remotesOf(d), []);
  git(d, 'remote', 'add', 'origin', 'git@github.com:o/r.git'); git(d, 'remote', 'add', 'box', 'dokku@h1:app');
  git(d, 'remote', 'set-url', '--add', '--push', 'box', 'dokku@h2:app'); git(d, 'remote', 'set-url', '--add', '--push', 'box', 'dokku@h3:app');
  git(d, 'remote', 'set-url', '--add', 'origin', 'https://example.com/a;b#c');
  const all = (n, ...f) => git(d, 'remote', 'get-url', '--all', ...f, n).split('\n');
  assert.deepEqual(remotesOf(d), ['box', 'origin'].map((n) => ({ name: n, urls: all(n), push: all(n, '--push') })));
});
test('layouts it does not know throw, so the caller asks git', () => {
  const add = (text) => { const d = repo(); fs.appendFileSync(path.join(d, '.git/config'), text); return d; };
  for (const t of ['[include]\n\tpath = x\n', '[url "git@h:"]\n\tinsteadOf = gh:\n', '[remote "a"] url = x\n', '[remote "a"]\n\turl = x\\\ny\n']) assert.throws(() => remotesOf(add(t)), Unknown, t);
  const w = repo(); fs.writeFileSync(path.join(w, '.git/config.worktree'), ''); assert.throws(() => remotesOf(w), Unknown);
  const r = repo(); fs.mkdirSync(path.join(r, '.git/reftable')); assert.throws(() => branchNames(r), Unknown);
  const bare = path.join(root, 'bare.git'); execFileSync('git', ['init', '-q', '--bare', bare]); assert.throws(() => gitDirs(bare), Unknown);
});
test('branch names git refuses', () => {
  const names = ['main', 'a/b', 't1-x', 'a.b', 'a@b', '-', 'x-', 'é', '', 'a b', 'a..b', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[b', 'a\\b', '/a', 'a/', 'a//b', '.a', 'a/.b', 'a.', 'a.lock', 'a.lock/b', 'a@{b', 'a\x7f'];
  for (const n of names) assert.equal(badRefName(n), spawnSync('git', ['check-ref-format', `refs/heads/${n}`]).status !== 0, JSON.stringify(n));
});
