// A typed message shows at once and says where it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ui = (f) => fs.readFileSync(new URL(`../ui/${f}`, import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const box = { setTimeout, clearTimeout };
vm.runInNewContext(`${ui('sending.js')}\nthis.sendTracker = sendTracker; this.SEND_WORDS = SEND_WORDS;`, box);
const { sendTracker, SEND_WORDS } = box;

// A post the test answers by hand, and every state each line went through.
const rig = (slow = 5000) => {
  const posts = [], seen = [], gone = [];
  const t = sendTracker({ slow, post: (p) => new Promise((ok, no) => posts.push({ p, ok, no })), show: (p) => seen.push(p.state), gone: (p) => gone.push(p) });
  return { t, posts, seen, gone };
};
const tick = () => new Promise((r) => setImmediate(r));

test('a message shows before the server answers, and says Sent once it has', async () => {
  const { t, posts, seen, gone } = rig();
  const p = t.add('lead', 'hello', []);
  assert.deepEqual(seen, ['sending']);
  posts[0].ok('ok'); await tick();
  assert.deepEqual(seen, ['sending', 'sent']);
  assert.equal(t.of('lead').length, 1);
  t.echoed('lead', 'hello');
  assert.deepEqual(gone, [p]); assert.equal(t.of('lead').length, 0);
});

test('a slow send says so, and an answer after that still lands', async () => {
  const { t, posts, seen } = rig(5);
  t.add('lead', 'hello', []);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(seen, ['sending', 'slow']);
  posts[0].ok('ok'); await tick();
  assert.deepEqual(seen, ['sending', 'slow', 'sent']);
});

test('a refused or lost send says Not sent, and trying again goes back through sending', async () => {
  for (const fail of [(x) => x.no(new Error('network')), (x) => x.ok({ error: 'bad image' })]) {
    const { t, posts, seen } = rig();
    const p = t.add('lead', 'hello', ['data:image/png;base64,AA']);
    fail(posts[0]); await tick();
    assert.equal(p.state, 'failed');
    t.go(p);
    assert.equal(posts[1].p.images.length, 1);
    posts[1].ok('ok'); await tick();
    assert.deepEqual(seen, ['sending', 'failed', 'sending', 'sent']);
  }
});

test('the copy can beat the answer, and no state comes after it', async () => {
  const { t, posts, seen, gone } = rig(5);
  t.add('lead', 'hello', []);
  t.echoed('lead', 'hello');
  await new Promise((r) => setTimeout(r, 30));
  posts[0].ok('ok'); await tick();
  assert.deepEqual(seen, ['sending']); assert.equal(gone.length, 1);
});

test('a failed line goes when the copy shows it landed after all', async () => {
  const { t, posts, gone } = rig();
  t.add('lead', 'hello', []);
  posts[0].no(new Error('reply lost')); await tick();
  t.echoed('lead', 'hello');
  assert.equal(gone.length, 1);
});

test('the same words twice clear in order, and only in their own chat', async () => {
  const { t, gone } = rig();
  const a = t.add('lead', 'yes', []), b = t.add('lead', 'yes', []), c = t.add('ops', 'yes', []);
  t.echoed('ops', 'no'); assert.equal(gone.length, 0);
  t.echoed('lead', 'yes');
  assert.deepEqual(gone, [a]); assert.deepEqual([...t.of('lead')], [b]); assert.deepEqual([...t.of('ops')], [c]);
});

test('every state has words', () => {
  for (const s of ['sending', 'slow', 'sent', 'failed']) assert.ok(SEND_WORDS[s], s);
});

test('the chat box sends through the tracker, loaded before the room', () => {
  const html = ui('index.html');
  assert.ok(html.indexOf('/ui/sending.js') > 0 && html.indexOf('/ui/sending.js') < html.indexOf('/ui/room.js'));
  const wire = ui('room.js').split('function wireChat')[1];
  assert.match(wire.slice(0, wire.indexOf('ta.addEventListener')), /sends\.add\(id, t, images\)/);
});

test('the poll that held messages up skips merges and never overlaps', () => {
  const load = ui('review.js').split('async function loadBlocked')[1].split('\n}')[0];
  assert.match(load, /\/needs\?merges=0/);
  assert.match(load, /if \(blockedBusy\) return/);
  assert.match(server, /searchParams\.get\('merges'\) === '0' \? \[\] : await board\.merges\(\)/);
});

test('only your own copy clears a line: someone else saying the same words does not', () => {
  assert.match(ui('room.js'), /live && line\.cls === 'm you'\) sends\.echoed\(id, ev\.text\)/);
});

test('a dropped line goes without saying Sent, and extra fields ride on it', async () => {
  const { t, posts, seen, gone } = rig();
  const p = t.add('team', 'Lunch?', [], { ts: 5, toLead: true, id: 'ignored' });
  assert.equal(p.ts, 5); assert.equal(p.toLead, true); assert.equal(p.id, 'team');
  t.drop(p); posts[0].ok({ ask: true }); await tick();
  assert.deepEqual(seen, ['sending']); assert.deepEqual(gone, [p]); assert.equal(t.of('team').length, 0);
  t.drop(p); assert.equal(gone.length, 1);
});

test('a copy with its password hidden still clears the line that was sent, and no other', () => {
  const { t, gone } = rig();
  const other = t.add('lead', 'use postgres://app:made-up@db/main for tests', []);
  const p = t.add('lead', 'use postgres://app:made-up@db/main today', []);
  t.echoed('lead', 'use postgres://app:[hidden]@db/main today');
  assert.deepEqual(gone, [p]);
  t.echoed('lead', 'something [hidden] else');
  assert.deepEqual(gone, [p]);
  t.echoed('lead', 'use postgres://app:[hidden]@db/main for tests');
  assert.deepEqual(gone, [p, other]);
});
