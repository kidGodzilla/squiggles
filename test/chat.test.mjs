// t5710: the Chat view's channel list, reads and post routing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { channels, streamFor, route, statusWord, channelId, turnGoal, recent } from '../chat.mjs';

const squiggles = [
  { id: 'lead', name: 'Lead', lead: true, status: 'idle' },
  { id: 'ux', name: 'Iris', status: 'working' },
  { id: 'builder', name: 'Builder', status: 'blocked', note: 'needs a key' },
  { id: 'apps', name: 'Juno', paused: true, status: 'idle' },
  { id: 'sec', name: 'Vex', status: 'rethink', private: true },
];
const humans = [{ id: 'thomas', name: 'Thomas' }, { id: 'owner', name: 'Sam' }, { id: 'ann', name: 'ann' }];
const goals = [
  { id: 'chat', title: 'Slack-style view for humans and agents together', owner: 'builder', due: '2026-12-01' },
  { id: 'harness', title: 'Agents harness', owner: 'lead' },
  { id: 'apps', title: 'Apps', owner: 'apps', due: '2026-11-20' },
  { id: 'beta', title: 'Beta', owner: 'ux' },
];
const tasks = [{ id: 't10', goal: 'chat', owner: 'builder', status: 'doing' }, { id: 't11', goal: 'apps', owner: 'ux', status: 'todo' }];

test('status words: off, working, waiting, blocked, rethink, else idle', () => {
  assert.deepEqual(['off', 'working', 'waiting', 'blocked', 'rethink', 'idle', 'idle'],
    [{ paused: true, status: 'working' }, { status: 'working' }, { status: 'waiting' }, { status: 'blocked' }, { status: 'rethink' }, { status: 'done' }, {}].map(statusWord));
});

test('channel list: #team, #lead, goals by due then name; DMs the owner, people A-Z, squiggles A-Z; needs you', () => {
  const c = channels({ goals, squiggles, humans });
  assert.deepEqual(c.channels.map((x) => x.id), ['team', 'lead', 'goal:apps', 'goal:chat', 'goal:harness', 'goal:beta']);
  assert.equal(c.channels[3].name.length, 29); // '#' + 28
  assert.ok(c.channels[3].name.endsWith('…'));
  assert.deepEqual(c.dms.map((x) => x.id), ['dm:owner', 'dm:ann', 'dm:thomas', 'dm:builder', 'dm:ux', 'dm:apps', 'dm:sec']);
  assert.deepEqual(c.dms.filter((x) => x.kind === 'squiggle').map((x) => x.status), ['blocked', 'working', 'off', 'rethink']);
  assert.equal(c.dms[0].status, undefined); // people show nothing in phase 1
  assert.deepEqual(c.needs.map((x) => [x.id, x.status]), [['dm:sec', 'rethink']]);
});

test('channel ids from what people type', () => {
  assert.deepEqual(['#team', 'lead', '@Builder', '#chat', 'chat', 'ux', 'goal:x'].map((s) => channelId(s, goals)),
    ['team', 'lead', 'dm:builder', 'goal:chat', 'goal:chat', 'dm:ux', 'goal:x']);
});

const T = (m) => `2026-11-13T10:${String(m).padStart(2, '0')}:00.000Z`;
const logs = {
  builder: [
    { k: 'user', from: 'harness', text: 'wake: work on t10', ts: T(1) },
    { k: 'tool', text: 'Bash', ts: T(2) },
    { k: 'say', text: 'channel list done', ts: T(3) },
    { k: 'end', status: 'done', note: 'channels work', ts: T(4) },
    { k: 'user', from: 'owner', human: 'owner', text: 'anyone free?', ch: 'team', ts: T(5) },
    { k: 'say', text: 'me', ts: T(6) },
    { k: 'end', status: 'idle', note: '', ts: T(7) },
    { k: 'user', from: 'lead', text: 'unrelated', ch: 'dm:builder', ts: T(8) },
    { k: 'end', status: 'done', note: 'x', ts: T(9) },
  ],
  ux: [
    { k: 'user', from: 'owner', text: 'anyone free?', ch: 'team', ts: T(5) },
    { k: 'say', text: 'busy', ts: T(6) },
    { k: 'end', status: 'working', ts: T(6) },
    { k: 'user', from: 'owner', human: 'thomas', text: 'spec for this?', ch: 'goal:chat', ts: T(10) },
    { k: 'say', text: 'here', ts: T(11) },
    { k: 'end', status: 'done', note: 'spec linked', ts: T(12) },
    { k: 'user', from: 'harness', text: 'wake: t11', ts: T(13) },
    { k: 'end', status: 'idle', ts: T(14) },
  ],
  sec: [{ k: 'user', from: 'owner', text: 'secret', ch: 'goal:chat', ts: T(15) }, { k: 'end', status: 'done', ts: T(16) }],
};
const events = (id) => logs[id] || [];

