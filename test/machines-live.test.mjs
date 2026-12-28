// Machines end to end: a hub, a host and another Mac, three temp rooms here. Each data folder is a temp dir: nothing touches a live room.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { boot, freePort } from './room.mjs';
import { HUB_TAG, hubTag } from '../machines.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'machines-live-')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const request = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => {
  const q = http.request(url, { method, headers, agent: false }, (res) => { let t = ''; res.setEncoding('utf8'); res.on('data', (d) => { t += d; }); res.on('end', () => ok({ status: res.statusCode, text: t })); });
  q.on('error', no); q.end(body);
});
// A stand-in Tailscale: 100.64.0.1 is the hub's device (its address is the hub URL's host), 100.64.0.2 a phone,
// anything else a tagged server.
const TS = path.join(tmp, 'tailscale');
fs.writeFileSync(TS, `#!/bin/sh\ncase "$1 $3" in
"whois 100.64.0.1") echo '{"Node":{"ComputedName":"air","Name":"air.tail.ts.net.","Addresses":["127.0.0.1/32"]}}';;
"whois 100.64.0.2") echo '{"Node":{"ComputedName":"phone","Name":"phone.tail.ts.net.","Addresses":["100.64.0.2/32"]}}';;
whois*) echo '{"Node":{"ComputedName":"srv","Tags":["tag:server"]}}';; *) echo '{}';; esac\n`, { mode: 0o755 });
// A stand-in claude on the rooms' PATH: a turn starts and ends at once, so a wake or message runs without a model.
// A prompt saying REPLY gets one line back; one saying SLOW runs a minute, until stopped.
const BIN = path.join(tmp, 'bin'); fs.mkdirSync(BIN); fs.writeFileSync(path.join(BIN, 'claude'), `#!/bin/sh
read -r line
case "$line" in
*SLOW*) exec sleep 60;;
*REPLY*) echo '{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"Bo answers from the host"}]}}';;
esac
exit 0
`, { mode: 0o755 });

