// Channels people make. Storage, names, members, rename and archive.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChatRooms, slugify, nameRefusal } from '../chat-rooms.mjs';
import { channelId, channels, streamFor, route } from '../chat.mjs';

const fresh = () => createChatRooms(fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-')));
const nameOf = (x) => x[0].toUpperCase() + x.slice(1);

test('names: lowercase hyphens, 40 at most; reserved and goal names refused', () => {
  assert.equal(slugify('#Launch Plan!!'), 'launch-plan');
  assert.equal(slugify('x'.repeat(50)).length, 40);
  assert.equal(nameRefusal(''), 'Give it a name');
  assert.equal(nameRefusal('team'), '#team is taken');
  assert.equal(nameRefusal('g1', (s) => s === 'g1'), '#g1 is taken');
  assert.equal(nameRefusal('fine'), '');
});

test('create, add, remove: system rows; private hidden from non-members; only creator or the owner removes', () => {
  const r = fresh();
  const c = r.create({ name: 'Plan', by: 'ann', members: ['bob', 'ann'], nameOf, now: 1 });
  assert.deepEqual([c.slug, c.members, c.added], ['plan', ['ann', 'bob'], ['bob']]);
  assert.throws(() => r.create({ name: 'plan', by: 'bob' }), /#plan is taken/);
  assert.deepEqual(r.rows('ch:plan').map((x) => x.text), ['Ann created #plan', 'Ann added Bob']);
  assert.deepEqual(r.add('ch:plan', ['cy', 'bob'], 'bob', { nameOf }).added, ['cy']);
  assert.throws(() => r.remove('ch:plan', 'cy', 'bob'), /only ann and the owner can/);
  assert.deepEqual(r.remove('ch:plan', 'cy', 'owner', { nameOf }).members, ['ann', 'bob']);
  r.create({ name: 'quiet', private: true, by: 'ann', members: ['bob'] });
  assert.deepEqual(r.list('cy').map((x) => x.slug), ['plan']);
  assert.deepEqual(r.list('bob').map((x) => x.slug), ['plan', 'quiet']);
  assert.throws(() => r.join('ch:quiet', 'cy'), /no channel #quiet/);
  assert.throws(() => r.add('ch:quiet', ['dee'], 'cy'), /only people in #quiet/);
});

test('rename keeps the id; archive makes it read-only; join and leave change members', () => {
  const r = fresh();
  r.create({ name: 'plan', by: 'ann' }); r.create({ name: 'other', by: 'ann' });
  assert.throws(() => r.edit('ch:plan', 'ann', 'name', 'other'), /#other is taken/);
  assert.equal(r.edit('ch:plan', 'ann', 'name', 'Launch', { nameOf }).name, 'launch');
  assert.equal(r.get('ch:plan').slug, 'plan');
  r.join('ch:plan', 'bob'); assert.deepEqual(r.get('ch:plan').members, ['ann', 'bob']);
  r.leave('ch:plan', 'bob'); assert.deepEqual(r.get('ch:plan').members, ['ann']);
  r.post('ch:plan', { kind: 'human', id: 'ann' }, 'hi');
  r.edit('ch:plan', 'owner', 'archive');
  assert.throws(() => r.post('ch:plan', { kind: 'human', id: 'ann' }, 'late'), /archived/);
  assert.throws(() => r.join('ch:plan', 'bob'), /archived/);
});

test('chat.mjs: #name finds a goal first, then a room; rooms list as channels; posts stream; only @names wake', () => {
  const goals = [{ id: 'g1', title: 'Goal one' }], rooms = [{ slug: 'plan', name: 'launch', members: ['ann'], by: 'ann', purpose: 'p' }];
  assert.equal(channelId('#g1', goals, rooms), 'goal:g1');
  assert.equal(channelId('#plan', goals, rooms), 'ch:plan');
  assert.equal(channelId('#launch', goals, rooms), 'ch:plan');
  assert.equal(channelId('ch:plan', goals, rooms), 'ch:plan');
  const c = channels({ squiggles: [], goals, humans: [], rooms });
  assert.ok(c.channels.some((x) => x.id === 'ch:plan' && x.name === '#launch'));
  assert.ok(!channels({ squiggles: [], goals, humans: [], rooms: [{ ...rooms[0], archived: true }] }).channels.some((x) => x.id === 'ch:plan'), 'archived is gone');
  const m = streamFor('ch:plan', { squiggles: [], goals, humans: [], tasks: [], events: () => [], roomRows: () => [{ ts: 1, k: 'sys', text: 'Ann created #plan' }, { ts: 2, k: 'post', from: { kind: 'human', id: 'ann' }, text: 'hi' }] });
  assert.deepEqual(m.map((x) => [x.kind, x.text]), [['system', 'Ann created #plan'], ['msg', 'hi']]);
  const sq = [{ id: 'bob', name: 'Bob' }];
  assert.deepEqual(route('ch:plan', 'just words', { squiggles: sq, goals }).to, []);
  assert.deepEqual(route('ch:plan', 'hey @bob', { squiggles: sq, goals }).to, ['bob']);
});
