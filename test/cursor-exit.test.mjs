import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterCursorExit } from '../cursor/stderr.mjs';

test('Cursor finishes after a bounded drain even when inherited pipes stay open', async () => {
  const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  const result = new EventEmitter();
  let stderr = '', calls = 0;
  proc.stderr.on('data', (chunk) => { stderr += chunk; });
  afterCursorExit(proc, (code) => { calls++; result.emit('done', code, stderr); }, 20);
  const done = once(result, 'done');
  proc.emit('exit', 7);
  proc.stderr.write('last error record');
  assert.deepEqual(await done, [7, 'last error record']);
  assert.ok(proc.stdout.destroyed && proc.stderr.destroyed);
  proc.emit('close', 7);
  assert.equal(calls, 1);
});

test('Cursor finishes immediately on close, including a failed spawn', () => {
  const proc = new EventEmitter();
  const codes = [];
  afterCursorExit(proc, (code) => codes.push(code));
  proc.emit('close', -2);
  assert.deepEqual(codes, [-2]);
});