const rooms = {};
// The tag the hub puts on its calls to the host, from the key the host holds.
const tagOf = (r) => ({ [HUB_TAG]: hubTag(crypto.createHash('sha256').update(JSON.parse(fs.readFileSync(path.join(r.d, 'hub.json'), 'utf8')).key).digest('hex')) });
const PAGE = { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin' };
// The owner's page on a room: passcode set, unlocked, cookie kept. Writes go through it (the terminal asks for the code on a TTY).
function page(base) {
  const jar = new Map(), port = new URL(base).port;
  const call = (method, url, b, extra = {}) => new Promise((ok, no) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; '), data = b === undefined ? '' : JSON.stringify(b);
    const q = http.request({ port, host: '127.0.0.1', path: url, method, agent: false, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, ...PAGE, ...extra, ...(cookie && { cookie }), ...(b !== undefined && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }) } }, (x) => {
      let t = ''; x.on('data', (d) => { t += d; }).on('end', () => {
        for (const c of x.headers['set-cookie'] || []) { const [kv] = c.split('; '), [k, v] = kv.split('='); if (v) jar.set(k, v); else jar.delete(k); }
        let body = t; try { body = JSON.parse(t); } catch {}
        ok({ status: x.statusCode, body });
      });
    });
    q.on('error', no); q.end(data);
  });
  return { get: (u) => call('GET', u), post: (u, b, extra) => call('POST', u, b, extra) };
}
async function room(name, self = '') {
  const d = path.join(tmp, name); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'room.json'), JSON.stringify({ peerName: name }));
  const port0 = await freePort(), base = `http://127.0.0.1:${port0}`;
  const b = await boot(d, { port: port0 }, { HOME: d, PATH: `${BIN}:${process.env.PATH}`, PEER_SELF_URL: self || base, SQUIGGLES_TAILSCALE: TS, SQUIGGLES_PUSH_MS: '300' });
  assert.ok(b.up, `${name} did not start: ${b.out}`);
  const r = { d, base, b, cli: (...a) => { try { return execFileSync(process.execPath, [path.join(REPO, 'bin', 'agents.mjs'), ...a], { env: { PATH: process.env.PATH, HOME: d, SQUIGGLES_HOME: d }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `ERR ${e.stderr}${e.stdout}`; } } };
  // The same, leaving this process free: the stand-in tailscale serve below runs here, so a call the hub makes back to the host needs it.
  r.cliAsync = (...a) => new Promise((ok) => execFile(process.execPath, [path.join(REPO, 'bin', 'agents.mjs'), ...a], { env: { PATH: process.env.PATH, HOME: d, SQUIGGLES_HOME: d }, encoding: 'utf8' }, (e, out, err) => ok(e ? `ERR ${err}${out}` : out)));
  r.page = page(base);
  { const x = await r.page.post('/api/passcode', { op: 'set', code: 'test-code-4321' }); assert.equal(x.status, 200, JSON.stringify(x.body)); }
  assert.equal((await r.page.post('/api/passcode', { op: 'unlock', code: 'test-code-4321' })).status, 200);
  r.op = async (x) => { const y = await r.page.post('/api/machines', x); return y.status === 200 ? y.body : `ERR ${y.body.error}`; };
  return (rooms[name] = r);
}

// The host's room as the hub reaches it: tailscale serve on loopback, naming the hub's device as the caller.
// Hub and host share this Mac, so without it the hub's calls would look like this Mac's own.
let serve;
before(async () => {
  serve = http.createServer((q, s) => {
    const t = new URL(rooms.host.base), f = http.request({ host: t.hostname, port: t.port, path: q.url, method: q.method, agent: false, headers: { ...q.headers, host: t.host, 'x-forwarded-for': '100.64.0.1' } }, (x) => { s.writeHead(x.statusCode, x.headers); x.pipe(s); });
    f.on('error', () => { s.writeHead(502); s.end(); }); q.pipe(f);
  });
  const sp = await freePort(); await new Promise((ok) => serve.listen(sp, '127.0.0.1', ok));
  await room('hub'); await room('host', `http://127.0.0.1:${sp}`); await room('other');
});
after(async () => {
  serve?.close();
  for (const r of Object.values(rooms)) await r.b.halt();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const codeOf = (c) => typeof c === 'object' ? c.code : undefined;

test('a code joins a host once; a reused code is refused; CLI and page list it', async () => {
  const { hub, host, other } = rooms;
  const code = codeOf(await hub.op({ op: 'code' })); assert.ok(code?.startsWith('squiggles-machine1.'), 'code made');
  assert.deepEqual(await host.op({ op: 'join', code }), { name: 'hub', url: hub.base });
  assert.match(hub.cli('machines'), /^host {2}joined /m);
  assert.match(host.cli('machines'), /answers to hub hub/);
  assert.deepEqual((await hub.page.get('/api/machines')).body.machines.map((m) => m.name), ['host']);
  assert.equal(fs.statSync(path.join(hub.d, 'machines.json')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(host.d, 'hub.json')).mode & 0o777, 0o600);
  const key = JSON.parse(fs.readFileSync(path.join(host.d, 'hub.json'), 'utf8')).key;
  assert.ok(!fs.readFileSync(path.join(hub.d, 'machines.json'), 'utf8').includes(key), 'hub keeps only a hash');
  assert.match(await other.op({ op: 'join', code }), /already used/);
});

// The host's board and chat calls land on the hub with its machine key; the key opens nothing else.
const tasksOf = (r) => { try { return JSON.parse(fs.readFileSync(path.join(r.d, 'tasks.json'), 'utf8')).tasks || []; } catch { return []; } };
const addSquiggle = (r, id, name) => { fs.mkdirSync(path.join(r.d, 'squiggles', id), { recursive: true }); fs.writeFileSync(path.join(r.d, 'squiggles', id, 'squiggle' + '.json'), JSON.stringify({ name })); };
test("a joined host's task add lands on the hub's board; the key opens nothing else", async () => {
  const { hub, host } = rooms;
  const g = (await hub.page.post('/api/goals', { op: 'add', title: 'Hub goal', tier: 'now' })).body;
  assert.ok(g?.id, JSON.stringify(g));
  const out = host.cli('task', 'add', 'Filed on the host', g.id);
  assert.doesNotMatch(out, /ERR/, out);
  assert.ok(tasksOf(hub).some((t) => t.title === 'Filed on the host'), "lands in the hub's tasks");
  assert.ok(!tasksOf(host).some((t) => t.title === 'Filed on the host'), 'not in the host');
  assert.match(host.cli('tasks'), /Filed on the host/, "the host's CLI reads the hub's board");
  assert.equal((await request(`${host.base}/api/chat/channels`)).status, 200, 'chat reads go to the hub too');
  const key = JSON.parse(fs.readFileSync(path.join(host.d, 'hub.json'), 'utf8')).key, auth = { authorization: `Bearer ${key}` };
  // A host can't claim a squiggle that lives on the hub.
  addSquiggle(hub, 'ada', 'Ada');
  const claim = await request(`${hub.base}/api/tasks`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'x-squiggle': 'ada' }, body: JSON.stringify({ op: 'add', title: 'As Ada', goal: g.id }) });
  assert.equal(claim.status, 403, claim.text); assert.match(claim.text, /ada lives on this hub/);
  assert.equal((await request(`${hub.base}/api/board`, { headers: { authorization: 'Bearer not-the-key-not-the-key-not-the-key' } })).status, 401, 'a wrong key is refused');
  assert.equal((await request(`${hub.base}/api/board`, { headers: { ...auth, 'x-forwarded-for': '100.64.0.9' } })).status, 200, 'the key opens the board from the tailnet');
  assert.equal((await request(`${hub.base}/api/squiggles`, { headers: { ...auth, 'x-forwarded-for': '100.64.0.9' } })).status, 401, 'the key opens no other route');
});

// A joined host takes wakes, messages and asks from itself or the hub's device only.
test('a joined host refuses wakes, messages and asks from any tailnet device but the hub', async () => {
  const { host, other } = rooms;
  addSquiggle(host, 'bo', 'Bo');
  const post = (base, p, from, b = {}, extra = from === '100.64.0.1' && base === host.base ? tagOf(host) : {}) => request(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...extra, ...(from && { 'x-forwarded-for': from }) }, body: JSON.stringify(b) });
  for (const [p, b] of [['/api/squiggles/bo/wake', { why: 'x' }], ['/api/squiggles/bo/send', { text: 'hi' }], ['/api/squiggles/bo/stop'], ['/api/asks', { op: 'add', cmd: 'ls', why: 'x' }]]) {
    for (const from of ['100.64.0.2', '100.64.0.9']) {
      const r = await post(host.base, p, from, b); assert.equal(r.status, 403, `${p} from ${from}: ${r.text}`); assert.match(r.text, /only hub can/);
    }
  }
  // A process on the host can claim the hub's address; without the hub's tag (or with a wrong one) it is refused.
  for (const [p, b] of [['/api/squiggles/bo/send', { text: 'hi', via: { from: 'ada' } }], ['/api/squiggles/bo/stop'], ['/api/machine/bundle', { repo: '~/r', branch: 'x' }]]) {
    for (const extra of [{}, { [HUB_TAG]: 'forged' }, { [HUB_TAG]: hubTag('00'.repeat(32)) }]) {
      const r = await post(host.base, p, '100.64.0.1', b, extra); assert.equal(r.status, 403, `${p} forged as the hub: ${r.text}`);
    }
  }
  // The hub and this Mac get past the gate; what each route then allows is its own rule.
  for (const from of ['100.64.0.1', undefined]) {
    const r = await post(host.base, '/api/asks', from, { op: 'nope' }); assert.ok(![401, 403].includes(r.status), `asks from ${from || 'this Mac'}: ${r.status} ${r.text}`);
  }
  // Stop on this Mac stays the owner's or the lead's; the hub's stop was gated on the hub.
  assert.match((await post(host.base, '/api/squiggles/bo/stop', undefined)).text, /Unlock with the room passcode/, 'stop from this Mac needs the owner');
  assert.equal((await post(host.base, '/api/squiggles/bo/stop', '100.64.0.1')).status, 200, "the hub's stop is taken");
  // Not joined: the gate is off and the usual lock applies (a tailnet caller without a session is locked out, not 403'd).
  addSquiggle(other, 'bo', 'Bo');
  assert.equal((await post(other.base, '/api/squiggles/bo/stop', '100.64.0.1')).status, 401);
});

