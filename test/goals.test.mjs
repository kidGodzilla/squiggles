import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createBoard } from '../board.mjs';

test('goal kind: area on, back to goal, bad kind refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goals-'));
  const b = createBoard(dir, () => {});
  const g = b.goalOp({ op: 'add', title: 'Security', tier: 'active' });
  assert.equal(b.goalOp({ op: 'edit', id: g.id, kind: 'area' }).kind, 'area');
  assert.equal(b.goals().active[0].kind, 'area');
  assert.equal(b.goalOp({ op: 'edit', id: g.id, kind: 'goal' }).kind, undefined);
  assert.throws(() => b.goalOp({ op: 'edit', id: g.id, kind: 'forever' }), /kind must be goal or area/);
  assert.equal(b.goalOp({ op: 'edit', id: g.id, note: 'x' }).kind, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('goal edit refuses an empty title', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goals-'));
  const b = createBoard(dir, () => {});
  const g = b.goalOp({ op: 'add', title: 'Security', tier: 'active' });
  assert.throws(() => b.goalOp({ op: 'edit', id: g.id, title: '' }), /needs a title/);
  assert.throws(() => b.goalOp({ op: 'edit', id: g.id, title: '  ' }), /needs a title/);
  assert.equal(b.goals().active[0].title, 'Security');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('goal due: real dates only, clear removes it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goals-'));
  const b = createBoard(dir, () => {});
  const g = b.goalOp({ op: 'add', title: 'Launch', tier: 'active' });
  assert.equal(b.goalOp({ op: 'edit', id: g.id, due: '2028-02-29' }).due, '2028-02-29');
  for (const bad of ['2026-02-30', '2026-04-31', '2026-13-01', 'tomorrow']) assert.throws(() => b.goalOp({ op: 'edit', id: g.id, due: bad }), /YYYY-MM-DD/, bad);
  assert.equal(b.goalOp({ op: 'edit', id: g.id, due: 'clear' }).due, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('goal edit refuses a bare field word as the title', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goals-'));
  const b = createBoard(dir, () => {});
  const g = b.goalOp({ op: 'add', title: 'Security', tier: 'active' });
  for (const w of ['title', 'Title', ' note ']) assert.throws(() => b.goalOp({ op: 'edit', id: g.id, title: w }), /field name/);
  assert.equal(b.goals().active[0].title, 'Security');
  assert.equal(b.goalOp({ op: 'edit', id: g.id, title: 'Title fixes' }).title, 'Title fixes');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('goal repos: a space- or comma-joined entry is saved as separate repos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'goals-'));
  const b = createBoard(dir, () => {});
  const three = ['~/one', '~/two', '~/three'];
  for (const repos of [three, ['~/one ~/two ~/three'], ['~/one, ~/two', ' ~/three '], '~/one ~/two,~/three']) {
    const g = b.goalOp({ op: 'add', title: 'Add', tier: 'active', repos });
    assert.deepEqual(b.goals().active.find((x) => x.id === g.id).repos, three);
    const e = b.goalOp({ op: 'add', title: 'Edit', tier: 'active' });
    assert.equal(e.repos, undefined);
    assert.deepEqual(b.goalOp({ op: 'edit', id: e.id, repos }).repos, three);
    assert.equal(b.goalOp({ op: 'edit', id: e.id, repos: [' '] }).repos, undefined);
  }
  assert.equal(b.goalOp({ op: 'add', title: 'Blank', tier: 'active', repos: [' '] }).repos, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});
