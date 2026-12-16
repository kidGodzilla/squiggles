// End to end: a real server in a temp room with a stub `claude`. A BLOCKED line or a task blocked on a teammate wakes them once
// and the sender waits on them; naming nobody, the lead hears. The user's list stays empty throughout.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot } from './room.mjs';

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'blocked-')));
const HOME = path.join(d, 'home'), BIN = path.join(d, 'stub');
// Ends its turn with whatever follows "end with "; `move <id>: <note>;` first moves that task to blocked.
const stub = `#!${process.execPath}
const fs = require('fs'), path = require('path'), id = process.env.AGENTS_ID;
const port = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(d, 'config.json'))}, 'utf8')).port;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let buf = '';
process.stdin.on('data', async (x) => {
  buf += x; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    fs.appendFileSync(path.join(process.env.HOME, 'inbox-' + id + '.jsonl'), l + '\\n');
    const mv = l.match(/move (t\\d+): ([^;]+);/);
    if (mv) await fetch('http://127.0.0.1:' + port + '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'move', id: mv[1], status: 'blocked', note: mv[2] }) });
    const end = l.match(/end with ((?:BLOCKED|WAITING|IDLE|DONE): [^"\\\\]+)/);
    out({ type: 'system', subtype: 'init', session_id: 'stub-' + id });
    out({ type: 'result', subtype: 'success', result: end ? end[1] : 'IDLE: nothing', session_id: 'stub-' + id, usage: {}, total_cost_usd: 0 });
  }
});
process.stdin.on('end', () => process.exit(0));
`;
let room, base;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inbox = (id) => { try { return fs.readFileSync(path.join(HOME, `inbox-${id}.jsonl`), 'utf8'); } catch { return ''; } };
const count = (id, re) => (inbox(id).match(re) || []).length;
const until = async (fn, what) => { for (const end = Date.now() + 30000; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; } throw new Error(`timed out: ${what}\n${JSON.stringify(await squiggles())}\n${room.out.slice(-600)}`); };
const get = (p) => fetch(base + p).then((r) => r.json());
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const squiggles = async () => { const r = await get('/api/squiggles'); return (Array.isArray(r) ? r : r.squiggles).map((s) => ({ id: s.id, status: s.status, note: s.note })); };
const say = async (id, text) => assert.equal((await post(`/api/squiggles/${id}/send`, { text, from: 'harness' })).status, 200);
const ended = (id, re) => until(async () => { const s = (await squiggles()).find((x) => x.id === id); return re.test(`${s.status}: ${s.note}`); }, `${id} ended as ${re}`);

before(async () => {
  for (const x of [HOME, BIN]) fs.mkdirSync(x, { recursive: true });
  for (const [id, name, lead] of [['lead', 'Lead', true], ['admin', 'Cora'], ['ops', 'Hugo'], ['logs', 'Echo'], ['apps', 'Juno']]) {
    const s = path.join(d, 'squiggles', id); fs.mkdirSync(s, { recursive: true });
    fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name, role: 'Test', cwd: '~', every: 0, paused: false, permissionMode: 'auto', ...(lead && { lead }) }));
    fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  }
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  room = await boot(d, {}, { HOME, PATH: `${BIN}:${process.env.PATH}` });
  assert.ok(room.up, room.out); base = `http://127.0.0.1:${room.port}`;
});
after(() => room?.stop());

test('BLOCKED on a teammate wakes them, the sender waits on them, the user and the lead see nothing', async () => {
  await say('admin', 'end with BLOCKED: the deploy token restored, from Hugo');
  await until(() => inbox('ops').includes('deploy token'), 'Hugo was woken');
  assert.match(inbox('ops'), /Blocked on you: the deploy token restored/);
  await ended('admin', /^waiting: on Hugo: the deploy token/);
  assert.deepEqual(await get('/api/needs?merges=0'), []);
  await sleep(1500);
  assert.doesNotMatch(inbox('lead'), /deploy token/);
});

test('the next wake says the same thing: heard once, and WAITING on them stands', async () => {
  await say('admin', 'end with BLOCKED: Hugo must get the deploy token restored');
  await ended('admin', /^waiting: on Hugo: Hugo must/);
  await say('admin', 'end with WAITING: the deploy token from Hugo');
  await ended('admin', /^waiting: the deploy token from Hugo/);
  await sleep(1000);
  assert.equal(count('ops', /deploy token/g), 1);
});

test('BLOCKED naming nobody goes to the lead, never to the user', async () => {
  await say('logs', 'end with BLOCKED: no idea who owns the parking sensor');
  await until(() => inbox('lead').includes('parking sensor'), 'the lead was woken');
  assert.deepEqual(await get('/api/needs?merges=0'), []);
});

test('a task moved to blocked on a teammate reads waiting and asks them once', async () => {
  const t = await (await post('/api/tasks', { op: 'add', title: 'Ship the kiosk', owner: 'apps' })).json();
  assert.ok(t.id, JSON.stringify(t));
  await say('apps', `move ${t.id}: a kiosk certificate from Hugo; end with BLOCKED: a kiosk certificate from Hugo`);
  await until(() => inbox('ops').includes('kiosk certificate'), 'Hugo was asked');
  await ended('apps', /^waiting: on Hugo/);
  const task = JSON.parse(fs.readFileSync(path.join(d, 'tasks.json'), 'utf8')).tasks.find((x) => x.id === t.id);
  assert.equal(task.status, 'waiting'); assert.match(task.note, /^on Hugo/);
  await sleep(1000);
  assert.equal(count('ops', /Blocked on you/g), 2); // the deploy token, and this one once
});