// The host tells the hub its squiggles' status; the hub lists them with their host, and their channel posts land in its Chat.
test("a host's squiggle shows in the hub's list with its host, and its channel post appears in the hub's Chat", async () => {
  const { hub, host } = rooms; // bo lives on the host (test above); ada on the hub
  let bo;
  for (const end = Date.now() + 10000; !bo && Date.now() < end; await sleep(200)) bo = (await hub.page.get('/api/squiggles')).body.find((s) => s.id === 'bo');
  assert.ok(bo, "bo reaches the hub's list");
  assert.equal(bo.host, 'host'); assert.equal(bo.name, 'Bo'); assert.equal(bo.status, 'idle');
  assert.ok(!('sessionId' in bo) && !('cwd' in bo) && !('charter' in bo), 'only safe fields cross');
  assert.ok(!(await host.page.get('/api/squiggles')).body.some((s) => s.host), "the host's own list is only its own");
  const key = JSON.parse(fs.readFileSync(path.join(host.d, 'hub.json'), 'utf8')).key, auth = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  // A report can't claim one of the hub's own squiggles, and needs the key.
  const st = await request(`${hub.base}/api/machine/state`, { method: 'POST', headers: auth, body: JSON.stringify({ squiggles: [{ id: 'bo', name: 'Bo', status: 'working' }, { id: 'ada', name: 'Fake Ada' }] }) });
  assert.equal(st.status, 200, st.text);
  const list = (await hub.page.get('/api/squiggles')).body;
  assert.equal(list.find((s) => s.id === 'bo').status, 'working');
  assert.deepEqual(list.filter((s) => s.id === 'ada').map((s) => [s.name, s.host]), [['Ada', undefined]]);
  assert.equal((await request(`${hub.base}/api/machine/state`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"squiggles":[]}' })).status, 401);
  // A channel on the hub with bo in it; bo posts through the host's key; the hub's Chat shows it as Bo's.
  const ch = await hub.page.post('/api/chat/channel', { op: 'create', name: 'two-macs', members: ['bo'] });
  assert.equal(ch.status, 200, JSON.stringify(ch.body));
  const p = await request(`${hub.base}/api/chat/post`, { method: 'POST', headers: { ...auth, 'x-squiggle': 'bo' }, body: JSON.stringify({ ch: ch.body.ch, text: 'Hello from the host' }) });
  assert.equal(p.status, 200, p.text);
  const msgs = (await hub.page.get(`/api/chat/read?ch=${encodeURIComponent(ch.body.ch)}`)).body.messages;
  const m = msgs.find((x) => x.text === 'Hello from the host');
  assert.ok(m, JSON.stringify(msgs)); assert.equal(m.from.id, 'bo');
  // The host's next report replaces the hand-made one (which said nothing of where to reach it).
  let back = false;
  for (const end = Date.now() + 5000; !back && Date.now() < end; await sleep(200)) back = (await hub.page.get('/api/squiggles')).body.find((s) => s.id === 'bo')?.status === 'idle';
  assert.ok(back, "the host's own report is back");
});

// The hub's wake and message for bo run on the host; bo's task move lands on the hub's board.
test("the hub wakes and messages a host's squiggle there, and its task move lands on the hub's board", async () => {
  const { hub, host } = rooms;
  const events = async () => (await host.page.get('/api/squiggles/bo/events?n=50')).body;
  const w = await hub.page.post('/api/squiggles/bo/wake', { why: 'from the hub' });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  const s = await hub.page.post('/api/squiggles/bo/send', { text: 'Hello Bo, from the hub' });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  let ev = [];
  for (const end = Date.now() + 10000; Date.now() < end; await sleep(200)) { ev = await events(); if (ev.some((e) => e.k === 'user' && e.text === 'Hello Bo, from the hub')) break; }
  assert.ok(ev.some((e) => e.k === 'user' && e.text === 'Hello Bo, from the hub'), `message ran on the host: ${JSON.stringify(ev.slice(-5))}`);
  assert.ok(!fs.existsSync(path.join(hub.d, 'squiggles', 'bo')), 'nothing of bo on the hub');
  assert.equal((await hub.page.post('/api/squiggles/bo/send', { text: 'x', pins: [{ n: 1, x: 0.5, y: 0.5 }] })).status, 400, "pins point at the hub's screen, not the host's");
  // The hub's device names who sent it there; it can't speak as one of the host's own squiggles.
  const post = (b) => request(`${host.base}/api/squiggles/bo/send`, { method: 'POST', headers: { 'content-type': 'application/json', ...tagOf(host), 'x-forwarded-for': '100.64.0.1' }, body: JSON.stringify(b) });
  assert.equal((await post({ text: 'From Ada on the hub', via: { from: 'ada', name: 'Ada', hub: 'hub' } })).status, 200);
  for (const end = Date.now() + 5000; Date.now() < end; await sleep(200)) { ev = await events(); if (ev.some((e) => e.text === 'From Ada on the hub')) break; }
  assert.equal(ev.find((e) => e.text === 'From Ada on the hub')?.from, 'ada');
  const spoof = await post({ text: 'x', via: { from: 'bo' } }); assert.equal(spoof.status, 403, spoof.text);
  // bo's task move, from the host's CLI, lands on the hub's board.
  const t = tasksOf(hub).find((x) => x.title === 'Filed on the host'); assert.ok(t);
  const out = host.cli('task', 'move', t.id, 'doing'); assert.doesNotMatch(out, /ERR/, out);
  assert.equal(tasksOf(hub).find((x) => x.id === t.id).status, 'doing');
});

// A review branch committed on the host reaches the hub's repo as a local branch, so the hub's Merge tab merges it.
test("a host's review branch is fetched into the hub's repo and merges there; nothing is pushed", async () => {
  const { hub, host } = rooms;
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe', env }).toString().trim();
  const hr = path.join(hub.d, 'r'), cr = path.join(host.d, 'r');
  fs.mkdirSync(hr); git(hr, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(hr, 'a'), 'one'); git(hr, 'add', 'a'); git(hr, 'commit', '-qm', 'one');
  execFileSync('git', ['clone', '-q', hr, cr], { env });
  // A fetch starts a detached `git maintenance run --auto` that can still be writing when after() removes the folder.
  for (const r of [hr, cr]) git(r, 'config', 'maintenance.auto', 'false');
  const g = (await hub.page.post('/api/goals', { op: 'add', title: 'Gated repo goal', tier: 'now', repos: ['~/r'] })).body;
  assert.ok(g.id, JSON.stringify(g));
  assert.doesNotMatch(host.cli('task', 'add', 'Review from the host', g.id), /ERR/);
  const t = tasksOf(hub).find((x) => x.title === 'Review from the host'); assert.ok(t);
  const br = `${t.id}-x`;
  git(cr, 'checkout', '-qb', br); fs.writeFileSync(path.join(cr, 'b'), 'two'); git(cr, 'add', 'b'); git(cr, 'commit', '-qm', 'two');
  const tip = git(cr, 'rev-parse', 'HEAD');

  const out = await host.cliAsync('task', 'move', t.id, 'review', br, 'ran it: works', '--ask', 'Merge the host change that adds file b, made on the other Mac for this test');
  assert.doesNotMatch(out, /ERR/, out);
  const after = tasksOf(hub).find((x) => x.id === t.id);
  assert.equal(after.status, 'review'); assert.equal(after.host, 'host');
  assert.equal(git(hr, 'rev-parse', `refs/heads/${br}`), tip, "the branch sits in the hub's repo");
  assert.equal(git(hr, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', "the hub's checkout is untouched");
  const row = (await hub.page.get('/api/merges')).body.find((m) => m.id === t.id);
  assert.ok(row, 'on the Merge tab');
  assert.match(JSON.stringify((await hub.page.get(`/api/merges/${t.id}/diff`)).body), /two/, 'its diff shows the host commit');
  const m = await hub.page.post('/api/merges', { op: 'merge', id: t.id });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  assert.equal(git(hr, 'merge-base', '--is-ancestor', tip, 'main') || 'ok', 'ok', 'merged into the hub main');
  assert.equal(git(cr, 'remote'), 'origin', 'the host has no new remote');
  assert.equal(git(hr, 'remote'), '', 'the hub reaches no remote');

  // Only the hub's device may ask the host for a bundle.
  const ask = (ip) => request(`${host.base}/api/machine/bundle`, { method: 'POST', headers: { 'content-type': 'application/json', ...(ip && { 'x-forwarded-for': ip }) }, body: JSON.stringify({ repo: '~/r', branch: br }) });
  assert.notEqual((await ask()).status, 200, 'this Mac without the hub is refused');
  assert.equal((await ask('100.64.0.2')).status, 403, 'a phone is not the hub');
});

// The hub's page reads bo's reply, stops bo's turn on the host, sends it a picture and clears its chat there.
test("the hub reads a host squiggle's reply and stops its turn there", async () => {
  const { hub, host } = rooms;
  const until = async (f, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await f(); if (v) return v; } return null; };
  assert.equal((await hub.page.post('/api/squiggles/bo/send', { text: 'REPLY please' })).status, 200);
  const read = await until(async () => { const r = await hub.page.get('/api/chat/read?ch=dm:bo'); return JSON.stringify(r.body).includes('Bo answers from the host') && r; });
  assert.ok(read, "the reply shows in the hub's chat");
  const ev = (await hub.page.get('/api/squiggles/bo/events?n=50')).body;
  assert.ok(Array.isArray(ev) && ev.some((e) => e.k === 'say' && e.text === 'Bo answers from the host'), `the hub's Room has bo's history: ${JSON.stringify(ev).slice(0, 300)}`);
  const status = async (r) => (await r.page.get('/api/squiggles')).body.find((x) => x.id === 'bo')?.status;
  await until(async () => (await status(host)) !== 'working');
  assert.equal((await hub.page.post('/api/squiggles/bo/send', { text: 'SLOW turn' })).status, 200);
  assert.ok(await until(async () => (await status(host)) === 'working'), 'bo is mid-turn on the host');
  const s = await hub.page.post('/api/squiggles/bo/stop', {}); assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.ok(await until(async () => (await status(host)) !== 'working', 5000), "the hub's stop ended the turn");
  assert.ok(await until(async () => (await status(hub)) !== 'working', 5000), 'the hub sees it stopped');
  const no = await request(`${hub.base}/api/squiggles/bo/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.notEqual(no.status, 200, 'a caller with no page and no squiggle cannot stop bo');
  // A picture reaches bo under the hub's file name, so both Macs show it; the hub's clear empties bo's chat there.
  assert.equal((await hub.page.post('/api/squiggles/bo/send', { text: 'A picture', images: ['data:image/png;base64,iVBORw0KGgo='] })).status, 200);
  const hostEv = async () => (await host.page.get('/api/squiggles/bo/events?n=50')).body;
  const pic = await until(async () => (await hostEv()).find((e) => e.k === 'user' && e.text === 'A picture'));
  assert.ok(pic?.imgs?.length === 1, `the picture reached bo: ${JSON.stringify(pic)}`);
  const f = pic.imgs[0].replace('/files/', '');
  assert.ok(fs.existsSync(path.join(host.d, 'files', f)) && fs.existsSync(path.join(hub.d, 'files', f)), `${f} on both Macs`);
  const noClear = await request(`${hub.base}/api/squiggles/bo/clear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.notEqual(noClear.status, 200, 'a caller with no page cannot clear bo');
  const c = await hub.page.post('/api/squiggles/bo/clear', {}); assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal((await hostEv()).at(-1)?.k, 'cleared', "bo's chat on the host is cleared");
  assert.ok(await until(async () => (await hub.page.get('/api/squiggles/bo/events?n=5')).body.at?.(-1)?.k === 'cleared', 5000), 'and the hub sees it');
});

test("a cancelled or expired code is refused; a removed machine is gone", async () => {
  const { hub, host, other } = rooms;
  const code = codeOf(await hub.op({ op: 'code' }));
  assert.equal(await hub.op({ op: 'cancel' }), 'code cancelled');
  assert.match(await other.op({ op: 'join', code }), /cancelled or replaced/);
  const c = JSON.parse(Buffer.from(code.split('.')[1], 'base64url')); c.exp = Date.now() - 1;
  assert.match(await other.op({ op: 'join', code: `squiggles-machine1.${Buffer.from(JSON.stringify(c)).toString('base64url')}` }), /expired/);
  assert.equal(await hub.op({ op: 'remove', name: 'host' }), 'removed host');
  assert.match(hub.cli('machines'), /no machines joined/);
  assert.match(host.cli('task', 'add', 'After removal', 'g1'), /refused this Mac's key/, 'a removed host is refused');
  assert.ok(!tasksOf(hub).some((t) => t.title === 'After removal'));
  assert.match(hub.cli('machine', 'remove', 'host'), /ERR/, 'the terminal without a TTY is not the owner');
});

test('a tagged device is refused (whois on the address tailscale serve forwarded)', async () => {
  const { hub } = rooms;
  const code = codeOf(await hub.op({ op: 'code' }));
  const key = JSON.parse(Buffer.from(code.split('.')[1], 'base64url')).key;
  const r = await request(`${hub.base}/api/machine/join`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-forwarded-for': '100.64.0.9' }, body: JSON.stringify({ name: 'srv' }) });
  assert.equal(r.status, 403, r.text); assert.match(r.text, /tagged devices can't join \(tag:server\)/);
  assert.match(hub.cli('machines'), /no machines joined/);
});
