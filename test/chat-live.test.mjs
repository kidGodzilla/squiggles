// End to end: the Chat routes and CLI (channels, read, post) in a temp room with a stub `claude`.
// HOME and SQUIGGLES_HOME are the temp room: nothing here touches the live room.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'chat-')));
const HOME = path.join(room, 'home'), APP = path.join(room, 'app'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inbox = (id) => { try { return fs.readFileSync(path.join(HOME, `inbox-${id}.jsonl`), 'utf8'); } catch { return ''; } };
async function until(fn, what, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${typeof what === 'function' ? what() : what}`);
}
const port = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => res(p)); }); });

// A turn reports its context on an assistant event, then ends IDLE. `/compact` answers the way the real CLI does.
const stub = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const home = process.env.HOME, id = process.env.AGENTS_ID, sid = 'stub-' + id;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let buf = '', n = 0;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    fs.appendFileSync(path.join(home, 'inbox-' + id + '.jsonl'), l + '\\n');
    out({ type: 'system', subtype: 'init', session_id: sid });
    if (l.includes('/compact')) { out({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 60000 } }); out({ type: 'result', subtype: 'success', result: '', session_id: sid, usage: {}, total_cost_usd: 0.5 + n }); continue; }
    n++; const k = n;
    // 'slow' holds the reply until the test drops go-<id> in HOME, so it can act while the turn runs (a fixed delay lost to a slow CLI under load).
    const reply = () => {
      out({ type: 'assistant', message: { id: 'm' + k, content: [{ type: 'text', text: 'IDLE: nothing new' }], usage: { input_tokens: 5, cache_read_input_tokens: id === 'big' ? 60000 : 1000, cache_creation_input_tokens: 0 } } });
      out({ type: 'result', subtype: 'success', result: 'IDLE: nothing new', session_id: sid, usage: {}, total_cost_usd: k });
    };
    const go = path.join(home, 'go-' + id);
    const held = () => { try { fs.unlinkSync(go); reply(); } catch { setTimeout(held, 50); } };
    if (l.includes('slow')) held(); else reply();
  }
});
process.stdin.on('end', () => process.exit(0));
`;

let server, base, log = '';
const PAGE = { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin' };
// A fresh connection per request: execFileSync blocks this loop, so a pooled socket can outlive the server's keep-alive and die on reuse.
const request = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => {
  const q = http.request(url, { method, headers, agent: false }, (res) => {
    let t = ''; res.setEncoding('utf8'); res.on('data', (d) => { t += d; });
    const get = (k) => { const v = res.headers[k.toLowerCase()]; return Array.isArray(v) ? v.join(', ') : v ?? null; };
    res.on('end', () => ok({ status: res.statusCode, ok: res.statusCode < 300, headers: { get }, json: async () => JSON.parse(t), text: async () => t }));
  });
  q.on('error', no); q.end(body);
});
const go = (id) => fs.writeFileSync(path.join(HOME, `go-${id}`), '');
const api = (p, b, headers = {}) => request(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });
const wake = (id, text) => api(`/api/squiggles/${id}/send`, { text, from: 'harness' });
const up = () => request(`${base}/api/humans`).then((r) => r.ok).catch(() => false);

before(async () => {
  fs.mkdirSync(HOME); fs.mkdirSync(APP); fs.mkdirSync(BIN);
  // The code only: never the board, journals, runs or research.
  const DIRS = new Set(['assets', 'bin', 'claude', 'codex', 'cursor', 'muse', 'pi', 'prompts', 'ui', 'voice']);
  for (const f of fs.readdirSync(REPO, { withFileTypes: true })) {
    if (f.isDirectory() ? DIRS.has(f.name) : f.name.endsWith('.mjs') || f.name === 'package.json') fs.cpSync(path.join(REPO, f.name), path.join(APP, f.name), { recursive: true });
  }
  if (fs.existsSync(path.join(REPO, 'node_modules'))) fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(APP, 'node_modules'));
  for (const [id, extra] of [['boss', { lead: true, name: 'Boss' }], ['iris', { name: 'Iris' }], ['bob', { name: 'Bob' }], ['hid', { name: 'Hid', private: true }]]) {
    const d = path.join(DATA, 'squiggles', id); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'squiggle.json'), JSON.stringify({ name: id, ...extra, role: 'Test', cwd: '~', every: 0, paused: true, permissionMode: 'auto' }));
    fs.writeFileSync(path.join(d, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(d, 'journal.md'), '');
  }
  fs.writeFileSync(path.join(DATA, 'goals.json'), JSON.stringify({ active: [{ id: 'g1', title: 'Goal one', owner: 'bob', due: '2026-12-01' }, { id: 'g0', title: 'Another goal', owner: 'iris' }], hold: [], todo: [], done: [] }));
  fs.writeFileSync(path.join(DATA, 'tasks.json'), JSON.stringify({ last: 1, tasks: [{ id: 't1', title: 'x', status: 'doing', goal: 'g1', owner: 'bob' }] }));
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  const p = await port(); base = `http://127.0.0.1:${p}`; PAGE.origin = base;
  server = spawn(process.execPath, ['server.mjs'], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME, SQUIGGLES_HOME: DATA, PORT: String(p), PATH: `${BIN}:${process.env.PATH}` } });
  server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  await until(up, () => `server up: ${log.slice(-400)}`);
});
after(async () => {
  if (await up()) await api('/api/quit', { now: true }, PAGE).catch(() => {});
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => { server.on('exit', r); setTimeout(r, 3000); }); }
  await sleep(500);
  fs.rmSync(room, { recursive: true, force: true });
});


