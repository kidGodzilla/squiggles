// Which commands a person's message moves to the background, and when the turn stays open for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, follow, asked, moveRequest, stillMoved, holds } from '../midturn.mjs';

const call = (id, name = 'Bash', input = {}, more = {}) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] }, ...more });
const result = (id, more = {}) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] }, ...more });
const named = (task, id, more = {}) => ({ type: 'system', subtype: 'task_started', task_id: task, tool_use_id: id, description: 'npm test', is_backgrounded: false, ...more });
const moved = (task) => ({ type: 'system', subtype: 'task_updated', task_id: task, patch: { is_backgrounded: true } });
const over = (task) => ({ type: 'system', subtype: 'task_notification', task_id: task, status: 'completed' });

test('a named command moves at once; after it ends nothing is left', () => {
  const m = fresh(); follow(m, call('c1')); follow(m, named('t1', 'c1'));
  assert.equal(asked(m), true); assert.equal(moveRequest(m, 'r1').request.subtype, 'background_tasks');
  follow(m, moved('t1'), { what: 'Run the tests', at: 5 });
  follow(m, { type: 'control_response', response: { request_id: 'r1' } }); follow(m, result('c1'));
  assert.deepEqual(stillMoved(m), { what: 'Run the tests', at: 5 }); assert.equal(m.asking, '');
  follow(m, over('t1')); assert.equal(stillMoved(m), null);
});
test('a message between commands moves the next one, unless a step ended first', () => {
  const m = fresh(); assert.equal(asked(m), false);
  follow(m, call('c1')); assert.equal(follow(m, named('t1', 'c1')), true, 'written while the model was still thinking');
  const k = fresh(); asked(k); follow(k, call('r', 'Read')); follow(k, result('r'));
  follow(k, call('c2')); assert.equal(follow(k, named('t2', 'c2')), false, 'it read the message with that result');
});
test('a step ending beside a command still running keeps the wish', () => {
  const m = fresh(); follow(m, call('c1')); asked(m); follow(m, call('r', 'Read')); follow(m, result('r'));
  assert.equal(follow(m, named('t1', 'c1')), true);
});
test("a subagent's steps, a chosen background run and a timeout's move are not ours", () => {
  const m = fresh(); asked(m); follow(m, result('x', { parent_tool_use_id: 'a' })); assert.equal(m.want, true);
  assert.equal(follow(m, named('t1', 'x', { parent_task_id: 'a1', owned_by_subagent: true })), false);
  assert.equal(follow(m, named('t2', 'y', { is_backgrounded: true })), false); assert.deepEqual(m.fg, {});
  m.want = false; follow(m, named('t3', 'z')); follow(m, moved('t3')); assert.equal(stillMoved(m), null, 'no request of ours was out');
});
test('only a plain, idle or waiting end is held open, and only while it runs', () => {
  const m = fresh(); assert.equal(holds(m, { subtype: 'success' }), false);
  m.moved.t = { what: 'x', at: 1 };
  for (const status of [undefined, 'idle', 'waiting']) assert.equal(holds(m, { subtype: 'success', status }), true);
  for (const status of ['done', 'blocked', 'rethink']) assert.equal(holds(m, { subtype: 'success', status }), false);
  assert.equal(holds(m, { isError: true }), false); assert.equal(holds(m, { subtype: 'error_max_turns' }), false);
});
