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
// A stand-in Tailscale: whois says the caller is a tagged server; nothing else is shared.
const TS = path.join(tmp, 'tailscale');
fs.writeFileSync(TS, `#!/bin/sh\ncase "$1" in whois) echo '{"Node":{"ComputedName":"srv","Tags":["tag:server"]}}';; *) echo '{}';; esac\n`, { mode: 0o755 });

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
  const b = await boot(d, { port: port0 }, { PEER_SELF_URL: base, SQUIGGLES_TAILSCALE: TS });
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

test("a cancelled or expired code is refused; a removed machine is gone", async () => {
  const { hub, other } = rooms;
  const code = codeOf(await hub.op({ op: 'code' }));
  assert.equal(await hub.op({ op: 'cancel' }), 'code cancelled');
  assert.match(await other.op({ op: 'join', code }), /cancelled or replaced/);
  const c = JSON.parse(Buffer.from(code.split('.')[1], 'base64url')); c.exp = Date.now() - 1;
  assert.match(await other.op({ op: 'join', code: `squiggles-machine1.${Buffer.from(JSON.stringify(c)).toString('base64url')}` }), /expired/);
  assert.equal(await hub.op({ op: 'remove', name: 'host' }), 'removed host');
  assert.match(hub.cli('machines'), /no machines joined/);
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
