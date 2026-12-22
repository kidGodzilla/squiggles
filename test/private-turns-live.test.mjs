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
    // 'helper' starts a helper agent and ends the turn with it running; 'later' has that helper speak during this one.
    if (l.includes('helper')) {
      out({ type: 'assistant', message: { id: 'h' + k, content: [{ type: 'tool_use', id: 'tu1', name: 'Agent', input: { description: 'dig' } }], usage: {} } });
      out({ type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'h1', tool_use_id: 'tu1', description: 'dig for ' + heard });
    }
    if (l.includes('later')) out({ type: 'assistant', parent_tool_use_id: 'tu1', message: { id: 's' + k, content: [{ type: 'text', text: 'helper found secret-kappa' }, { type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'echo secret-lambda', description: 'look up secret-lambda' } }], usage: {} } });
    const reply = () => {
      out({ type: 'assistant', message: { id: 'm' + k, content: [{ type: 'text', text: 'Reply to ' + heard + '\\nDONE: did ' + heard }], usage: { input_tokens: 5, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } } });
      out({ type: 'result', subtype: 'success', result: (l.includes('stuck') ? 'BLOCKED: need a decision on ' : 'DONE: did ') + heard, session_id: sid, usage: {}, total_cost_usd: k });
    };
    const go = path.join(home, 'go-' + id);
    const held = () => { try { fs.unlinkSync(go); reply(); } catch { setTimeout(held, 50); } };
    // 'early' says something at once, before the held reply, so a test can tell the start of a turn from its end.
    if (l.includes('early')) out({ type: 'assistant', message: { id: 'e' + k, content: [{ type: 'text', text: 'Started on ' + heard }], usage: {} } });
    if (l.includes('slow')) held(); else reply();
  }
});
process.stdin.on('end', () => process.exit(0));
`;

let server, base, log = '';
const PAGE = { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin' };
// A fresh connection per request : execFileSync blocks this loop, so a pooled socket can outlive the server's keep-alive and die on reuse.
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

test("a squiggle named in that 1:1 isn't sent the private lines unless it's in the channel", async () => {
  await say('bob', 'open-beta', 'owner'); await until(async () => (await history('bob', 'owner')).includes('did open-beta'), 'the open answer'); await settled('bob'); // the owner's 1:1 is their own
  await say('bob', '@iris can you help here', 'owner');
  await until(() => inbox('iris').includes('can you help here'), () => log.slice(-800));
  assert.match(inbox('iris'), /open-beta/, 'open lines still go'); assert.doesNotMatch(inbox('iris'), /secret-alpha/);
  await settled('iris'); await settled('bob');
  assert.equal((await api('/api/chat/channel', { op: 'add', ch: 'ch:secret-room', members: ['iris'] }, PAGE)).status, 200);
  const before = inbox('iris').length;
  await say('bob', '@iris and now', 'owner');
  await until(() => inbox('iris').slice(before).includes('and now'), () => log.slice(-800));
  assert.match(inbox('iris').slice(before), /secret-alpha/, 'once in the channel, it is');
  await settled('iris'); await settled('bob');
  const at = inbox('iris').length;
  await say('bob', '@iris one from me', 'ann');
  await until(() => inbox('iris').slice(at).includes('one from me'), () => log.slice(-800));
  assert.doesNotMatch(inbox('iris').slice(at), /secret-alpha/, "Ann asks, and they aren't in it: the answer comes back to their chat");
  await settled('iris'); await settled('bob');
});

test("a private post that comes while an open turn runs gets its own turn, and neither answer mixes with the other's readers", async () => {
  await say('bob', 'slow open-gamma', 'ann'); await until(() => inbox('bob').includes('open-gamma'), 'the open turn');
  await post('ch:secret-room', '@bob secret-delta', 'owner'); await sleep(400);
  assert.doesNotMatch(inbox('bob'), /secret-delta/, 'it waits');
  go('bob');
  await until(async () => (await history('bob', 'owner')).includes('did secret-delta'), () => log.slice(-800)); await settled('bob');
  const theirs = await history('bob', 'ann'); assert.match(theirs, /did open-gamma/); assert.doesNotMatch(theirs, /secret-delta/); assert.doesNotMatch(ann.t, /secret-delta/);
  const ch = JSON.stringify(await get('/api/chat/read?ch=ch:secret-room&human=owner'));
  assert.match(ch, /did secret-delta/); assert.doesNotMatch(ch, /open-gamma/);
  // The other way round: Ann writes while a private turn runs. Theirs waits, and its answer is theirs to read.
  await post('ch:secret-room', '@bob slow secret-epsilon', 'owner'); await until(() => inbox('bob').includes('secret-epsilon'), 'the private turn');
  await say('bob', 'open-zeta', 'ann'); await sleep(400); assert.doesNotMatch(inbox('bob'), /open-zeta/);
  assert.match(await history('bob', 'ann'), /open-zeta/, 'their own line shows at once');
  go('bob');
  await until(async () => (await history('bob', 'ann')).includes('did open-zeta'), () => log.slice(-800));
  assert.doesNotMatch(await history('bob', 'ann'), /secret-/); assert.doesNotMatch(ann.t, /secret-/);
});

// A post carries its channel's last lines, so words the stub acts on would linger: a channel of its own.
const fresh = async (name) => { await settled('bob'); assert.equal((await api('/api/chat/channel', { op: 'create', name, private: true, members: ['bob'] }, PAGE)).status, 200); };

test('a private turn that ends BLOCKED leaves its words off the team list for people outside', async () => {
  await fresh('Secret two');
  await post('ch:secret-two', '@bob stuck secret-theta', 'owner');
  await until(async () => (await history('bob', 'owner')).includes('decision on secret-theta'), () => log.slice(-800)); await settled('bob');
  assert.doesNotMatch(await team('ann'), /secret-/);
  assert.doesNotMatch(await (await request(`${base}/api/squiggles`)).text(), /secret-/, 'nor to a read that names nobody');
});

test("a helper agent that outlives its private turn stays private in the next open turn, and the open answer still shows", async () => {
  await fresh('Secret three');
  await post('ch:secret-three', '@bob helper secret-iota', 'owner');
  await until(async () => (await history('bob', 'owner')).includes('did secret-iota'), () => log.slice(-800)); await settled('bob');
  await post('team', '@bob slow later open-late', 'ann'); // an open turn: a person's 1:1 is theirs alone
  await until(async () => (await history('bob', 'owner')).includes('secret-lambda'), () => log.slice(-800));
  assert.match(await history('bob', 'owner'), /secret-kappa/);
  assert.doesNotMatch(await team('ann'), /secret-/, "the helper's step isn't on the team list");
  go('bob');
  await until(async () => (await history('bob', 'ann')).includes('did open-late'), () => log.slice(-800)); await settled('bob');
  assert.match(await history('bob', 'ann'), /Reply to open-late/);
  assert.doesNotMatch(await history('bob', 'ann'), /secret-/); assert.doesNotMatch(ann.t, /secret-/);
});

// A person's chat with a squiggle is theirs. Another person sees only that a turn ran; squiggles see it all.
test("two people's chats with the lead: each sees only their own turns, the other's only as a status", async () => {
  await settled('boss');
  await say('boss', 'secret-jdm', 'owner');
  await until(async () => (await history('boss', 'owner')).includes('did secret-jdm'), () => log.slice(-800)); await settled('boss');
  await post('lead', 'secret-adm', 'ann');
  await until(async () => (await history('boss', 'ann')).includes('did secret-adm'), () => log.slice(-800)); await settled('boss');
  const chat = async (who) => JSON.stringify(await get(`/api/chat/read?ch=lead&human=${who}`));
  for (const [me, other] of [['owner', 'adm'], ['ann', 'jdm']]) {
    const mine = me === 'owner' ? 'jdm' : 'adm';
    for (const read of [await history('boss', me), await chat(me)]) { assert.match(read, new RegExp(`secret-${mine}`)); assert.doesNotMatch(read, new RegExp(`secret-${other}`), `${me} reads only their own`); }
    assert.match(await history('boss', me), /"k":"end","status":"\w+"}/, "the other's turn is a bare status");
  }
  assert.doesNotMatch(await team('ann'), /secret-jdm/); assert.doesNotMatch(await team('owner'), /secret-adm/);
  assert.doesNotMatch(JSON.stringify(await get('/api/chat/channels?human=ann')), /secret-jdm/, 'nor in her unread list');
  assert.match(inbox('boss'), /secret-jdm[\s\S]*secret-adm/, 'the lead itself reads both');
});

test("a squiggle's status note from Ann's 1:1 reaches the lead's report queue only as 'ask Bob', so the owner never reads it in the lead chat", async () => {
  await settled('bob');
  await say('bob', 'secret-anote', 'ann');
  await until(async () => (await history('bob', 'ann')).includes('did secret-anote'), () => log.slice(-800)); await settled('bob');
  const queued = JSON.stringify(JSON.parse(fs.readFileSync(path.join(DATA, 'runs', 'state.json'), 'utf8'))['*inbox'] || []);
  assert.match(queued, /\[Bob · DONE\] \(from a 1:1; ask Bob\)/, 'the report says only where to ask');
  assert.doesNotMatch(queued, /secret-anote/);
  assert.doesNotMatch(await history('boss', 'owner'), /secret-anote/);
});

test("a person's message to a squiggle busy with an open turn is read at once, and the rest of that turn is theirs", async () => {
  await settled('bob');
  await api('/api/squiggles/bob/send', { text: 'slow open-wake', from: 'harness' }); await until(() => inbox('bob').includes('open-wake'), 'the open turn');
  await say('bob', 'secret-ajoin', 'ann');
  await until(() => inbox('bob').includes('secret-ajoin'), 'read while the turn runs, not after');
  go('bob');
  await until(async () => (await history('bob', 'ann')).includes('did secret-ajoin'), () => log.slice(-800)); await settled('bob');
  assert.doesNotMatch(await history('bob', 'owner'), /secret-ajoin/, "the owner doesn't read Ann's words or their answer");
  assert.doesNotMatch(await team('owner'), /secret-ajoin/);
});

test("after Ann joins an open turn, the owner still reads what that turn said before she came, and nothing after", async () => {
  await settled('bob');
  await api('/api/squiggles/bob/send', { text: 'slow early open-wakeb', from: 'harness' }); await until(() => inbox('bob').includes('open-wakeb'), 'the open turn');
  await until(async () => (await history('bob', 'owner')).includes('Started on open-wakeb'), 'the owner reads the start of the open turn');
  await say('bob', 'secret-bjoin', 'ann');
  await until(() => inbox('bob').includes('secret-bjoin'), 'read while the turn runs');
  go('bob');
  await until(async () => (await history('bob', 'ann')).includes('did secret-bjoin'), () => log.slice(-800)); await settled('bob');
  const j = await history('bob', 'owner');
  assert.match(j, /Started on open-wakeb/, 'what the turn said before Ann joined stays readable');
  assert.doesNotMatch(j, /secret-bjoin/, "Ann's words and their answer stay hers");
  assert.doesNotMatch(await team('owner'), /secret-bjoin/);
});
