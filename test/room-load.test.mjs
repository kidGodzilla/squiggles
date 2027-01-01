// a failed read during a refresh left the lead tab blank: no office, a chat box of no size, no live updates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../ui/room.js', import.meta.url), 'utf8');
const body = /^async function load\(\) \{[\s\S]*?^\}$/m.exec(src)[0];
const hist = /^const LOADING = [\s\S]*?^\/\/ What a working squiggle/m.exec(src)[0]; // wantHist and what it needs

// The real load() against a stub page; answers(path, nth call of that path) stands in for the server.
// Histories load for the chats on screen: both, unless a test says otherwise.
const room = (answers, open = ['boss', 'ann']) => {
  const S = { sq: {}, order: [], officeIds: open }, seen = {}, toasts = [], applied = [];
  const api = async (path) => {
    const p = path.split('?')[0]; seen[p] = (seen[p] || 0) + 1;
    return answers(p, seen[p]);
  };
  const stubs = {
    S, B: { view: 'lead' }, api, asMe: () => 'human=', toast: (m) => toasts.push(m), apply: (id, ev) => applied.push([id, ev]),
    showLimit() {}, setModels() {}, rxPower() {}, roomGen() {}, renderStage() {}, paintTile() {}, renderJoinCast() {},
    lastStep() {}, lateLooks() {}, renderPresent() {}, esc: (t) => t,
    document: { querySelectorAll: () => [], getElementById: () => null }, window: {}, setTimeout: (f) => queueMicrotask(f),
  };
  const load = new Function(...Object.keys(stubs), `${hist}\n${body}; return { load, wantHist, wantOlder };`)(...Object.values(stubs));
  return { ...load, S, seen, toasts, applied };
};
const team = [{ id: 'boss', name: 'Boss', lead: true }, { id: 'ann', name: 'Ann' }];
const server = (over) => async (p, n) => {
  const r = over(p, n); if (r !== undefined) { if (r instanceof Error) throw r; return r; }
  if (p === '/squiggles') return team.map((s) => ({ ...s }));
  if (p.endsWith('/events')) return [{ type: 'said' }];
  return {};
};

test('a failed list read: load waits for the list, so the lead is known when it resolves', async () => {
  const r = room(server((p, n) => (p === '/squiggles' && n <= 2 ? new Error('connection refused') : undefined)));
  await r.load();
  assert.equal(r.seen['/squiggles'], 3);
  assert.deepEqual(r.S.order, ['boss', 'ann']);
  assert.equal(r.toasts.length, 1, 'one word about it, not one per retry');
});
test('an error body in place of the list counts as a failed read', async () => {
  const r = room(server((p, n) => (p === '/squiggles' && n === 1 ? { error: 'busy' } : undefined)));
  await r.load();
  assert.deepEqual(r.S.order, ['boss', 'ann']);
});
test('one history failing once is retried and the room loads whole', async () => {
  const r = room(server((p, n) => (p === '/squiggles/ann/events' && n === 1 ? { error: 'read failed' } : undefined)));
  await r.load();
  assert.deepEqual(r.applied.map(([id]) => id).sort(), ['ann', 'boss']);
  assert.deepEqual(r.toasts, []);
});
test('one history that keeps failing costs that history and says so', async () => {
  const r = room(server((p) => (p === '/squiggles/ann/events' ? new Error('connection refused') : undefined)));
  await r.load();
  assert.equal(r.seen['/squiggles/ann/events'], 3);
  assert.deepEqual(r.applied.map(([id]) => id), ['boss']);
  assert.match(r.toasts.join(), /Ann/);
});
test('a chat not on screen loads its history when something shows it, once', async () => {
  const r = room(server(() => undefined), ['boss']);
  await r.load();
  assert.equal(r.seen['/squiggles/ann/events'], undefined);
  await Promise.all([r.wantHist('ann'), r.wantHist('ann')]); await r.wantHist('ann');
  assert.equal(r.seen['/squiggles/ann/events'], 1);
  assert.deepEqual(r.applied.map(([id]) => id), ['boss', 'ann']);
});
test('a history that failed is asked again the next time it is opened', async () => {
  const r = room(server((p, n) => (p === '/squiggles/ann/events' && n <= 3 ? new Error('connection refused') : undefined)), []);
  await r.load(); await r.wantHist('ann'); assert.equal(r.applied.length, 0);
  await r.wantHist('ann'); assert.equal(r.applied.length, 1);
});
test('a message that lands while its history is on the way shows once, after it', async () => {
  const one = { ts: 1, k: 'say', text: 'one' }, two = { ts: 2, k: 'say', text: 'two' }, three = { ts: 3, k: 'say', text: 'three' };
  let r; r = room(server((p) => { if (p !== '/squiggles/ann/events') return; r.S.late.ann.push(two, three); return [one, two]; }), []);
  await r.load(); await r.wantHist('ann');
  assert.deepEqual(r.applied.map(([, ev]) => ev.text), ['one', 'two', 'three']);
});
test('older messages come once, when the first part did not hold them all', async () => {
  const evs = (n) => Array.from({ length: n }, (_, i) => ({ ts: 200 - n + i, k: 'say', text: `m${200 - n + i}` }));
  const r = room(server((p, n) => (p === '/squiggles/ann/events' ? evs(n === 1 ? 60 : 150) : undefined)), []);
  await r.load(); await r.wantHist('ann'); assert.equal(r.applied.length, 60);
  await Promise.all([r.wantOlder('ann'), r.wantOlder('ann')]); await r.wantOlder('ann');
  assert.equal(r.seen['/squiggles/ann/events'], 2); assert.equal(r.applied.length, 60 + 150);
  assert.deepEqual(r.S.hist.ann, [], 'the lines drawn before went first');
});
test('a chat whose first part is all of it asks for nothing more', async () => {
  const r = room(server(() => undefined), []);
  await r.load(); await r.wantHist('ann'); await r.wantOlder('ann'); assert.equal(r.seen['/squiggles/ann/events'], 1);
});
test('older messages that fail to load say so, keep the chat, and are asked again', async () => {
  const evs = Array.from({ length: 60 }, (_, i) => ({ ts: i, k: 'say', text: `m${i}` }));
  const r = room(server((p, n) => (p === '/squiggles/ann/events' ? (n > 1 && n <= 4 ? new Error('connection refused') : evs) : undefined)), []);
  await r.load(); await r.wantHist('ann'); await r.wantOlder('ann');
  assert.match(r.toasts.join(), /older messages of Ann/); assert.equal(r.applied.length, 60);
  await r.wantOlder('ann'); assert.equal(r.seen['/squiggles/ann/events'], 5); assert.equal(r.toasts.length, 1);
});
test('a page you leave lets go of its event stream, and loads afresh when you come back', () => {
  // Browsers keep a left page for "back"; six streams held that way stopped every later request.
  const on = {}; let closed = 0, reloads = 0; class EventSource { close() { closed++; } }
  new Function('EventSource', 'addEventListener', 'location', 'asMe', `${/^function listen\(\) \{[\s\S]*?^\}$/m.exec(src)[0]}; listen();`)(EventSource, (n, f) => (on[n] = f), { reload: () => reloads++ }, () => 'human=');
  on.pageshow({ persisted: false }); assert.deepEqual([closed, reloads], [0, 0]);
  on.pagehide({}); assert.equal(closed, 1); on.pageshow({ persisted: true }); assert.equal(reloads, 1);
});
test('live updates start even if load throws', () => {
  assert.match(src, /GATE\.then\(\(\) => load\(\)\)\.catch\([^\n]*\)\.then\(\(\) => \{ listen\(\);/);
});
