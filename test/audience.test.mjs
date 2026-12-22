// Who may read what a private channel's turn writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudience, createHelpers, union } from '../audience.mjs';
import { streamFor } from '../chat.mjs';

const CH = { 'ch:in': { private: true, members: ['owner', 'bob'] }, 'ch:two': { private: true, members: ['owner', 'ann'] }, 'ch:open': { private: false, members: [] } };
const a = createAudience({ get: (id) => CH[id] || null, canSee: (c, who) => !c.private || c.members.includes(who) });

test('only a private channel stamps its turn', () => {
  assert.deepEqual(a.privOf('ch:in'), ['ch:in']);
  for (const ch of ['ch:open', 'ch:gone', 'team', 'goal:g1', undefined]) assert.deepEqual(a.privOf(ch), []);
  assert.deepEqual(union(['x'], undefined, ['x', 'y']), ['x', 'y']);
});

test('a stamped line is whole for people in every channel it came from, gone for others; the page still hears the turn end', () => {
  const say = { ts: 1, k: 'say', text: 'secret', priv: ['ch:in'] };
  assert.deepEqual(a.shownTo(say, 'owner'), { ts: 1, k: 'say', text: 'secret' });
  for (const who of ['ann', '', undefined]) assert.equal(a.shownTo(say, who), null);
  assert.equal(a.shownTo({ ...say, priv: ['ch:in', 'ch:two'] }, 'bob'), null);
  assert.ok(a.shownTo({ ...say, priv: ['ch:in', 'ch:two'] }, 'owner'));
  assert.equal(a.shownTo({ ...say, priv: ['ch:gone'] }, 'owner'), null, 'a channel that is gone hides its lines');
  assert.ok(a.shownTo(say, '', true), 'a squiggle reads its own');
  const end = a.shownTo({ ts: 2, k: 'end', status: 'done', note: 'secret', proactive: ['secret'], priv: ['ch:in'] }, 'ann');
  assert.deepEqual(end, { ts: 2, k: 'end', status: 'done' });
  assert.deepEqual(a.shownTo({ ts: 3, k: 'state', status: 'idle', note: 'secret', priv: ['ch:in'] }, 'ann'), { ts: 3, k: 'state', status: 'idle', note: '' });
  const open = { ts: 4, k: 'say', text: 'hi' }; assert.equal(a.shownTo(open, ''), open);
});

test('a message joins the running turn only when its readers are the same or may read the answer', () => {
  assert.ok(a.joins([], [], 'owner', 'ann'));
  assert.ok(!a.joins([], ['ch:in'], 'owner', 'owner'), 'a private post never joins an open turn');
  assert.ok(a.joins(['ch:in'], ['ch:in'], 'owner', 'owner'));
  assert.ok(a.joins(['ch:in'], [], 'owner', 'owner'));
  assert.ok(!a.joins(['ch:in'], [], 'owner', 'ann'));
  assert.ok(!a.joins(['ch:in'], [], 'mention', 'mention'));
  assert.ok(a.joins(['ch:in'], [], 'harness', 'harness'));
});

test('a message that waited opens its own turn: its answer goes to its channel, not the one that was running', () => {
  const evs = [{ ts: 1, k: 'user', from: 'owner', ch: 'team', text: 'one' }, { ts: 2, k: 'user', from: 'owner', ch: 'ch:in', text: 'two', wait: true }, { ts: 3, k: 'say', text: 'answer one' }, { ts: 4, k: 'end', status: 'done', note: '' },
    { ts: 5, k: 'start', from: 'owner', ch: 'ch:in', text: 'two' }, { ts: 6, k: 'say', text: 'answer two' }, { ts: 7, k: 'end', status: 'done', note: '' }];
  const read = (ch) => streamFor(ch, { events: () => evs, squiggles: [{ id: 'bob', name: 'Bob' }] }).filter((m) => m.kind === 'msg').map((m) => m.text);
  assert.deepEqual(read('ch:in'), ['answer two']); assert.deepEqual(read('team'), ['one', 'answer one']);
  assert.deepEqual(read('dm:bob'), ['one', 'two', 'answer one', 'answer two']);
});

test("a helper agent's lines keep the channels of the turn that started it", () => {
  let turn = ['ch:in']; const h = createHelpers(() => turn);
  const use = (id, name, parent) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
  const line = (id) => h.of({ type: 'assistant', parent_tool_use_id: id, message: { content: [] } });
  h.of(use('a', 'Agent')); turn = [];
  assert.deepEqual(line('a'), ['ch:in']); assert.deepEqual(line(null), [], "the turn's own lines don't");
  h.of(use('b', 'Agent', 'a')); assert.deepEqual(line('b'), ['ch:in'], 'nor does a helper of a helper lose them');
  assert.deepEqual(h.of({ type: 'system', subtype: 'task_started', tool_use_id: 'b' }), ['ch:in']);
  h.of(use('c', 'Agent')); assert.deepEqual(line('c'), []);
  turn = ['ch:two']; assert.deepEqual(line('a'), ['ch:two', 'ch:in']);
  h.of(use('m', 'SendMessage')); turn = [];
  assert.deepEqual(line('c'), ['ch:two'], 'an open helper told something in a private turn keeps that too');
});

// An open turn may message a helper that holds a private channel's words; its reply holds them too.
test("an open turn's message to a private helper brings back that helper's channels", () => {
  let turn = ['ch:in']; const h = createHelpers(() => turn);
  h.of({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Agent', input: {} }] } }); turn = [];
  assert.deepEqual(h.of({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'm', name: 'SendMessage', input: { to: 'a' } }] } }), [], 'the message itself is the open turn\'s');
  assert.deepEqual(h.of({ type: 'assistant', parent_tool_use_id: 'm', message: { content: [] } }), ['ch:in'], 'the helper answering');
  assert.deepEqual(h.of({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'm', content: 'the secret plan' }] } }), ['ch:in'], 'its reply, back in the turn');
  assert.deepEqual(h.of({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ls' }] } }), [], 'other results stay open');
});

// A background helper started open, then told private words, ends by task notification, not tool_result.
test("a background helper's end brings back channels it was told later", () => {
  let turn = []; const h = createHelpers(() => turn);
  h.of({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Agent', input: { run_in_background: true } }] } });
  assert.deepEqual(h.of({ type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'a' }), [], 'started open');
  turn = ['ch:in']; h.of({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'm', name: 'SendMessage', input: { to: 'a' } }] } }); turn = [];
  assert.deepEqual(h.of({ type: 'system', subtype: 'task_notification', task_id: 't1', status: 'completed' }), ['ch:in'], 'its end, in a later open turn');
  assert.deepEqual(h.of({ type: 'system', subtype: 'task_updated', task_id: 't1', patch: { status: 'completed' } }), ['ch:in'], 'the same end as a task update');
  assert.deepEqual(h.of({ type: 'system', subtype: 'task_notification', task_id: 'b9', status: 'completed' }), [], 'an unknown run stays open');
});
