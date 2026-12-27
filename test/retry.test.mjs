import test from 'node:test';
import assert from 'node:assert/strict';
import { authFailed, nextRetry, retryState, retryable, retryDelay, retryDue, turnFails, turnStarts, turnWorks } from '../retry.mjs';

test('recovery is held in memory and partitioned by conversation audience', () => {
  const runtime = { status: 'idle' };
  const restricted = retryState(runtime, ['room-b', 'room-a']);
  turnStarts(restricted, 'private fixture message');
  turnFails(restricted, 0);
  assert.equal(retryState(runtime, ['room-a', 'room-b']), restricted);
  assert.equal(turnStarts(retryState(runtime, []), 'public fixture message'), 'public fixture message');
  assert.equal(nextRetry(runtime, 30 * MIN), restricted);
  assert.deepEqual(JSON.parse(JSON.stringify(runtime)), { status: 'idle' });
  runtime.proc = {};
  assert.equal(nextRetry(runtime, 30 * MIN), null);
});

const MIN = 60000;

test('sign-in errors are told apart from other failures', () => {
  for (const m of ['Your access token could not be refreshed', 'refresh token was already used', '401 Unauthorized', 'Please log out and sign in again']) assert.ok(authFailed(m), m);
  for (const m of ['', undefined, 'model at capacity', 'You have hit your usage limit']) assert.ok(!authFailed(m), String(m));
  assert.ok(retryable('provider_limit') && retryable('provider_auth'));
  assert.ok(!retryable('interrupted') && !retryable('capacity') && !retryable('error_max_turns'));
});

test('a failed turn keeps its messages and the next turn gets them, oldest first', () => {
  const r = {};
  assert.equal(turnStarts(r, 'one'), 'one');
  r.asking.push('steered'); turnFails(r, 0);
  const next = turnStarts(r, 'two');
  assert.ok(next.indexOf('one') < next.indexOf('steered') && next.indexOf('steered') < next.indexOf('two'));
  turnFails(r, 0);
  assert.deepEqual(r.missed, ['one', 'steered', 'two']);
  assert.match(turnStarts(r, 'retry text', { retry: true }), /one[\s\S]*two[\s\S]*retry text/);
  turnFails(r, 0);
  assert.deepEqual(r.missed, ['one', 'steered', 'two'], 'the retry text itself is never kept');
  turnWorks(r);
  assert.deepEqual(r, {});
  assert.equal(turnStarts(r, 'three'), 'three', 'answered messages are not sent again');
});

test('retries wait 30 minutes, an hour, then every 2 hours, and never start mid-turn', () => {
  assert.deepEqual([0, 1, 2, 9].map(retryDelay), [30, 60, 120, 120].map((m) => m * MIN));
  const r = { status: 'idle' }; assert.ok(!retryDue(r, 0));
  turnFails(r, 0);
  assert.ok(!retryDue(r, 30 * MIN - 1)); assert.ok(retryDue(r, 30 * MIN));
  assert.ok(!retryDue({ ...r, status: 'working' }, 30 * MIN));
  turnFails(r, 0); assert.equal(r.retry.at, 60 * MIN);
});
