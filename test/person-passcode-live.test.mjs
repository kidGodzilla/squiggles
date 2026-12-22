// End to end: a real server in a temp room. Someone signed in with their own passcode reads and talks as themself,
// whatever name the request claims, and nothing else in the room is theirs to change.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot } from './room.mjs';

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'person-')));
const BIN = path.join(d, 'stub'), ROOM = '24682468', ANA = 'ana-own-code', SAM = 'sam-own-code';
// `code <text>` in a message tries to give ana that passcode from this squiggle's own turn.
const stub = `#!${process.execPath}
const fs = require('fs'), id = process.env.AGENTS_ID;
const port = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(d, 'config.json'))}, 'utf8')).port;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let buf = '';
process.stdin.on('data', async (x) => {
  buf += x; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    const m = l.match(/try code (\\S+) now/);
    if (m) { const r = await fetch('http://127.0.0.1:' + port + '/api/passcode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'person-set', human: 'ana', code: m[1], old: '${ROOM}' }) }); fs.writeFileSync(${JSON.stringify(path.join(d, 'tried'))}, r.status + ' ' + await r.text()); }
    out({ type: 'system', subtype: 'init', session_id: 'stub-' + id });
    out({ type: 'result', subtype: 'success', result: 'IDLE: nothing', session_id: 'stub-' + id, usage: {}, total_cost_usd: 0 });
  }
});
process.stdin.on('end', () => process.exit(0));
`;
let room, base, owner, ana;
const head = (cookie) => ({ 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', origin: base, ...(cookie && { cookie }) });
const post = async (p, b, cookie, headers = head(cookie)) => { const r = await fetch(base + p, { method: 'POST', headers, body: JSON.stringify(b) }); return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], ...(await r.json().catch(() => ({}))) }; };
const get = async (p, cookie) => { const r = await fetch(base + p, { headers: head(cookie) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const enter = async (code) => { const r = await post('/api/passcode', { op: 'unlock', code }); assert.equal(r.status, 200, r.error); return r.cookie; };
const until = async (fn, what) => { for (const end = Date.now() + 60000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const x = await fn(); if (x) return x; } throw new Error(`timed out: ${what}\n${room.out.slice(-600)}`); };

before(async () => {
  for (const x of [BIN, path.join(d, 'home')]) fs.mkdirSync(x, { recursive: true });
  for (const [id, name, lead] of [['lead', 'Lead', true], ['apps', 'Hugo']]) {
    const s = path.join(d, 'squiggles', id); fs.mkdirSync(s, { recursive: true });
    fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name, role: 'Test', cwd: '~', every: 0, paused: false, permissionMode: 'auto', ...(lead && { lead }) }));
    fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  }
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  room = await boot(d, {}, { HOME: path.join(d, 'home'), PATH: `${BIN}:${process.env.PATH}` });
  assert.ok(room.up, room.out); base = `http://127.0.0.1:${room.port}`;
  owner = (await post('/api/passcode', { op: 'set', code: ROOM })).cookie; assert.ok(owner);
  for (const name of ['Ana', 'Sam']) assert.equal((await post('/api/humans', { op: 'add', name }, owner)).status, 200);
  for (const [human, code] of [['ana', ANA], ['sam', SAM]]) { const r = await post('/api/passcode', { op: 'person-set', human, code, old: ROOM }, owner); assert.equal(r.status, 200, r.error); }
  ana = await enter(ANA);
});
after(() => room?.stop());

test('signed in as Ana: the page learns who they are, not who else has a passcode', async () => {
  const s = (await get('/api/passcode', ana)).body;
  assert.equal(s.person, 'ana'); assert.equal(s.ok, true); assert.equal(s.codes, undefined);
  assert.deepEqual((await get('/api/passcode', owner)).body.codes.sort(), ['ana', 'sam']);
  assert.equal((await get('/api/board', ana)).status, 200, 'reading stays open');
});