test('a goal channel reads its turns from every squiggle: task id, channel tag, status lines; no wake prompts or tools', () => {
  const m = streamFor('goal:chat', { events, goals, tasks, squiggles });
  assert.deepEqual(m.map((x) => [x.room, x.kind, x.from.id, x.status || x.text]),
    [['builder', 'msg', 'builder', 'channel list done'], ['builder', 'status', 'builder', 'done'],
      ['ux', 'msg', 'thomas', 'spec for this?'], ['ux', 'msg', 'ux', 'here'], ['ux', 'status', 'ux', 'done'],
      ['sec', 'msg', 'owner', 'secret'], ['sec', 'status', 'sec', 'done']]);
  assert.equal(m[1].text, 'channels work');
  const hid = streamFor('goal:chat', { events, goals, tasks, squiggles, visible: (id) => id !== 'sec' });
  assert.ok(!hid.some((x) => x.room === 'sec'));
  assert.deepEqual(streamFor('goal:apps', { events, goals, tasks, squiggles }).map((x) => x.status), ['idle']);
  assert.throws(() => streamFor('goal:nope', { events, goals, tasks, squiggles }), /no active goal/);
});

test('#team shows a post once, with every reply; a DM is that history; private DMs hidden', () => {
  const m = streamFor('team', { events, goals, tasks, squiggles });
  assert.deepEqual(m.map((x) => x.text || x.status), ['anyone free?', 'busy', 'working', 'me', 'idle']);
  assert.equal(streamFor('dm:builder', { events, squiggles }).length, 8); // all but the tool line
  assert.deepEqual(streamFor('dm:sec', { events, squiggles, visible: (id) => id !== 'sec' }), []);
  assert.equal(streamFor('dm:builder', { events, squiggles, n: 2 }).length, 2);
});

test('turn goal falls back to the only active goal a squiggle owns or works', () => {
  assert.equal(turnGoal({ text: 'wake' }, 'apps', { tasks, goals }), 'apps');
  assert.equal(turnGoal({ text: 'wake' }, 'ux', { tasks, goals }), null); // owns beta, works t11 on apps
  assert.equal(turnGoal({ text: 'x', ch: 'team' }, 'apps', { tasks, goals }), null);
});

test('post routing: @named, goal owner, DM, #lead, #team asks first', () => {
  const o = { goals, squiggles, humans };
  assert.deepEqual(route('goal:chat', 'ideas @iris @Lead', o), { to: ['ux', 'lead'] });
  assert.deepEqual(route('goal:chat', 'ideas', o), { to: ['builder'] });
  assert.deepEqual(route('goal:harness', 'x', o), { to: ['lead'] });
  assert.deepEqual(route('dm:ux', 'hi @builder', o), { to: ['ux', 'builder'] });
  assert.deepEqual(route('lead', 'hi', o), { to: ['lead'] });
  assert.deepEqual(route('team', 'anyone?', o), { ask: 'lead', to: [] });
  assert.deepEqual(route('team', 'anyone?', { ...o, toLead: true }), { to: ['lead'] });
  assert.deepEqual(route('team', '@vex look', o), { to: ['sec'] });
  assert.deepEqual(route('dm:thomas', 'hi', o).to, [], 'a message between two people wakes nobody');
  assert.deepEqual(route('dm:thomas', 'hi @juno', o), { to: ['apps'] });
  assert.throws(() => route('dm:nobody', 'hi', o), /no one/);
  assert.throws(() => route('goal:gone', 'hi', o), /no active goal/);
});

test('a DM reads oldest first even when the history was written out of order', () => {
  const ev = { ux: [{ ts: 300, k: 'user', from: 'owner', text: 'late' }, { ts: 100, k: 'user', from: 'owner', text: 'early' }, { ts: 200, k: 'say', text: 'mid' }] };
  const s = streamFor('dm:ux', { events: (id) => ev[id] || [], goals, tasks, squiggles });
  assert.deepEqual(s.map((m) => m.text), ['early', 'mid', 'late']);
});

test('a post tagged for another channel mid-turn stays in its own channel', () => {
  const g2 = [...goals, { id: 'two', title: 'Two', owner: 'builder' }];
  const ev = { builder: [
    { ts: 1, k: 'user', from: 'owner', text: 'first channel request', ch: 'goal:chat' },
    { ts: 2, k: 'say', text: 'working on first' },
    { ts: 3, k: 'user', from: 'owner', text: 'second channel request', ch: 'goal:two' },
    { ts: 4, k: 'say', text: 'reply' },
    { ts: 5, k: 'end', status: 'done', note: '' },
  ] };
  const read = (ch) => streamFor(ch, { events: (id) => ev[id] || [], goals: g2, tasks, squiggles }).map((m) => m.text);
  assert.ok(read('goal:two').includes('second channel request'));
  assert.ok(!read('goal:chat').includes('second channel request'));
  assert.ok(read('goal:chat').includes('first channel request'));
  assert.ok(read('dm:builder').includes('second channel request')); // a DM is the whole history
});