const cli = (...args) => { try { return execFileSync(process.execPath, [path.join(APP, 'bin', 'agents.mjs'), ...args], { env: { PATH: process.env.PATH, HOME, SQUIGGLES_HOME: DATA, PORT: new URL(base).port }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `ERR ${e.stderr}${e.stdout}`; } };
const get = (p) => request(base + p, { headers: PAGE }).then((r) => r.json());

test('channels: #team, #lead, goals by due date, DMs A-Z by name with status words', async () => {
  const c = await get('/api/chat/channels?all=1'); // every channel; the owner's own list is the lists test below
  assert.deepEqual(c.channels.map((x) => x.id), ['team', 'lead', 'goal:g1', 'goal:g0']);
  assert.deepEqual(c.dms.map((x) => x.id), ['dm:owner', 'dm:bob', 'dm:hid', 'dm:iris']);
  assert.ok(c.dms.filter((x) => x.kind === 'squiggle').every((x) => x.status === 'off'), 'paused fixtures read off');
  const out = cli('channels', '--all');
  assert.match(out, /Channels\n  #team\n  #lead\n  #Goal one  \(#g1\)/); assert.match(out, /Bob  off  \(@bob\)/);
});

test('post routes: #team asks first, --lead sends to the lead, a goal wakes its owner, @name wakes only them', async () => {
  assert.match(cli('post', '#team', 'anyone?'), /No one named\. Send to Lead\?/);
  assert.equal(inbox('boss'), '');
  assert.match(cli('post', '#team', 'anyone?', '--lead'), /posted in team, woke boss/);
  assert.match(cli('post', '#g1', 'status of t1?'), /posted in goal:g1, woke bob/);
  assert.match(cli('post', '#g0', 'hi @bob'), /posted in goal:g0, woke bob/);
  assert.match(cli('post', '@iris', 'hello'), /posted in dm:iris, woke iris/);
  await until(() => inbox('bob').includes('status of t1?') && inbox('bob').includes('hi @bob') && inbox('boss').includes('anyone?') && inbox('iris').includes('hello'), () => log.slice(-600));
  assert.ok(!inbox('iris').includes('hi @bob'), 'a goal post with an @name wakes only that name');
  assert.match(cli('post', '#nope', 'x'), /no active goal nope/);
});

test('read: a goal channel holds its posts and the replies; #team; a DM', async () => {
  await until(async () => (await get('/api/chat/read?ch=goal:g1')).messages.some((m) => m.kind === 'status'), 'reply landed');
  const g1 = (await get('/api/chat/read?ch=%23g1')).messages;
  assert.deepEqual(g1.map((m) => [m.room, m.kind, m.from.id]), [['bob', 'msg', 'terminal'], ['bob', 'msg', 'bob'], ['bob', 'status', 'bob']]);
  assert.equal(g1[0].ch, 'goal:g1'); assert.equal(g1[2].status, 'idle');
  const g0 = (await get('/api/chat/read?ch=goal:g0')).messages;
  assert.deepEqual(g0.filter((m) => m.kind === 'msg' && m.from.kind === 'terminal').map((m) => m.text), ['hi @bob']);
  assert.match(cli('read', '#team'), /terminal \(to boss\): anyone\?/);
  assert.match(cli('read', '@iris'), /terminal \(to iris\): hello[\s\S]*IDLE/);
  assert.match(cli('read', '#g1', '1'), /^\S+ \S+  bob: IDLE: nothing new\n?$/);
});

test('post --image: the picture goes with the post and shows in the channel, as in the 1:1', async () => {
  const png = path.join(room, 'dot.png');
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
  assert.match(cli('post', '@iris', 'see this', '--image', png), /posted in dm:iris, woke iris/);
  assert.match(cli('post', '@iris', '--image', png), /posted in dm:iris, woke iris/, 'a picture alone is a post');
  await until(async () => (await get('/api/chat/read?ch=dm:iris')).messages.filter((m) => m.imgs?.length).length === 2, () => log.slice(-600));
  const m = (await get('/api/chat/read?ch=dm:iris')).messages.find((x) => x.text === 'see this');
  assert.match(m.imgs[0], /^\/files\/chat-.*\.png$/);
  // PDFs go too, keeping their name; other files are refused before anything is sent.
  const pdf = path.join(room, 'Floor plan.pdf'); fs.writeFileSync(pdf, '%PDF-1.4 plan');
  assert.match(cli('post', '@iris', 'the plan', '--image', pdf), /posted in dm:iris, woke iris/);
  await until(async () => (await get('/api/chat/read?ch=dm:iris')).messages.some((x) => x.text === 'the plan'), () => log.slice(-600));
  const p = (await get('/api/chat/read?ch=dm:iris')).messages.find((x) => x.text === 'the plan');
  assert.match(p.imgs[0], /^\/files\/chat-\d{14}-[a-z0-9]{4}-floor-plan\.pdf$/);
  assert.match(cli('post', '@iris', '--image', path.join(room, 'x.zip')), /--image must be an image/);
});

test('lists: the owner sees what they joined; join, star, mute, open, close and leave from the CLI; a page post joins', async () => {
  const c = await get('/api/chat/channels');
  assert.deepEqual([c.channels.map((x) => x.id), c.dms.map((x) => x.id), c.starred], [['team', 'lead'], [], []]);
  assert.deepEqual(c.more.channels.map((x) => x.id), ['goal:g1', 'goal:g0']);
  assert.match(cli('channels', 'join', '#g1'), /join #g1: 3 channels/);
  assert.match(cli('channels', 'star', '#g1'), /1 starred/);
  assert.match(cli('channels', 'mute', '#team'), /1 muted/);
  assert.match(cli('channels', 'open', '@iris'), /1 direct messages/);
  let out = cli('channels');
  assert.match(out, /Starred\n  #Goal one  \(#g1\)\nChannels\n  #team  muted\n  #lead\nDirect messages\n  Iris  off  \(@iris\)\nMore \(not in the sidebar\): #g0, @owner, @bob, @hid/);
  assert.match(cli('channels', 'open', '#team'), /open is for direct messages/);
  cli('channels', 'leave', '#g1'); cli('channels', 'close', '@iris');
  out = cli('channels'); assert.ok(!/Starred|Iris/.test(out), out);
  // A page with a session cookie is the owner; the CLI above was the terminal, which never changes their list.
  const set = await api('/api/passcode', { op: 'set', code: 'demo-code-not-real' }, PAGE); PAGE.cookie = (set.headers.get('set-cookie') || '').split(';')[0];
  const r = await api('/api/chat/post', { ch: 'goal:g0', text: 'joining by posting', human: 'owner' }, PAGE);
  assert.equal(r.status, 200);
  assert.deepEqual((await get('/api/chat/channels')).channels.map((x) => x.id), ['team', 'lead', 'goal:g0']);
  await api('/api/squiggles/bob/send', { text: 'a 1:1 note', from: 'owner', human: 'owner' }, PAGE);
  assert.deepEqual((await get('/api/chat/channels')).dms.map((x) => x.id), ['dm:bob']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(DATA, 'chat-lists.json'), 'utf8')).owner.muted, ['team']);
});

test('lists: a reply to a DM reopens it for whoever wrote; a goal made on the page joins its channel', async () => {
  // PAGE carries the owner's session cookie from the test above.
  await api('/api/squiggles/iris/send', { text: 'slow one', from: 'owner', human: 'owner' }, PAGE);
  assert.ok((await get('/api/chat/channels')).dms.some((x) => x.id === 'dm:iris'), 'sending opens it');
  cli('channels', 'close', '@iris');
  assert.ok(!(await get('/api/chat/channels')).dms.some((x) => x.id === 'dm:iris'), 'closed while the turn runs');
  go('iris');
  await until(async () => (await get('/api/chat/channels')).dms.some((x) => x.id === 'dm:iris'), () => log.slice(-600));
  // A wake from the harness is no one's DM: closing iris again stays closed through its reply.
  cli('channels', 'close', '@iris'); await wake('iris', 'slow wake'); go('iris');
  await until(() => !fs.existsSync(path.join(HOME, 'go-iris')), 'slow wake replied'); await sleep(1000);
  assert.ok(!(await get('/api/chat/channels')).dms.some((x) => x.id === 'dm:iris'));
  const g = await (await api('/api/goals', { op: 'add', title: 'Page goal' }, PAGE)).json();
  assert.ok((await get('/api/chat/channels')).channels.some((x) => x.id === 'goal:' + g.id), 'the creator joins');
  cli('goal', 'add', 'Terminal goal');
  assert.ok(!(await get('/api/chat/channels')).channels.some((x) => x.id === 'goal:terminal-goal'), 'the terminal is no one');
});

test('custom channels: made by CLI, in both lists; plain posts wake no one, @names wake with the last lines; private stays hidden', async () => {
  // PAGE carries the owner's session cookie from the tests above; Ann is a second person on the page.
  await api('/api/humans', { op: 'add', name: 'Ann' }, PAGE);
  const annList = () => get('/api/chat/channels?human=ann');
  assert.match(cli('channels', 'create', 'Launch plan', '--purpose', 'ship it', '--add', 'ann,bob'), /made #launch-plan, added ann, bob/);
  assert.ok((await get('/api/chat/channels')).channels.some((x) => x.id === 'ch:launch-plan'), "in the creator's list");
  assert.ok((await annList()).channels.some((x) => x.id === 'ch:launch-plan'), "in the added person's list");
  assert.match(cli('channels', 'create', 'team'), /#team is taken/);
  assert.match(cli('channels', 'create', 'g1'), /#g1 is taken/);
  const bobBefore = inbox('bob').length;
  assert.match(cli('post', '#launch-plan', 'first plain line'), /woke no one/);
  await sleep(500); assert.equal(inbox('bob').length, bobBefore, 'a plain post wakes nobody');
  assert.match(cli('post', '#launch-plan', '@bob what do you think'), /woke bob/);
  await until(() => inbox('bob').length > bobBefore, () => log.slice(-600));
  const woke = inbox('bob').slice(bobBefore);
  assert.match(woke, /what do you think/);
  assert.match(woke, /Posted in #launch-plan/);
  assert.match(woke, /first plain line/, 'the last lines go with it');
  const read = cli('read', '#launch-plan');
  assert.match(read, /created #launch-plan/); assert.match(read, /first plain line/);
  // Private: the owner and Bob only. Ann can't see it, read it or post in it.
  assert.match(cli('channels', 'create', 'Secret room', '--private', '--add', 'bob'), /made #secret-room \(private\), added bob/);
  assert.ok(!(await get('/api/chat/channels?all=1&human=ann')).channels.some((x) => x.id === 'ch:secret-room'), 'hidden from a non-member');
  assert.ok((await get('/api/chat/channels?all=1')).channels.some((x) => x.id === 'ch:secret-room'), 'the owner sees it');
  const r = await api('/api/chat/post', { ch: 'ch:secret-room', text: 'let me in', human: 'ann' }, PAGE);
  assert.notEqual(r.status, 200);
  // Naming someone outside a private channel is refused: nothing sent, nothing in the log, nothing in their 1:1.
  const irisBefore = inbox('iris').length;
  assert.match(cli('post', '#secret-room', 'secret plan alpha'), /woke no one/);
  assert.match(cli('post', '#secret-room', '@iris look at this'), /Iris isn't in #secret-room, which is private/);
  const page = await api('/api/chat/post', { ch: 'ch:secret-room', text: '@bob @iris both of you' }, PAGE);
  assert.notEqual(page.status, 200);
  await sleep(500); assert.equal(inbox('iris').length, irisBefore, 'Iris got nothing');
  assert.doesNotMatch(cli('read', '#secret-room'), /look at this|both of you/);
  assert.doesNotMatch(cli('read', '@iris'), /look at this|both of you|secret plan/);
  assert.match(cli('channels', 'add', '#secret-room', 'iris'), /iris/i);
  assert.match(cli('post', '#secret-room', '@iris now you can'), /woke iris/, 'once added, naming works');
  await until(() => inbox('iris').slice(irisBefore).includes('secret plan alpha'), () => log.slice(-600));
  // Rename keeps the id; archive makes it read-only.
  assert.match(cli('channels', 'rename', '#launch-plan', 'Launch'), /rename #launch: done/);
  assert.match(cli('channels', 'archive', '#launch-plan'), /archive #launch: done/);
  assert.match(cli('post', '#launch-plan', 'too late'), /archived/);
});

test("a new person's sidebar lists #lead and the squiggles that aren't paused", async () => {
  await api('/api/humans', { op: 'add', name: 'Tom' }, PAGE);
  const file = path.join(DATA, 'squiggles', 'iris', 'squiggle.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), paused: false }));
  const c = await get('/api/chat/channels?human=tom');
  assert.deepEqual([c.channels.map((x) => x.id), c.dms.map((x) => x.id)], [['team', 'lead'], ['dm:owner', 'dm:iris']]);
  assert.ok(c.more.dms.some((x) => x.id === 'dm:bob'), 'a paused one stays in search');
});
