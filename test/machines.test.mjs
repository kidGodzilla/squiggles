// Machines join and revoke.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMachines, callerAddr, parseWhois, CODE_PREFIX, HUB_TAG } from '../machines.mjs';
import { BUNDLE_MAX } from '../branches.mjs';

function rig({ tags = [], whoisFails = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machines-'));
  let t = 1_000_000;
  const now = () => t;
  const whois = async () => { if (whoisFails) throw new Error('down'); return { tags, host: 'other' }; };
  const hub = createMachines({ hubFile: path.join(dir, 'machines.json'), hostFile: path.join(dir, 'hub-unused.json'), now, whois });
  // The host's fetch lands on the hub's redeem, called from a tailnet address (whois decides).
  const fetchFn = async (url, o) => {
    const r = await hub.redeem(o.headers.authorization, JSON.parse(o.body), { ip: '100.64.0.9' });
    return { ok: !r.error, status: r.code || 200, json: async () => r.error ? { error: r.error } : r };
  };
  const host = createMachines({ hubFile: path.join(dir, 'unused.json'), hostFile: path.join(dir, 'hub.json'), now, fetchFn });
  return { dir, hub, host, tick: (ms) => { t += ms; } };
}

test('a code joins a host once; the key works and is stored only as a hash', async () => {
  const { dir, hub, host } = rig();
  const { code } = hub.code('studio', 'https://studio.tail1.ts.net');
  assert.ok(code.startsWith(CODE_PREFIX));
  assert.deepEqual(await host.join(code, 'laptop'), { name: 'studio', url: 'https://studio.tail1.ts.net' });
  assert.equal(host.hub().name, 'studio');
  const key = host.hubKey();
  assert.equal(hub.who(`Bearer ${key}`).machine, 'laptop');
  assert.deepEqual(hub.list().map((m) => m.name), ['laptop']);
  const raw = fs.readFileSync(path.join(dir, 'machines.json'), 'utf8');
  assert.ok(!raw.includes(key), 'key is not stored on the hub');
  assert.equal(fs.statSync(path.join(dir, 'machines.json')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(dir, 'hub.json')).mode & 0o777, 0o600);
});

test('a reused code is refused', async () => {
  const { hub, host } = rig();
  const { code } = hub.code('studio', 'https://studio.tail1.ts.net');
  await host.join(code, 'laptop');
  host.leave();
  await assert.rejects(host.join(code, 'laptop2'), (e) => e.kind === 'used');
  assert.deepEqual(hub.list().map((m) => m.name), ['laptop']);
});

test('an expired code is refused, by the host before calling and by the hub', async () => {
  const { hub, host, tick } = rig();
  const { code } = hub.code('studio', 'https://studio.tail1.ts.net');
  tick(10 * 60 * 1000 + 1);
  await assert.rejects(host.join(code, 'laptop'), (e) => e.kind === 'expired');
  const key = JSON.parse(Buffer.from(code.slice(CODE_PREFIX.length), 'base64url')).key;
  assert.equal((await hub.redeem(`Bearer ${key}`, { name: 'laptop' }, { ip: '100.64.0.9' })).code, 410);
  assert.equal(hub.list().length, 0);
});

test("a removed machine's key is refused", async () => {
  const { hub, host } = rig();
  await host.join(hub.code('studio', 'https://studio.tail1.ts.net').code, 'laptop');
  const key = host.hubKey();
  assert.equal(hub.remove('laptop'), 'removed laptop');
  assert.equal(hub.who(`Bearer ${key}`).code, 401);
  assert.equal(hub.list().length, 0);
});

test('a tagged device is refused, and so is a caller whois cannot name', async () => {
  for (const o of [{ tags: ['tag:server'] }, { whoisFails: true }]) {
    const { hub, host } = rig(o);
    await assert.rejects(host.join(hub.code('studio', 'https://studio.tail1.ts.net').code, 'laptop'), (e) => e.kind === 'refused');
    assert.equal(hub.list().length, 0);
    assert.equal(host.hub(), null);
  }
});

test('bad keys slow to a stop', () => {
  const { hub } = rig();
  for (let i = 0; i < 10; i++) assert.equal(hub.who('Bearer nope').code, 401);
  assert.equal(hub.who('Bearer nope').code, 429);
});

test('callerAddr trusts only the address serve appended, and only on a loopback socket', () => {
  const req = (sock, xff) => ({ socket: { remoteAddress: sock }, headers: xff ? { 'x-forwarded-for': xff } : {} });
  assert.deepEqual(callerAddr(req('127.0.0.1', '1.2.3.4, 100.64.0.9')), { ip: '100.64.0.9' });
  assert.deepEqual(callerAddr(req('::1')), { local: true });
  assert.ok(callerAddr(req('100.64.0.9', '100.64.0.9')).error);
  assert.deepEqual(parseWhois(JSON.stringify({ Node: { Tags: ['tag:x'], ComputedName: 'srv' } })), { tags: ['tag:x'], host: 'srv' });
  assert.deepEqual(parseWhois(JSON.stringify({ Node: { ComputedName: 'mac' } })).tags, []);
});

test("a host's mirrored chat: the owner's own 1:1 crosses with its stamp; private channels and other people's 1:1s don't", () => {
  const { hub } = rig();
  const evs = [
    { ts: 1, k: 'say', text: 'open' },
    { ts: 2, k: 'say', text: 'owner 1:1', priv: ['person:owner'] },
    { ts: 3, k: 'say', text: 'ann 1:1', priv: ['person:ann'] },
    { ts: 4, k: 'say', text: 'channel', priv: ['ch:in'] },
    { ts: 5, k: 'say', text: 'both', priv: ['person:owner', 'ch:in'] },
  ];
  const r = hub.report('mac', [{ id: 'bo', status: 'idle' }], () => false, '', { bo: evs });
  assert.deepEqual(r.added.map(([, e]) => e.text), ['open', 'owner 1:1']);
  assert.deepEqual(hub.eventsOf('bo').find((e) => e.ts === 2).priv, ['person:owner'], 'the stamp stays, so the hub hides it from other people');
});

test("the hub reads at most BUNDLE_MAX of a host's bundle, even without a length", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machines-'));
  try {
    let sent = 0, lie = false;
    const chunk = new Uint8Array(1 << 20);
    const fetchFn = async () => new Response(new ReadableStream({ pull(c) { sent += chunk.length; c.enqueue(chunk); } }), { headers: { 'content-type': 'application/octet-stream', 'x-tip': 'a'.repeat(40), ...(lie && { 'content-length': String(BUNDLE_MAX + 1) }) } });
    const hub = createMachines({ hubFile: path.join(dir, 'machines.json'), hostFile: path.join(dir, 'h.json'), fetchFn, whois: async () => ({ tags: [], host: 'laptop', dns: 'laptop.tail1.ts.net' }) });
    const host = createMachines({ hubFile: path.join(dir, 'u.json'), hostFile: path.join(dir, 'hub.json'), fetchFn: async (url, o) => { const r = await hub.redeem(o.headers.authorization, JSON.parse(o.body), { ip: '100.64.0.9' }); return { ok: !r.error, status: r.code || 200, json: async () => r }; } });
    await host.join(hub.code('studio', 'https://studio.tail1.ts.net').code, 'laptop');
    hub.report('laptop', [], () => false, 'https://laptop.tail1.ts.net');
    const r = await hub.bundleFrom('laptop', { repo: '~/r', branch: 't1-x', have: [] });
    assert.equal(r.status, 413); assert.match(r.error, /over 200 MB/); assert.equal(r.bundle, undefined);
    assert.ok(sent <= BUNDLE_MAX + 4 * chunk.length, `stopped reading near the cap (read ${sent >> 20} MB)`);
    lie = true; sent = 0;
    assert.equal((await hub.bundleFrom('laptop', { repo: '~/r', branch: 't1-x', have: [] })).status, 413);
    assert.ok(sent < 8 * chunk.length, 'a declared length over the cap is refused before reading');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a joined host takes a hostOnly call only with the tag the hub sends, from the hub's device", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machines-'));
  try {
    let sentTag = null;
    const hub = createMachines({ hubFile: path.join(dir, 'machines.json'), hostFile: path.join(dir, 'h.json'), whois: async () => ({ tags: [], host: 'laptop', dns: 'laptop.tail1.ts.net' }),
      fetchFn: async (url, o) => { sentTag = o.headers[HUB_TAG]; return new Response('{}', { headers: { 'content-type': 'application/json' } }); } });
    const host = createMachines({ hubFile: path.join(dir, 'u.json'), hostFile: path.join(dir, 'hub.json'), whois: async () => ({ tags: [], dns: 'studio.tail1.ts.net' }),
      fetchFn: async (url, o) => { const r = await hub.redeem(o.headers.authorization, JSON.parse(o.body), { ip: '100.64.0.9' }); return { ok: !r.error, status: r.code || 200, json: async () => r }; } });
    await host.join(hub.code('studio', 'https://studio.tail1.ts.net').code, 'laptop');
    hub.report('laptop', [{ id: 'bo', name: 'Bo' }], () => false, 'https://laptop.tail1.ts.net');
    await hub.toHost('bo', 'wake', { why: 'x' });
    assert.ok(sentTag && sentTag.length >= 40, 'the hub tags its call');
    const caller = { ip: '100.64.0.1' };
    assert.deepEqual(await host.fromHub(caller, sentTag), { hub: true });
    for (const t of [undefined, '', 'forged', sentTag.slice(1)]) assert.ok((await host.fromHub(caller, t)).error, `tag ${t} is refused`);
    sentTag = null; await hub.bundleFrom('laptop', { repo: '~/r', branch: 't1-x', have: [] });
    assert.ok(sentTag, 'a bundle call is tagged too');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
