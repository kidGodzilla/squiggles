// Over a thin link, every board change sent the whole 6 MB board again, so on a thin link it never landed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Writable } from 'node:stream';
import { FIND_MAX, makeFeed, sendJson, short, zips } from '../board-feed.mjs';

const T = (id, status = 'todo', more = {}) => ({ id, status, title: id, ...more });
const setup = (tasks, boot = 'b1') => { const st = { tasks }; return { st, feed: makeFeed({ goals: () => ({ active: [] }), view: () => st.tasks, boot }) }; };
const ids = (l) => l.map((t) => t.id);

test('a new page gets the open notes first, the finished ones only when asked', () => {
  const { feed } = setup([T('t1'), T('t2', 'done'), T('t3', 'done', { after: [{ text: 'x' }] }), T('t4', 'done', { after: [{ text: 'x', done: true }] })]);
  const b = feed.since('new');
  assert.equal(b.more, true); assert.deepEqual(ids(b.tasks), ['t1', 't3']);
  assert.deepEqual(ids(feed.finished().tasks), ['t2', 't3', 't4']);
  assert.deepEqual(feed.finished().order, ['t1', 't2', 't3', 't4']);
});
test('after that, only what changed, what went and a new order', () => {
  const { st, feed } = setup([T('t1'), T('t2'), T('t3')]); const a = feed.since('new').rev;
  assert.deepEqual(feed.since(a).changed, []);
  st.tasks = [T('t1'), T('t2', 'doing'), T('t3'), T('t4')]; const b = feed.since(a);
  assert.deepEqual(ids(b.changed), ['t2', 't4']); assert.deepEqual(b.gone, []); assert.equal(b.order, undefined);
  st.tasks = [T('t4'), T('t1'), T('t3')]; const c = feed.since(b.rev);
  assert.deepEqual(c.changed, []); assert.deepEqual(c.gone, ['t2']); assert.deepEqual(c.order, ['t4', 't1', 't3']);
  assert.deepEqual(ids(feed.since(a).changed), ['t4'], 'a page further behind still gets all of it');
});
test('a revision from before a restart, or nonsense, starts over', () => {
  const { feed } = setup([T('t1')]);
  for (const rev of ['b0.1', 'b1.99', 'b1.x', 'null', '']) assert.equal(feed.since(rev).more, true, rev);
});

const reply = (headers, v) => new Promise((done) => {
  const parts = [], res = new Writable({ write(c, _, cb) { parts.push(Buffer.from(c)); cb(); }, final(cb) { cb(); done({ head: res.head, body: Buffer.concat(parts) }); } });
  res.req = { headers }; res.writeHead = (code, h) => { res.head = { code, ...h }; }; sendJson(res, v);
});
test('gzip for a page across the network, plain for this Mac', async () => {
  const v = { text: 'word '.repeat(2000) }, gz = { 'accept-encoding': 'gzip, br' };
  const far = await reply({ ...gz, 'x-forwarded-for': '100.64.0.9' }, v), near = await reply(gz, v);
  assert.equal(far.head['content-encoding'], 'gzip'); assert.deepEqual(JSON.parse(zlib.gunzipSync(far.body)), v); assert.ok(far.body.length < 1000);
  assert.equal(near.head['content-encoding'], undefined); assert.deepEqual(JSON.parse(near.body), v);
  assert.equal(zips({ headers: { ...gz, 'x-forwarded-for': 'x' } }, 'image/png', 9999), false);
});

// The page's own merge, run from the source.
const src = fs.readFileSync(new URL('../ui/board.js', import.meta.url), 'utf8');
const page = (answers) => {
  const cut = (a, b) => { const i = src.indexOf(a); assert.ok(i >= 0, `${a} is in board.js`); return src.slice(i, src.indexOf(b, i)); };
  const B = { goals: {}, tasks: [], fresh: new Set(), seen: false, view: 'room', rev: 'new', reads: 0, landed: { board: 0 } }, asked = [], window = { roomFilled: Promise.resolve() };
  const api = async (p) => { asked.push(p); return answers(p); }, no = () => {};
  const code = cut('B.touched = new Map()', '// ---------- Goals: the whiteboard');
  const fns = new Function('B', 'api', 'window', 'holdTicks', 'renderGoals', 'renderTasks', 'linkAll', 'loadUploads', `${code}; return { loadBoard, wantNotes, noteOf };`)(B, api, window, no, no, no, no, no);
  return { B, asked, window, ...fns };
};
const settle = () => new Promise((r) => setTimeout(r, 20));
const served = (feed) => (p) => feed.reply(new URLSearchParams(p.split('?')[1]));

