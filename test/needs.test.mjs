// The Needs you list keeps only what waits on the user.
import test from 'node:test';
import assert from 'node:assert/strict';
import { needsList, describeNeeds, alertWake, aboutText, findAbout } from '../needs.mjs';

test('needs: asks, open picks, shipped merges, blocked squiggles', () => {
  const l = needsList({
    asks: [{ id: 'a1', by: 'ops', cmd: 'ls', why: 'check', cwd: '/tmp' }],
    picks: [{ id: 'p1', by: 'ux', question: 'Which?', options: [{ label: 'A' }, { label: 'B' }], status: 'open' }, { id: 'p2', by: 'ux', question: 'Old', options: [], status: 'answered' }],
    merges: [
      { id: 't1', owner: 'apps', title: 'ready', shipped: [{ by: 'ux' }], needs: [{ t: 'x', done: true }] },
      { id: 't2', owner: 'apps', title: 'unreviewed' },
      { id: 't3', owner: 'apps', title: 'step open', shipped: [{ by: 'ux' }], needs: [{ t: 'x' }] },
      { id: 't4', owner: 'apps', title: 'conflicts', shipped: [{ by: 'ux' }], conflicts: ['a.js'] },
      { id: 't5', owner: 'apps', title: 'broken', shipped: [{ by: 'ux' }], error: 'no repo' },
    ],
    squiggles: [{ id: 'apps', status: 'blocked', note: 'needs a sign-in' }, { id: 'ops', status: 'blocked', paused: true }, { id: 'ux', status: 'idle' }],
  });
  assert.deepEqual(l.map((n) => `${n.kind}:${n.id}`), ['ask:a1', 'pick:p1', 'merge:t1', 'blocked:apps']);
  assert.deepEqual(l[1].options, ['A', 'B']);
  assert.match(describeNeeds(l), /Merge {2}t1 {2}apps {2}ready {2}\(shipped by ux\)/);
  assert.equal(describeNeeds([]), 'nothing needs you');
});

test('needs: a serious alert note open 2 hours leads the list', () => {
  const now = 10 * 3600e3, h = 3600e3;
  const l = needsList({ now, squiggles: [{ id: 'apps', status: 'blocked', note: 'x' }], tasks: [
    { id: 't1', owner: 'logs', title: 'api 5xx storm', alert: 'serious', alertAt: now - 2 * h, status: 'doing' },
    { id: 't2', owner: 'logs', title: 'fresh', alert: 'serious', alertAt: now - h, status: 'todo' },
    { id: 't3', owner: 'logs', title: 'fixed', alert: 'serious', alertAt: now - 5 * h, status: 'done' },
    { id: 't4', owner: 'logs', title: 'minor', alert: 'normal', alertAt: now - 5 * h, status: 'todo' },
    { id: 't5', owner: 'logs', title: 'plain note', status: 'todo' },
  ] });
  assert.deepEqual(l.map((n) => `${n.kind}:${n.id}`), ['alert:t1', 'blocked:apps']);
  assert.match(describeNeeds(l), /^Alert {2}t1 {2}logs {2}api 5xx storm/);
});

test('alertWake tells the owner what, from whom, and when the user sees it', () => {
  const m = alertWake({ id: 't9', title: 'api 5xx storm', note: '412 vs 20 baseline' }, 'Ann', 'Sam');
  assert.match(m, /^Serious alert t9 from Ann: api 5xx storm\n412 vs 20 baseline/);
  assert.match(m, /2 hours after filing, it joins Sam's Review list/);
  assert.match(alertWake({ id: 't1', title: 'x' }), /joins the user's Review list/);
});

test('needs: a pending watch waits on you, with what the card needs to approve it', () => {
  const l = needsList({ watches: [
    { id: 'wt1', owner: 'logs', cmd: 'ls', cwd: '/tmp', every: 6e5, hash: 'h1', state: 'pending', why: 'count files', runsFor: 'codex' },
    { id: 'wt2', owner: 'logs', cmd: 'pwd', cwd: '/tmp', every: 6e5, hash: 'h2', state: 'on' },
    { id: 'wt3', owner: 'logs', cmd: 'date', cwd: '/tmp', every: 6e5, hash: 'h3', state: 'failing' },
  ] });
  assert.deepEqual(l.map((n) => `${n.kind}:${n.id}`), ['watch:wt1']);
  assert.equal(l[0].by, 'logs'); assert.equal(l[0].cmd, 'ls'); assert.equal(l[0].hash, 'h1'); assert.equal(l[0].every, 6e5); assert.equal(l[0].runsFor, 'codex');
  assert.match(describeNeeds(l), /^Watch {2}wt1 {2}logs {2}count files/);
});
// Ask <owner> and tell --about open the message with the item.
test('findAbout finds a Review item or a task, and aboutText opens the message with it', () => {
  const needs = [{ kind: 'pick', id: 'p9', by: 'ux', text: 'Which mock?\nmore' }, { kind: 'blocked', id: 'ops', by: 'ops', text: 'Need a key' }];
  const tasks = [{ id: 't5', owner: 'builder', title: 'Fix the thing' }];
  assert.equal(aboutText(findAbout('p9', { needs, tasks })), 'About p9 (Which mock?): ');
  assert.deepEqual(findAbout('t5', { needs, tasks }), { kind: 'task', id: 't5', by: 'builder', text: 'Fix the thing' });
  assert.equal(findAbout('ops', { needs, tasks }), null); // a blocked squiggle is not an item id
  assert.equal(findAbout('x1', { needs }), null);
  assert.equal(aboutText({ kind: 'blocked', id: 'ops', text: 'Need a key' }), 'About your blocked status (Need a key): ');
  assert.equal(aboutText({ kind: 'ask', id: 'a1', text: 'x'.repeat(200) }).length, 'About a1 (): '.length + 90);
});
