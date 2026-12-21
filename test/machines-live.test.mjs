// Machines end to end: a hub, a host and another Mac, three temp rooms here. Each data folder is a temp dir: nothing touches a live room.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { boot, freePort } from './room.mjs';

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

const rooms = {};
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
async function room(name) {
  const d = path.join(tmp, name); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'room.json'), JSON.stringify({ peerName: name }));
  const port0 = await freePort(), base = `http://127.0.0.1:${port0}`;
  const b = await boot(d, { port: port0 }, { PEER_SELF_URL: base, SQUIGGLES_TAILSCALE: TS, SQUIGGLES_PUSH_MS: '300' });
  assert.ok(b.up, `${name} did not start: ${b.out}`);
  const r = { d, base, b, cli: (...a) => { try { return execFileSync(process.execPath, [path.join(REPO, 'bin', 'agents.mjs'), ...a], { env: { PATH: process.env.PATH, HOME: d, SQUIGGLES_HOME: d }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `ERR ${e.stderr}${e.stdout}`; } } };
  r.page = page(base);
  { const x = await r.page.post('/api/passcode', { op: 'set', code: 'test-code-4321' }); assert.equal(x.status, 200, JSON.stringify(x.body)); }
  assert.equal((await r.page.post('/api/passcode', { op: 'unlock', code: 'test-code-4321' })).status, 200);
  r.op = async (x) => { const y = await r.page.post('/api/machines', x); return y.status === 200 ? y.body : `ERR ${y.body.error}`; };
  return (rooms[name] = r);
}

before(async () => { await room('hub'); await room('host'); await room('other'); });
after(async () => {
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
  const post = (base, p, from, b = {}) => request(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(from && { 'x-forwarded-for': from }) }, body: JSON.stringify(b) });
  for (const [p, b] of [['/api/squiggles/bo/wake', { why: 'x' }], ['/api/squiggles/bo/send', { text: 'hi' }], ['/api/squiggles/bo/stop'], ['/api/asks', { op: 'add', cmd: 'ls', why: 'x' }]]) {
    for (const from of ['100.64.0.2', '100.64.0.9']) {
      const r = await post(host.base, p, from, b); assert.equal(r.status, 403, `${p} from ${from}: ${r.text}`); assert.match(r.text, /only hub can/);
    }
  }
  // The hub and this Mac get past the gate; what each route then allows is its own rule.
  for (const from of ['100.64.0.1', undefined]) {
    const r = await post(host.base, '/api/asks', from, { op: 'nope' }); assert.ok(![401, 403].includes(r.status), `asks from ${from || 'this Mac'}: ${r.status} ${r.text}`);
  }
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