test('what Ana writes is from Ana, whatever name the request claims', async () => {
  for (const human of ['sam', 'owner', undefined]) {
    // Ana's 1:1 is hers, so she reads it back.
    const text = `hello as ${human}`, r = await post('/api/squiggles/apps/send', { text, human }, ana);
    assert.equal(r.status, 200, r.error);
    const e = await until(async () => (await get('/api/squiggles/apps/events', ana)).body.find((x) => x.k === 'user' && x.text === text), text);
    assert.equal(e.human, 'ana');
  }
  const r = await post('/api/chat/post', { ch: 'apps', text: 'posted line', human: 'sam' }, ana);
  assert.equal(r.status, 200, r.error);
  const p = await until(async () => (await get('/api/squiggles/apps/events', ana)).body.find((x) => x.k === 'user' && x.text === 'posted line'), 'the post');
  assert.equal(p.human, 'ana');
});

test('everything else is refused for Ana and nothing changes', async () => {
  const tasks = (await get('/api/board', owner)).body;
  for (const [p, b] of [['/api/tasks', { op: 'add', title: 'x' }], ['/api/goals', { op: 'add', title: 'x' }], ['/api/merge', { id: 't1' }], ['/api/picks', { op: 'answer', id: 'p1' }], ['/api/asks', { op: 'run', id: 'a1' }], ['/api/defaults', { model: 'x' }], ['/api/room', { name: 'x' }], ['/api/humans', { op: 'add', name: 'Eve' }], ['/api/humans', { op: 'remove', id: 'sam' }], ['/api/restart', {}], ['/api/squiggles/apps/stop', {}], ['/api/share', { on: true }]]) {
    const r = await post(p, b, ana); assert.equal(r.status, 403, p); assert.match(r.error, /read and talk/, p);
  }
  for (const b of [{ op: 'set', code: 'new-code-11' }, { op: 'clear' }, { op: 'local', on: true }, { op: 'person-set', human: 'ana', code: 'new-code-11' }, { op: 'person-remove', human: 'sam' }]) assert.equal((await post('/api/passcode', { ...b, old: ROOM }, ana)).status, 403, b.op);
  assert.equal((await get('/api/asks/can', ana)).body.run, false); assert.equal((await get('/api/asks/can', owner)).body.run, true);
  assert.deepEqual((await get('/api/board', owner)).body, tasks);
  assert.deepEqual((await get('/api/humans', owner)).body.humans.map((h) => h.id), ['owner', 'ana', 'sam']);
});

test('a script or a squiggle can\'t give anyone a passcode, even with the room\'s', async () => {
  const r = await post('/api/passcode', { op: 'person-set', human: 'ana', code: 'script-code-1', old: ROOM }, '', { 'content-type': 'application/json' });
  assert.equal(r.status, 403); assert.match(r.error, /in the browser/);
  assert.equal((await post('/api/squiggles/apps/send', { text: 'try code squiggle-code-1 now' }, owner)).status, 200);
  const got = await until(() => { try { return fs.readFileSync(path.join(d, 'tried'), 'utf8'); } catch { return ''; } }, 'the squiggle to try');
  assert.match(got, /^403 .*Only the owner/);
  for (const code of ['script-code-1', 'squiggle-code-1']) assert.equal((await post('/api/passcode', { op: 'unlock', code })).status, 401);
});

test('removed from the room: the session and its open stream end, and the passcode stops working', async () => {
  const s = await fetch(`${base}/api/stream`, { headers: head(ana), signal: AbortSignal.timeout(60000) }), reader = s.body.getReader();
  assert.equal((await reader.read()).done, false);
  assert.equal((await post('/api/humans', { op: 'remove', id: 'ana' }, owner)).status, 200);
  while (!(await reader.read()).done);
  assert.equal((await get('/api/board', ana)).status, 401);
  assert.equal((await post('/api/passcode', { op: 'unlock', code: ANA })).status, 401);
  assert.equal((await get('/api/board', owner)).status, 200);
});

test('taken off the people list by hand: their next request is locked out, never the owner\'s', async () => {
  const sam = await enter(SAM), file = path.join(d, 'humans.json');
  assert.equal((await get('/api/board', sam)).status, 200);
  fs.writeFileSync(file, JSON.stringify({ humans: JSON.parse(fs.readFileSync(file, 'utf8')).humans.filter((h) => h.id !== 'sam') }));
  assert.equal((await post('/api/chat/post', { ch: 'apps', text: 'still here?' }, sam)).status, 401);
  assert.equal((await get('/api/board', sam)).status, 401);
});
