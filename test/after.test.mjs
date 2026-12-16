import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createBoard } from '../board.mjs';

test('after-merge list beside needs; "After merge" refused on needs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'after-'));
  const b = createBoard(dir, () => {});
  const t = b.taskOp({ op: 'add', title: 'x' });
  b.taskOp({ op: 'after', id: t.id, act: 'add', text: 'Run the one-time migration' });
  b.taskOp({ op: 'after', id: t.id, act: 'add', text: 'Deploy repo B' });
  b.taskOp({ op: 'after', id: t.id, act: 'done', n: '1' });
  let x = b.tasks().find((y) => y.id === t.id);
  assert.deepEqual(x.after, [{ t: 'Run the one-time migration', done: true }, { t: 'Deploy repo B', done: false }]);
  assert.equal(x.needs, undefined);
  assert.throws(() => b.taskOp({ op: 'needs', id: t.id, act: 'add', text: 'After merge: curl the page' }), /task after .* add/);
  assert.throws(() => b.taskOp({ op: 'after', id: t.id, act: 'done', n: '9' }), /no after-merge step 9/);
  assert.throws(() => b.taskOp({ op: 'after', id: t.id, act: 'add', text: ' ' }), /after add/);
  b.taskOp({ op: 'after', id: t.id, act: 'drop', n: '1' }); b.taskOp({ op: 'after', id: t.id, act: 'clear' });
  assert.equal(b.tasks().find((y) => y.id === t.id).after, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('merge steps carry an owner and go to them on review and merge', async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steps-')), repo = path.join(dir, 'repo');
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();
  fs.mkdirSync(repo); g('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a'), 'a'); g('add', 'a'); g('commit', '-q', '-m', 'base');
  g('checkout', '-q', '-b', 't1-x'); fs.writeFileSync(path.join(repo, 'b'), 'b'); g('add', 'b'); g('commit', '-q', '-m', 'x'); g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(dir, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'G', repos: [repo] }] }));
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ id: 't1', title: 'x', goal: 'g', owner: 'builder', status: 'doing', after: [{ t: 'Bea syncs the bucket', done: false }, { t: 'Merge t9 first', done: false }] }] }));
  const sq = { ops: 'Bea', builder: 'Builder' }, heard = [];
  const whoIs = (w, namesOnly) => { const k = w.toLowerCase(); if (k === 'owner') return 'owner'; return Object.keys(sq).find((id) => (!namesOnly && id === k) || sq[id].toLowerCase() === k) || null; };
  const b = createBoard(dir, () => {}, { whoIs, onSteps: (x) => heard.push(x) });
  let t = b.tasks()[0];
  assert.equal(t.after[0].who, 'ops'); assert.equal(t.after[1].who, undefined); // old steps tagged from names once
  assert.throws(() => b.taskOp({ op: 'needs', id: 't1', act: 'add', text: 'deploy api first' }), /tag the step's owner/);
  b.taskOp({ op: 'needs', id: 't1', act: 'add', text: 'Bea: deploy api first' });
  b.taskOp({ op: 'needs', id: 't1', act: 'add', text: 'Owner: flip the flag' });
  t = b.tasks()[0]; assert.deepEqual(t.needs, [{ t: 'deploy api first', done: false, who: 'ops' }, { t: 'flip the flag', done: false, who: 'owner' }]);
  assert.equal(heard.length, 0); // not in review yet
  b.taskOp({ op: 'move', id: 't1', status: 'review', branch: 't1-x' });
  assert.deepEqual(heard, [{ id: 't1', title: 'x', list: 'needs', who: 'ops', untagged: false, steps: [{ n: 1, t: 'deploy api first' }] }]);
  heard.length = 0; b.taskOp({ op: 'needs', id: 't1', act: 'add', text: '@builder rebase on main' });
  assert.equal(heard[0].who, 'builder'); assert.deepEqual(heard[0].steps, [{ n: 3, t: 'rebase on main' }]);
  heard.length = 0; await b.merge('t1', 'owner');
  assert.deepEqual(heard.map((x) => [x.who, x.untagged, x.steps.map((y) => y.n)]), [['ops', false, [1]], ['builder', true, [2]]]);
  heard.length = 0; b.taskOp({ op: 'after', id: 't1', act: 'tag', n: '2', who: 'Bea' });
  assert.equal(b.tasks()[0].after[1].who, 'ops'); assert.equal(heard[0].who, 'ops');
  assert.throws(() => b.taskOp({ op: 'after', id: 't1', act: 'tag', n: '2', who: 'nobody' }), /tag 2 with/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a step is a job, never an approval: those go to picks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approve-'));
  const b = createBoard(dir, () => {}, { whoIs: (x) => ({ owner: 'owner', remy: 'ops' })[String(x).toLowerCase()] });
  const t = b.taskOp({ op: 'add', title: 'x' }), add = (op, text) => b.taskOp({ op, id: t.id, act: 'add', text });
  for (const s of ['Owner: approve running `backfill --apply`', 'Owner: Approve the deploy', '1. Owner: sign off on the migration', 'Owner: give the go-ahead for Remy', 'Owner: OK the rollout', 'Remy: please approve this', 'Owner: green-light the sync'])
    for (const op of ['needs', 'after']) assert.throws(() => add(op, s), /pick ask/, s);
  add('after', 'Remy: run `backfill --apply`');
  add('after', 'Owner: open https://example.com/consent and press Approve');
  add('needs', 'Remy: confirm the key is set on every app');
  const x = b.tasks().find((y) => y.id === t.id);
  assert.equal(x.after.length, 2); assert.equal(x.needs.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the squiggle prompt keeps approvals out of the step lists', () => {
  assert.match(fs.readFileSync(new URL('../prompts/squiggle.md', import.meta.url), 'utf8'), /never an approval/);
});

test('a Done that names its step never ticks another one after the list changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'after-'));
  const b = createBoard(dir, () => {}), t = b.taskOp({ op: 'add', title: 'x' }), list = () => b.tasks().find((y) => y.id === t.id).after;
  for (const text of ['Run the one-time migration', 'Deploy the API']) b.taskOp({ op: 'after', id: t.id, act: 'add', text });
  b.taskOp({ op: 'after', id: t.id, act: 'drop', n: '1' });
  assert.throws(() => b.taskOp({ op: 'after', id: t.id, act: 'done', n: 1, step: 'Run the one-time migration' }), /changed: look again/);
  assert.equal(list()[0].done, false);
  b.taskOp({ op: 'after', id: t.id, act: 'done', n: 1, step: 'Deploy the API' });
  assert.equal(list()[0].done, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
