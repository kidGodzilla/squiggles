// Per-person Chat lists: the 14-day seed, list ops and the sidebar shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedList, applyOp, shapeFor, createChatLists } from '../chat-lists.mjs';

const now = Date.parse('2026-11-14T12:00:00Z'), day = 864e5;
const squiggles = [{ id: 'boss', lead: true }, { id: 'ada' }, { id: 'bo' }, { id: 'iris' }];
const H = {
  boss: [{ k: 'user', from: 'owner', human: 'owner', text: 'hi lead', ts: now - day }],
  ada: [{ k: 'user', from: 'owner', human: 'owner', text: 'old', ts: now - 20 * day }, { k: 'user', from: 'owner', human: 'owner', ch: 'goal:site', text: 'site', ts: now - 2 * day }],
  bo: [{ k: 'user', from: 'harness', text: 'Wake', ts: now }, { k: 'user', from: 'owner', human: 'thomas', text: 'thomas to bo', ts: now }, { k: 'user', from: 'owner', human: 'owner', ch: 'team', text: 'team', ts: now }],
  iris: [{ k: 'user', from: 'owner', human: 'owner', ch: 'dm:iris', text: 'dm', ts: now - 13 * day }, { k: 'user', from: 'owner', human: 'owner', ch: 'goal:old', text: 'stale goal', ts: now - 15 * day }],
};
const events = (id) => H[id] || [];

test('The owner seeds #team, #lead, goals and DMs from the last 14 days only', () => {
  const l = seedList('owner', { squiggles, events, now });
  assert.deepEqual(l.joined.sort(), ['goal:site', 'lead', 'team']);
  assert.deepEqual(l.dms, ['dm:iris']); // ada only 20 days ago; bo's message was Thomas's; the lead is #lead
  assert.deepEqual([l.starred, l.muted], [[], []]);
});

test('anyone else starts with #team, #lead, the owner and every squiggle that is not paused', () => {
  const l = seedList('thomas', { squiggles: squiggles.map((s) => ({ ...s, paused: s.id === 'bo' })), events, now });
  assert.deepEqual([l.joined, l.dms], [['team', 'lead'], ['dm:owner', 'dm:ada', 'dm:iris']]);
});

test('an older list with no DMs, or only the owner, gets the squiggles once; closing them all sticks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-lists-')), file = path.join(root, 'chat-lists.json');
  const old = { joined: ['team', 'goal:site'], starred: ['goal:site'], muted: ['team'], dms: ['dm:owner'] };
  fs.writeFileSync(file, JSON.stringify({ thomas: old, ann: { ...old, dms: [] }, kim: { ...old, dms: ['dm:bo'] }, owner: { ...old, dms: [] } }));
  const store = createChatLists(root, (h) => seedList(h, { squiggles, events, now })), all = ['dm:owner', 'dm:ada', 'dm:bo', 'dm:iris'];
  assert.deepEqual(store.get('thomas'), { joined: ['team', 'goal:site', 'lead'], starred: ['goal:site'], muted: ['team'], dms: all });
  assert.deepEqual(store.get('ann').dms, all);
  assert.deepEqual(store.get('kim').dms, ['dm:bo'], 'a list with squiggles of their own choosing is left alone');
  assert.deepEqual(store.get('owner').dms, [], "the owner's list never reseeds");
  for (const d of all) store.op('thomas', 'close', d);
  assert.deepEqual(store.get('thomas').dms, []); assert.deepEqual(createChatLists(root, () => assert.fail('no reseed')).get('thomas').dms, []);
  fs.rmSync(root, { recursive: true });
});

test('ops: join/leave are for channels, open/close for DMs; leaving unstars', () => {
  let l = { joined: ['team'], starred: [], muted: [], dms: [] };
  l = applyOp(l, 'join', 'goal:site'); l = applyOp(l, 'star', 'goal:site'); l = applyOp(l, 'mute', 'team');
  assert.deepEqual(l, { joined: ['team', 'goal:site'], starred: ['goal:site'], muted: ['team'], dms: [] });
  assert.deepEqual(applyOp(l, 'leave', 'goal:site').starred, []);
  assert.deepEqual(applyOp(applyOp(l, 'open', 'dm:ada'), 'close', 'dm:ada').dms, []);
  assert.throws(() => applyOp(l, 'open', 'team'), /direct messages/);
  assert.throws(() => applyOp(l, 'join', 'dm:ada'), /channels/);
  assert.throws(() => applyOp(l, 'pin', 'team'), /no list op/);
  assert.deepEqual(applyOp(applyOp(l, 'join', 'team'), 'unmute', 'team').joined, ['team', 'goal:site']); // no duplicates
});

test('shape: sidebar shows joined channels and open DMs, starred on top, the rest under more', () => {
  const all = { needs: [{ id: 'dm:bo' }], channels: [{ id: 'team' }, { id: 'lead' }, { id: 'goal:site' }, { id: 'goal:writing' }], dms: [{ id: 'dm:ada' }, { id: 'dm:iris' }, { id: 'dm:bo' }] };
  const s = shapeFor(all, { joined: ['team', 'goal:site'], starred: ['goal:site', 'dm:iris', 'goal:writing'], muted: ['team'], dms: ['dm:iris', 'dm:ada'] });
  assert.deepEqual(s.needs, [{ id: 'dm:bo' }]);
  assert.deepEqual(s.starred.map((r) => r.id), ['goal:site', 'dm:iris']); // a starred channel you're not in stays out
  assert.deepEqual(s.channels, [{ id: 'team', muted: true }]);
  assert.deepEqual(s.dms.map((r) => r.id), ['dm:ada']);
  assert.deepEqual([s.more.channels.map((r) => r.id), s.more.dms.map((r) => r.id)], [['lead', 'goal:writing'], ['dm:bo']]);
});

test('store: first read seeds and saves once; ops and touch persist per person', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-lists-'));
  let seeds = 0; const store = createChatLists(root, (h) => { seeds++; return seedList(h, { squiggles, events, now }); });
  assert.deepEqual(store.get('owner').dms, ['dm:iris']); store.get('owner'); assert.equal(seeds, 1);
  store.op('owner', 'leave', 'goal:site');
  assert.deepEqual(store.touch('owner', 'goal:site').changed, true);
  assert.equal(store.touch('owner', 'goal:site').changed, false);
  assert.equal(store.touch('owner', 'dm:bo').changed, true);
  const file = JSON.parse(fs.readFileSync(path.join(root, 'chat-lists.json'), 'utf8'));
  assert.deepEqual(file.owner.dms, ['dm:iris', 'dm:bo']); assert.ok(file.owner.joined.includes('goal:site'));
  assert.deepEqual(createChatLists(root, () => assert.fail('no reseed')).get('owner'), file.owner);
  fs.rmSync(root, { recursive: true });
});
