import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createBoard } from '../board.mjs';

test('waiting is a task status that needs who or what it waits on', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waiting-')), b = createBoard(dir, () => {});
  const t = b.taskOp({ op: 'add', title: 'x' }), get = () => b.tasks().find((y) => y.id === t.id);
  assert.throws(() => b.taskOp({ op: 'move', id: t.id, status: 'waiting' }), /who or what/);
  assert.throws(() => b.taskOp({ op: 'move', id: t.id, status: 'waiting', note: '  ' }), /who or what/);
  b.taskOp({ op: 'move', id: t.id, status: 'waiting', note: 'vendor support ticket' });
  assert.equal(get().status, 'waiting'); assert.equal(get().note, 'vendor support ticket');
  b.taskOp({ op: 'move', id: t.id, status: 'waiting' }); // already waiting: keeps its note
  assert.equal(get().note, 'vendor support ticket');
  assert.ok(b.STATUSES.includes('waiting'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('blocked naming the user is refused for squiggles; teammates and the user still can', () => {
  for (const userName of ['Sam', undefined]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocked-')), b = createBoard(dir, () => {}, { userName }), who = userName || 'the user';
    const t = b.taskOp({ op: 'add', title: 'x' }), get = () => b.tasks().find((y) => y.id === t.id);
    assert.throws(() => b.taskOp({ op: 'move', id: t.id, status: 'blocked', note: `needs ${who} to sign in`, bySquiggle: true }), /isn't for reaching .*waiting/);
    assert.equal(get().status, 'todo');
    b.taskOp({ op: 'move', id: t.id, status: 'blocked', note: 'waits on ops: the Samsung box', bySquiggle: true });
    assert.equal(get().status, 'blocked');
    b.taskOp({ op: 'move', id: t.id, status: 'blocked', note: `${who}: parked till Jan` }); // the user, or the UI
    assert.equal(get().status, 'blocked');
    b.taskOp({ op: 'move', id: t.id, status: 'waiting', note: `${who}: sign in`, bySquiggle: true });
    assert.equal(get().status, 'waiting');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a BLOCKED turn report naming the user ends idle with where requests go', async () => {
  const { blockedReport } = await import('../board.mjs');
  const r = blockedReport({ status: 'blocked', note: 'need Sam to sign in' }, 'Sam');
  assert.equal(r.status, 'idle'); assert.match(r.note, /not BLOCKED.*pick ask.*need Sam/);
  assert.equal(blockedReport({ status: 'blocked', note: 'the user must sign in' }).status, 'idle');
  assert.equal(blockedReport({ status: 'blocked', note: 'Zo\u00eb (dev) must reply' }, 'Zo\u00eb (dev)').status, 'idle');
  for (const st of [{ status: 'blocked', note: 'ops must restore the Samsung box' }, { status: 'done', note: 'told Sam' }]) assert.deepEqual(blockedReport(st, 'Sam'), st);
});
