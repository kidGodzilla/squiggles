import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { worktreeRoots } from '../codex/worktree-roots.mjs';

test('Codex uses the same overridden worktree folder as the board', async () => {
  const previous = process.env.AGENTS_WT;
  const configured = path.join(os.tmpdir(), 'configured-worktrees');
  process.env.AGENTS_WT = configured;
  try {
    const { WT } = await import('../board.mjs?worktree-override');
    assert.equal(WT, configured);
    const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
    assert.match(server, /\bWT\s*\} from ['"]\.\/board\.mjs['"]/);
    assert.match(server, /worktreeRoots\(home\(s\.cwd\), WT\)/);
  } finally {
    if (previous === undefined) delete process.env.AGENTS_WT;
    else process.env.AGENTS_WT = previous;
  }
});

test('selects only the registered linked checkout and admin directory for the same repo under wt', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-roots-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const p = (...parts) => path.join(root, ...parts);
  const cwd = p('repo'), common = p('repo', '.git'), home = p('wt');
  const own = p('wt', 'task own'), admin = p('repo', '.git', 'worktrees', 'task-own');
  const stray = p('wt', 'stray'), other = p('wt', 'other'), outside = p('wt-other', 'outside');
  const otherGit = p('other-repo', '.git');
  const otherAdmin = path.join(otherGit, 'worktrees', 'other');
  const alias = p('wt', 'alias');
  for (const dir of [own, admin, stray, other, outside, otherAdmin]) fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(outside, alias);
  const run = (dir, command, ...args) => {
    if (command === 'worktree') return [cwd, own, other, outside, alias].map((w) => `worktree ${w}\0HEAD placeholder\0\0`).join('');
    if (args.at(-1) === '--git-common-dir') return (dir === other ? otherGit : common) + '\n';
    if (dir === own) return admin + '\n';
    if (dir === other) return otherAdmin + '\n';
    throw new Error('not a linked worktree');
  };
  const roots = worktreeRoots(cwd, home, { run });
  assert.deepEqual(roots, [common, own, admin]);
  for (const denied of [home, stray, other, otherAdmin, outside, alias]) {
    assert.ok(!roots.some((allowed) => denied === allowed || denied.startsWith(allowed + path.sep)), denied);
  }
  assert.deepEqual(worktreeRoots(cwd, p('missing'), { run }), [common]);
});

test('unchanged cwd and model reuse Codex only while the root set matches', async () => {
  const vm = await import('node:vm');
  const src = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  const lifecycle = src.slice(src.indexOf('const serverSig ='), src.indexOf('function codexServer('));
  const state = { proc: null, cx: null };
  let stops = 0;
  const { serverSig, freshServer } = vm.runInNewContext(lifecycle + '\n({ serverSig, freshServer })', {
    R: () => state, emit() {},
  });
  const s = { cwd: '/repo', model: 'fixture-model' };
  const base = ['/repo/.git'], added = [...base, '/home/wt/task', '/repo/.git/worktrees/task'];
  const keep = (roots) => (state.cx = { sig: serverSig(s, roots), proc: { kill: () => { stops++; } } });
  const start = keep(base);
  assert.equal(freshServer(s, serverSig(s, base)), start);
  state.proc = {};
  assert.equal(freshServer(s, serverSig(s, added)), start);
  assert.equal(stops, 0);
  state.proc = null;
  assert.equal(freshServer(s, serverSig(s, added)), null);
  assert.equal(stops, 1);
  const expanded = keep(added);
  assert.equal(freshServer(s, serverSig(s, [...added].reverse())), expanded);
  assert.equal(freshServer(s, serverSig(s, base)), null);
  assert.equal(stops, 2);
});

test('a bare repo planted in the working folder grants Codex no folder it names', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-roots-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'cwd'), target = path.join(root, 'other-repo.git');
  for (const dir of ['objects', 'refs']) {
    fs.mkdirSync(path.join(cwd, dir), { recursive: true });
    fs.mkdirSync(path.join(target, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(cwd, 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(cwd, 'commondir'), target + '\n');
  assert.deepEqual(worktreeRoots(cwd, path.join(root, 'wt')), []);
});
