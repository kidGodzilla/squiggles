import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveMs, liveFeed, LIVE_GAP } from '../live.mjs';
import { screenRefusal, liveViewRefusal } from '../gates.mjs';

test('--live durations: 2m, 90s, 1m30s, bare seconds; nothing else, nothing over 10m', () => {
  assert.equal(liveMs('2m'), 120000); assert.equal(liveMs('90s'), 90000); assert.equal(liveMs('1m30s'), 90000); assert.equal(liveMs('45'), 45000);
  for (const bad of ['', '0', 'm', '2h', 'soon', '-1m']) assert.throws(() => liveMs(bad), /duration/, bad);
  assert.throws(() => liveMs('11m'), /at most 10m/);
});

test('a live feed moves its version only when the picture changes, captures at most once a gap, and stops at until', async () => {
  let t = 0, n = 0, pic = 'a';
  const feed = liveFeed({ ms: 10000, now: () => t, capture: async () => (n++, Buffer.from(pic)) });
  assert.deepEqual(await feed.tick(), { v: 1, until: 10000, done: false });
  assert.equal(feed.png().toString(), 'a');
  await feed.tick(); assert.equal(n, 1, 'no second capture inside the gap');
  t = LIVE_GAP; assert.equal((await feed.tick()).v, 1, 'same picture, same version'); assert.equal(n, 2);
  pic = 'b'; t = 2 * LIVE_GAP; assert.equal((await feed.tick()).v, 2); assert.equal(feed.png().toString(), 'b');
  t = 10000; assert.deepEqual(await feed.tick(), { v: 2, until: 10000, done: true }); assert.equal(n, 3, 'no capture once the time is up');
});

test('a failed capture keeps the last frame and says why', async () => {
  let t = 0, fail = false;
  const feed = liveFeed({ ms: 60000, now: () => t, capture: async () => { if (fail) throw new Error('The Mac is locked'); return Buffer.from('x'); } });
  await feed.tick(); fail = true; t = LIVE_GAP;
  assert.deepEqual(await feed.tick(), { v: 1, until: 60000, done: false, error: 'The Mac is locked' });
  assert.equal(feed.png().toString(), 'x');
});

test('two polls at once share one capture', async () => {
  let n = 0; const feed = liveFeed({ ms: 60000, capture: async () => (n++, await new Promise((r) => setTimeout(r, 20)), Buffer.from('x')) });
  const [a, b] = await Promise.all([feed.tick(), feed.tick()]);
  assert.equal(n, 1); assert.equal(a.v, 1); assert.equal(b.v, 1);
});

test('only the owner and Claude squiggles start a live window', () => {
  assert.equal(screenRefusal({ id: 'kit', kind: 'live', caller: 'kit', claude: false, ownerClaude: true })?.status, 403);
  assert.equal(screenRefusal({ id: 'kit', kind: 'live', caller: 'kit', claude: true, ownerClaude: true }), null);
  assert.equal(screenRefusal({ id: 'kit', kind: 'live', caller: '', ownerClaude: true }), null);
  assert.equal(screenRefusal({ id: 'kit', kind: 'live', caller: 'pip', claude: true, ownerClaude: true })?.status, 403, 'not on another squiggle\'s screen');
});

test('a live window never goes on a non-Claude squiggle\'s screen, whoever starts it', () => {
  assert.equal(screenRefusal({ id: 'kit', kind: 'live', caller: 'lead', lead: true, claude: true, ownerClaude: false })?.status, 403, 'lead');
  assert.equal(screenRefusal({ id: 'kit', kind: 'live', caller: '', ownerClaude: false })?.status, 403, 'owner');
  assert.equal(screenRefusal({ id: 'kit', kind: 'live', caller: '' })?.status, 403, 'fails closed when unset');
});

test('only pages, the owner and Claude squiggles read live frames', () => {
  assert.equal(liveViewRefusal({ caller: 'kit', claude: false })?.status, 403);
  assert.equal(liveViewRefusal({ caller: 'kit' })?.status, 403);
  assert.equal(liveViewRefusal({ caller: 'security', claude: true }), null);
  assert.equal(liveViewRefusal({ caller: '' }), null);
});
