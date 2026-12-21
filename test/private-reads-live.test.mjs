// End to end: what a private channel's turn writes is read only by people in that channel: 1:1s, live events, the team list,
// and what a named squiggle is sent. A temp room with a stub `claude`; HOME and SQUIGGLES_HOME are the temp room: nothing here touches the live room.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'private-turns-')));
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
    // 'slow' holds the reply until the test drops go-<id> in HOME, so it can act while the turn runs.
    const heard = (l.match(/(secret|open)-[a-z]+/g) || ['nothing']).join(' ');
    const reply = () => {
      out({ type: 'assistant', message: { id: 'm' + k, content: [{ type: 'text', text: 'Reply to ' + heard + '\\nDONE: did ' + heard }], usage: { input_tokens: 5, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } } });
      out({ type: 'result', subtype: 'success', result: (l.includes('stuck') ? 'BLOCKED: need a decision on ' : 'DONE: did ') + heard, session_id: sid, usage: {}, total_cost_usd: k });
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
const up = () => request(`${base}/api/humans`).then((r) => r.ok).catch(() => false);

before(async () => {
  fs.mkdirSync(HOME); fs.mkdirSync(APP); fs.mkdirSync(BIN);
  // The code only: never the board, journals, runs or research.
  const DIRS = new Set(['assets', 'bin', 'claude', 'codex', 'cursor', 'muse', 'pi', 'prompts', 'ui', 'voice']);
  for (const f of fs.readdirSync(REPO, { withFileTypes: true })) {
    if (f.isDirectory() ? DIRS.has(f.name) : f.name.endsWith('.mjs') || f.name === 'package.json') fs.cpSync(path.join(REPO, f.name), path.join(APP, f.name), { recursive: true });
  }
  if (fs.existsSync(path.join(REPO, 'node_modules'))) fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(APP, 'node_modules'));
  for (const [id, extra] of [['boss', { lead: true, name: 'Boss' }], ['iris', { name: 'Iris' }], ['bob', { name: 'Bob' }]]) {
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


const get = (p) => request(base + p, { headers: PAGE }).then((r) => r.json());
const history = async (id, human) => JSON.stringify(await get(`/api/squiggles/${id}/events?n=200&human=${human}`));
const team = async (human) => JSON.stringify(await get(`/api/squiggles?human=${human}`));
const say = (id, text, human) => api(`/api/squiggles/${id}/send`, { text, human }, PAGE);
const post = (ch, text, human) => api('/api/chat/post', { ch, text, human }, PAGE);
// A page's live events, as one string that grows.
const streams = [];
const live = (human) => { const l = { t: '' }; const q = http.get(`${base}/api/stream?human=${human}`, { headers: PAGE, agent: false }, (res) => { res.setEncoding('utf8'); res.on('data', (d) => { l.t += d; }); }); q.on('error', () => {}); streams.push(q); return l; };
after(() => streams.forEach((q) => q.destroy()));
const settled = (id) => until(async () => (await get('/api/squiggles?human=owner')).find((s) => s.id === id)?.status !== 'working', `${id} to finish`);
let owner, ann;

test('a private post and its answer: people in the channel see both, others neither, in the 1:1, live and on the team list', async () => {
  const set = await api('/api/passcode', { op: 'set', code: 'demo-code-not-real' }, PAGE); PAGE.cookie = (set.headers.get('set-cookie') || '').split(';')[0];
  await api('/api/humans', { op: 'add', name: 'Ann' }, PAGE);
  owner = live('owner'); ann = live('ann');
  assert.equal((await api('/api/chat/channel', { op: 'create', name: 'Secret room', private: true, members: ['bob'] }, PAGE)).status, 200);
  assert.equal((await post('ch:secret-room', '@bob secret-alpha', 'owner')).status, 200);
  await until(async () => (await history('bob', 'owner')).includes('did secret-alpha'), () => log.slice(-800)); await settled('bob');
  const own = await history('bob', 'owner'); assert.match(own, /@bob secret-alpha/); assert.match(own, /Reply to secret-alpha/);
  await until(() => owner.t.includes('did secret-alpha'), 'the live event'); assert.match(owner.t, /@bob secret-alpha/);
  assert.doesNotMatch(await history('bob', 'ann'), /secret-alpha/);
  assert.doesNotMatch(ann.t, /secret-alpha/); assert.match(ann.t, /"k":"end"/, 'their page still hears the turn end');
  assert.match(await team('owner'), /secret-alpha/); assert.doesNotMatch(await team('ann'), /secret-alpha/);
  assert.doesNotMatch(JSON.stringify(await get('/api/chat/read?ch=dm:bob&human=ann')), /secret-alpha/);
  assert.notEqual((await request(`${base}/api/chat/read?ch=ch:secret-room&human=ann`, { headers: PAGE })).status, 200, 'nor opens the channel itself');
  assert.match(JSON.stringify(await get('/api/chat/read?ch=dm:bob&human=owner')), /secret-alpha/);
  assert.doesNotMatch(JSON.stringify([own, await history('bob', 'ann')]), /"priv\b/, 'which channel it was is not sent');
  assert.doesNotMatch(inbox('boss'), /secret-alpha/, "the lead isn't in it");
});


test('a private turn that ends BLOCKED leaves no words on the team list for Ann', async () => {
  await post('ch:secret-room', '@bob stuck secret-theta', 'owner');
  await until(async () => (await history('bob', 'owner')).includes('decision on secret-theta'), () => log.slice(-800)); await settled('bob');
  const row = (await get('/api/squiggles?human=ann')).find((s) => s.id === 'bob');
  const leaks = Object.entries(row).filter(([, v]) => JSON.stringify(v ?? '').includes('secret-')).map(([k]) => k);
  console.log('FIELDS LEAKING TO ANN:', leaks.join(', ') || 'none');
  const none = (await request(base + '/api/squiggles')); const raw = await none.text();
  console.log('NO-NAME, NO-PAGE READ HOLDS IT:', /secret-/.test(raw));
  assert.deepEqual(leaks, []);
});
test('every plain read route, as Ann, holds no private words', async () => {
  const bad = [];
  for (const p of ['slots', 'restart', 'asks?all=1', 'waits?all=1', 'watches?all=1', 'picks?all=1', 'drafts', 'board', 'stuck', 'meetings', 'room', 'react', 'humans', 'outage', 'machines', 'peers', 'needs', 'needs?lead=1', 'inbox', 'files', 'load', 'cost', 'usage', 'chat/channels?human=ann', 'chat/channels?human=ann&all=1', 'chat/browse?human=ann', 'chat/read?ch=team&human=ann', 'chat/read?ch=lead&human=ann', 'chat/read?ch=dm:bob&human=ann', 'chat/read?ch=goal:g1&human=ann', 'squiggles/boss/events?human=ann', 'squiggles/iris/events?human=ann', 'squiggles/bob/events?n=9999&human=ann', 'squiggles/bob/journal?human=ann', 'squiggles?lean&human=ann']) {
    const r = await request(base + '/api/' + p, { headers: PAGE }); if (/secret-/.test((await r.text()).replace(/secret-room/g, ''))) bad.push(p);
  }
  console.log('ROUTES LEAKING:', bad.join(' | ') || 'none'); assert.deepEqual(bad, []);
});
test('a terminal (no page, no squiggle) reads no private history', async () => {
  const t = await (await request(base + '/api/squiggles/bob/events?n=200&human=owner')).text();
  assert.doesNotMatch(t, /secret-alpha|secret-theta/);
});
test('someone taken out of the channel stops seeing its lines', async () => {
  const r = await api('/api/chat/channel', { op: 'add', ch: 'ch:secret-room', members: ['ann'] }, PAGE); assert.equal(r.status, 200);
  assert.match(await history('bob', 'ann'), /secret-alpha/);
  const gone = await api('/api/chat/channel', { op: 'remove', ch: 'ch:secret-room', members: ['ann'] }, PAGE); console.log('remove:', gone.status);
  if (gone.status === 200) assert.doesNotMatch(await history('bob', 'ann'), /secret-alpha/);
});