// The page never holds the whole board: open notes short, the rest when something shows it.
test('the page opens with short open notes, then takes what changes', async () => {
  const { st, feed } = setup([T('t1', 'done'), T('t2', 'todo', { note: 'long' }), T('t3', 'done', { parent: 't2', note: 'x' }), T('t4')]), p = page(served(feed));
  await p.loadBoard(); await settle();
  assert.deepEqual(p.B.tasks.map((t) => [t.id, !!t.cut, t.note]), [['t2', true, undefined], ['t3', true, undefined], ['t4', false, undefined]]);
  st.tasks = [T('t1', 'done'), T('t4', 'done'), T('t2', 'todo', { note: 'longer' }), T('t5')]; await p.loadBoard(); await settle();
  assert.deepEqual(p.B.tasks.map((t) => [t.id, t.status, t.note]), [['t2', 'todo', 'longer'], ['t4', 'done', undefined], ['t5', 'todo', undefined]], 'the new copies, in id order, without the dropped t3');
  assert.equal(p.B.total, 4); assert.ok(p.asked.every((x) => x.startsWith('/board?since=')), 'nothing else was asked for');
});
test('a whole note that arrives late neither undoes a newer change nor brings back a dropped note', async () => {
  const { st, feed } = setup([T('t1', 'todo', { note: 'a' }), T('t2', 'todo', { note: 'b' }), T('t3')]); let let_; const late = new Promise((r) => { let_ = r; });
  const p = page((q) => (q.includes('ids=') ? late : served(feed)(q)));
  await p.loadBoard(); const old = feed.some(['t1', 't2']), got = p.wantNotes(['t1', 't2']);
  st.tasks = [T('t1', 'done', { note: 'a2' }), T('t3')]; await p.loadBoard(); let_(old); await got;
  assert.deepEqual(p.B.tasks, st.tasks);
});
test('a server restart: the page starts over with the board the server has', async () => {
  const a = setup([T('t1'), T('t2'), T('t3', 'done')]); let feed = a.feed; const p = page((q) => served(feed)(q));
  await p.loadBoard(); await settle();
  const b = setup([T('t1', 'doing'), T('t3', 'done')], 'b2'); feed = b.feed;
  await p.loadBoard(); await settle(); assert.deepEqual(p.B.tasks, [T('t1', 'doing')]);
});
test('a note is fetched whole once, and one the board lacks is not asked for again', async () => {
  const { feed } = setup([T('t1', 'todo', { note: 'all of it' })]), p = page(served(feed)), reads = () => p.asked.filter((x) => x.includes('ids=')).length;
  await p.loadBoard(); const [x, y] = await Promise.all([p.noteOf('t1'), p.noteOf('t1')]);
  assert.equal(x.note, 'all of it'); assert.equal(y, x); await p.noteOf('t1'); assert.equal(reads(), 1);
  assert.equal(await p.noteOf('t9'), null); assert.equal(await p.noteOf('t9'), null); assert.equal(reads(), 2);
});
test('a note already held whole is not asked for', async () => {
  const { feed } = setup([T('t1')]), p = page(served(feed)); await p.loadBoard(); const n = p.asked.length;
  await p.wantNotes(['t1']); assert.equal((await p.noteOf('t1')).id, 't1'); assert.equal(p.asked.length, n);
});
test('the editor never opens on a short copy: Save would wipe the rest', () => {
  const at = src.indexOf('function editTask('); assert.ok(at > 0);
  const body = src.slice(at), guard = body.indexOf('if (t.cut) return'); assert.ok(guard > 0 && guard < body.indexOf('<textarea'));
});
test('short: long text goes and cut says so; a note with none is sent as it is', () => {
  const a = T('t1'), b = short(T('t2', 'todo', { note: 'n', needs: [], ask: 'why' }));
  assert.equal(short(a), a); assert.deepEqual(b, { ...T('t2'), cut: true });
});
test('open: open notes whole, last week’s finished ones short, older ones left out', () => {
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString(), done = (id, n) => T(id, 'done', { note: 'n', finished: day(n) });
  const { feed } = setup([T('t1', 'todo', { note: 'n' }), done('t2', 1), done('t3', 30)]);
  assert.deepEqual(feed.open().tasks.map((t) => [t.id, !!t.cut]), [['t1', false], ['t2', true]]);
});
test('find: title, note, goal and owner name, newest first, counted past the limit', () => {
  const st = [T('t1', 'done', { note: 'the Pelican' }), T('t2', 'todo', { owner: 'ops' }), T('t3', 'todo', { kind: 'suggestion', why: 'pelican' }), ...Array.from({ length: FIND_MAX + 5 }, (_, i) => T(`t${i + 10}`, 'done', { goal: 'g1' }))];
  const feed = makeFeed({ goals: () => ({ active: [{ id: 'g1', title: 'Heron' }] }), view: () => st, name: (id) => (id === 'ops' ? 'Robin' : 'Nobody') });
  const f = (o) => feed.reply(new URLSearchParams({ find: 1, show: 'all', ...o }));
  assert.deepEqual(ids(f({ q: 'pelican' }).tasks), ['t1']); assert.deepEqual(ids(f({ q: 'robin' }).tasks), ['t2']);
  assert.deepEqual(ids(f({ show: 'suggest', q: 'pelican' }).tasks), ['t3']); assert.deepEqual(ids(f({ owner: 'ops' }).tasks), ['t2']);
  const g = f({ q: 'heron' }); assert.equal(g.count, FIND_MAX + 5); assert.equal(g.tasks.length, FIND_MAX); assert.equal(g.tasks[0].id, `t${FIND_MAX + 14}`);
});
test('an error in place of the board leaves the page as it was', async () => {
  const { feed, st } = setup([T('t1')]); let bad = false; const p = page((q) => (bad ? { error: 'busy' } : served(feed)(q)));
  await p.loadBoard(); bad = true; await p.loadBoard(); assert.deepEqual(p.B.tasks, st.tasks);
});
test('a burst of changes is one read and one more, not a pile', async () => {
  const { feed } = setup([T('t1')]); let open = []; const p = page((q) => (q === '/board?finished' ? feed.finished() : new Promise((r) => open.push(() => r(served(feed)(q))))));
  for (let i = 0; i < 8; i++) p.window.onBoard();
  await settle(); assert.equal(open.length, 1); open.shift()(); await settle(); assert.equal(open.length, 1); open.shift()(); await settle(); assert.equal(open.length, 0);
});

// What the squiggle list carries, and the open chat coming first.
test('the squiggle list leaves out the turn bookkeeping', () => {
  const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /const view = \(s[^)]*\) => \{\n\s+const \{[^}]*\bboard0\b[^}]*\bcharterAt\b[^}]*\} = R\(s\.id\)/);
});