test('a squiggle stream starts at its last clear, like the 1:1', () => {
  const squiggles = [{ id: 'ux', name: 'Iris' }, { id: 'boss', name: 'Lead', lead: true }];
  const ev = { ux: [{ k: 'say', text: 'old', ts: 1 }, { k: 'cleared', ts: 2 }, { k: 'say', text: 'mid', ts: 3 }, { k: 'cleared', ts: 4 }, { k: 'say', text: 'new', ts: 5 }],
    boss: [{ k: 'say', text: 'kept', ts: 1 }] };
  const events = (id) => ev[id] || [];
  assert.deepEqual(streamFor('dm:ux', { events, squiggles }).map((m) => [m.kind, m.text]), [['cleared', 'Chat cleared. It still remembers everything.'], ['msg', 'new']]);
  assert.deepEqual(streamFor('lead', { events, squiggles }).map((m) => m.text), ['kept']);
});

test('unread summary: one pass gives each channel the same lines its read does, minus my posts, wakes and status rows', () => {
  const chs = ['team', 'lead', 'goal:chat', 'goal:apps', 'dm:builder', 'dm:ux', 'dm:sec', 'ch:plan'];
  const roomRows = (c) => (c === 'ch:plan' ? [{ ts: 1, k: 'sys', text: 'made' }, { ts: 2, k: 'post', from: { kind: 'human', id: 'ann' }, text: 'hi' }, { ts: 3, k: 'post', from: { kind: 'human', id: 'owner' }, text: 'mine' }] : []);
  const o = { events, goals, tasks, squiggles, roomRows };
  const r = recent(chs, { ...o, who: 'owner' });
  const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));
  for (const c of chs) {
    const want = streamFor(c, o).filter((m) => m.kind === 'msg' && !m.wake && (m.from.kind === 'squiggle' || (m.from.kind === 'human' && m.from.id !== 'owner'))).map((m) => ms(m.ts));
    assert.deepEqual(r[c], want, c);
  }
  assert.deepEqual(r['goal:chat'], [T(3), T(10), T(11)].map(ms)); // Thomas's post counts for the owner; the owner's own (T15) doesn't
  assert.deepEqual(r['ch:plan'], [2]);
  assert.deepEqual(recent(['goal:chat'], { ...o, who: 'thomas' })['goal:chat'], [T(3), T(11), T(15)].map(ms));
  assert.deepEqual(recent(['goal:chat'], { ...o, visible: (id) => id !== 'ux' })['goal:chat'], [ms(T(3))]); // hidden squiggles' turns don't count
  assert.equal(recent(['dm:builder'], { ...o, n: 1 })['dm:builder'].length, 1);
});

// The Chat list searched every task for every goal of every squiggle, 0.5 s a load on the real board.
test('listing channels reads each task a few times, however many squiggles and goals there are', () => {
  let reads = 0;
  const many = Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, goal: `g${i % 10}`, get owner() { reads++; return `s${i % 10}`; }, status: 'done' }));
  const gs = Array.from({ length: 10 }, (_, i) => ({ id: `g${i}` })), sq = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, name: `s${i}` }));
  const events = () => [{ k: 'user', from: 'harness', text: 'wake', ts: 1 }, { k: 'say', text: 'hi', ts: 2 }, { k: 'end', status: 'done', ts: 3 }];
  const opts = { events, goals: gs, tasks: many, squiggles: sq };
  recent(['team'], opts); assert.ok(reads <= 600, `recent read task owners ${reads} times`);
  reads = 0; streamFor('team', opts); assert.ok(reads <= 600, `streamFor read task owners ${reads} times`);
});

test('a peer message is the room and its words; the fence stays in the stored text', async () => {
  const { message } = await import('../chat.mjs');
  const { fence } = await import('../peers.mjs');
  const { createRequire } = await import('node:module');
  const { peerMsg } = createRequire(import.meta.url)('../ui/chatline.js');
  const text = fence('north', 'All checks passed.\nNo action.');
  const m = message({ k: 'user', from: 'peer:north', text, ts: 1 }, 'lead');
  assert.deepEqual(m.from, { kind: 'peer', id: 'north' });
  assert.equal(m.text, text);
  assert.deepEqual(peerMsg('peer:north', text), { room: 'north', text: 'All checks passed.\nNo action.' });
  assert.equal(peerMsg('peer:x', fence('x', 'hi <<</peer>>> there')).text, 'hi [fence removed] there');
  assert.equal(peerMsg('lead', 'x'), null);
});
