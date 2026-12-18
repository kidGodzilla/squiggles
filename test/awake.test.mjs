// One caffeinate while squiggles work, let go when idle; a sleep that gets past it is logged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createAwake, lastSleep } from '../awake.mjs';
import { createWatches } from '../watches.mjs';

function fakeSpawn() {
  const calls = [];
  const spawn = (cmd, args) => { const c = new EventEmitter(); c.killed = false; c.kill = () => { c.killed = true; }; calls.push({ cmd, args, c }); return c; };
  return { spawn, calls };
}

test('holds one caffeinate while busy, tied to the server, and lets go when idle', () => {
  const f = fakeSpawn();
  const a = createAwake({ spawn: f.spawn, pid: 4242, sleptAt: () => 0 });
  a.set(true); a.set(true);
  assert.equal(f.calls.length, 1);
  assert.deepEqual([f.calls[0].cmd, ...f.calls[0].args], ['caffeinate', '-is', '-w', '4242']);
  assert.ok(a.held());
  a.set(false);
  assert.ok(f.calls[0].c.killed); assert.ok(!a.held());
  a.set(true); assert.equal(f.calls.length, 2);
  f.calls[1].c.emit('exit'); assert.ok(!a.held(), 'a caffeinate that dies is not counted as held');
});

test('logs a sleep that began while held, once, and not one from before', () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'awake-')), 'awake.jsonl');
  let t = 1_000_000, slept = 500_000;
  const a = createAwake({ log, spawn: fakeSpawn().spawn, now: () => t, sleptAt: () => slept });
  a.set(true); t += 60_000; a.set(true);
  slept = t - 1000; a.set(true); a.set(true); a.set(false);
  const rows = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.k), ['hold', 'slept-while-held', 'release']);
  assert.equal(rows[2].mins, 1);
  fs.rmSync(path.dirname(log), { recursive: true });
});

test('reads the last sleep time from sysctl', () => {
  assert.equal(lastSleep(() => '{ sec = 1797551692, usec = 75035 } Fri Dec 18 07:54:52 2026\n'), 1797551692000);
  assert.equal(lastSleep(() => { throw new Error('no sysctl'); }), 0);
});

test('watches report how many are running, so the Mac stays awake through them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awake-w-'));
  const file = path.join(dir, 'watches.json');
  const w = createWatches({ file, outDir: () => dir, guard: () => '', providerFor: () => 'claude' });
  const added = w.add({ owner: 'dee', cmd: 'echo hi', cwd: dir, every: '5m' });
  w.approve(added.id, added.hash);
  const seen = [];
  const exec = (cmd, args, opts, cb) => { const c = new EventEmitter(); c.pid = 1; setTimeout(() => cb(null, 'hi', ''), 5); return c; };
  await w.tick({ exec, onRunning: (n) => seen.push(n) });
  assert.deepEqual(seen, [1, 0]);
  fs.rmSync(dir, { recursive: true });
});
