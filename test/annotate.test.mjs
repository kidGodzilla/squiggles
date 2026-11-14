import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRings, parseRing, MAX_RINGS, pruneScreens } from '../annotate.mjs';

test('rings take n,x,y or x,y, as fractions or percents', () => {
  assert.deepEqual(parseRing('2,0.25,0.5', 0), { n: '2', x: 0.25, y: 0.5 });
  assert.deepEqual(parseRing('25%,50%', 2), { n: '3', x: 0.25, y: 0.5 });
  assert.deepEqual(checkRings([{ x: 0, y: 1 }]), [{ n: '1', x: 0, y: 1 }]);
});

test('bad rings are refused with the format', () => {
  for (const r of ['1,1.2,0.5', '0.5', 'a,b,c', '1,0.5,0.5,9', '1234,0.5,0.5', ';rm,0.1,0.1']) assert.throws(() => checkRings([r]), /a ring is n,x,y/, r);
  assert.throws(() => checkRings([]), /at least one/);
  assert.throws(() => checkRings('1,0.5,0.5'), /at least one/);
  assert.throws(() => checkRings(Array(MAX_RINGS + 1).fill('0.5,0.5')), /at most 9/);
});

test('captures over 24 h old leave runs/screens; newer ones, other files and folders stay', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'screens-')), now = Date.now(), old = new Date(now - 25 * 36e5), fresh = new Date(now - 23 * 36e5);
  const put = (n, t) => { const f = path.join(dir, n); fs.writeFileSync(f, 'x'); fs.utimesSync(f, t, t); };
  put('a.png', old); put('b.JPG', old); put('c.png', fresh); put('notes.txt', old);
  fs.mkdirSync(path.join(dir, 'old.png')); fs.utimesSync(path.join(dir, 'old.png'), old, old);
  assert.equal(pruneScreens(dir, 864e5, now), 2);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['c.png', 'notes.txt', 'old.png']);
  assert.equal(pruneScreens(path.join(dir, 'missing')), 0);
  fs.rmSync(dir, { recursive: true });
});
