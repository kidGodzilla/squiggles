import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterCursorExit, cursorStderr } from '../cursor/stderr.mjs';

test('Cursor finishes after a bounded drain even when inherited pipes stay open', async () => {
  const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  const result = new EventEmitter();
  let calls = 0;
  const records = [], stderr = cursorStderr((line) => records.push(line));
  proc.stderr.setEncoding('utf8').on('data', stderr.push);
  afterCursorExit(proc, (code, forced) => {
    calls++;
    result.emit('done', stderr.summary(null, code, forced));
  }, 20);
  const done = once(result, 'done');
  proc.emit('exit', 7);
  proc.stderr.write('password=FixturePassword\n');
  proc.stderr.write('incomplete record');
  assert.deepEqual(await done, ['password=[hidden]: exit 7']);
  assert.deepEqual(records, ['password=[hidden]']);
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
