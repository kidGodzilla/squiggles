import test from 'node:test';
import assert from 'node:assert/strict';
import { cursorStderr } from '../cursor/stderr.mjs';

test('Cursor exit summary never clips away the context needed to hide a password', () => {
  const logs = [], stderr = cursorStderr((line) => logs.push(line));
  const password = 'Fixture9Password';
  stderr.push('postgres://app:' + password.slice(0, 7));
  assert.deepEqual(logs, []);
  const line = 'postgres://app:' + password + '@db.example/';
  const padding = 'x'.repeat(4006 - line.length);
  assert.ok((line + padding).slice(-4000).includes(password), 'raw clipping would preserve the exposed value');
  stderr.push(password.slice(7) + '@db.example/' + padding + '\n');
  assert.equal(logs.length, 1);
  const summary = stderr.summary('command failed', 1);
  assert.match(logs[0], /postgres:\/\/app:\[hidden\]@/);
  assert.ok(!logs.join('\n').includes(password));
  assert.ok(!summary.includes(password));
  assert.match(summary, /\[hidden\]@db\.example\/x+: exit 1$/);
  stderr.push('password=' + password);
  assert.match(stderr.summary(null, 1), /password=\[hidden\]: exit 1$/);
});

test('oversized stderr records are dropped whole, and the next line is retained', () => {
  const logs = [], stderr = cursorStderr((line) => logs.push(line));
  stderr.push('postgres://app:' + 'x'.repeat(65536));
  stderr.push('tail\nrate limit reached\n');
  assert.deepEqual(logs, ['[stderr record omitted: too long]', 'rate limit reached']);
  assert.match(stderr.summary(null, 1), /rate limit reached: exit 1$/);
});
