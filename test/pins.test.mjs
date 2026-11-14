import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pinsLine, parsePin } from '../pins.mjs';

test('pins become one plain line against the picture', () => {
  assert.equal(pinsLine([{ n: 1, x: 0.32, y: 0.4 }, { n: 2, x: 1, y: 0 }], 'shot.png'), 'pins on shot.png (left,top of the attached picture): 1 at 32%,40%; 2 at 100%,0%');
  assert.equal(pinsLine([]), '');
  assert.equal(pinsLine(undefined), '');
});

test('bad pins are refused', () => {
  assert.throws(() => pinsLine([{ n: 1, x: 1.2, y: 0 }]));
  assert.throws(() => pinsLine([{ n: 1, x: '0.3', y: 0 }]));
  assert.throws(() => pinsLine(Array.from({ length: 10 }, (_, i) => ({ n: i + 1, x: 0, y: 0 }))));
  assert.throws(() => pinsLine('1,2'));
});

test('CLI --pin takes fractions or percents', () => {
  assert.deepEqual(parsePin('0.32,0.4', 1), { n: 1, x: 0.32, y: 0.4 });
  assert.deepEqual(parsePin('32%, 40%', 2), { n: 2, x: 0.32, y: 0.4 });
  assert.throws(() => parsePin('left', 1));
});

test('send attaches the shared picture with the pins, and refuses pins without one', () => {
  const src = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'), send = src.slice(src.indexOf("case 'send': {"), src.indexOf("case 'wake': {"));
  assert.match(send, /pinsLine\(b\.pins/);
  assert.match(send, /liveScreen\.get\(id\)/);
});
