// The Mac's tailnet name after a rename. The stand-in tailscale answers from a file and counts its calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeGuard, tailnetName } from '../guard.mjs';

const OLD = 'old.tail0000.ts.net', NEW = 'new.tail0000.ts.net', STRANGER = 'evil.tail9999.ts.net';

async function room(t, first) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-tailnet-')), ts = path.join(dir, 'tailscale'), calls = path.join(dir, 'calls');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(ts, `#!/bin/sh\necho x >> "${calls}"\ncat "${dir}/answer"\n`, { mode: 0o755 });
  const answer = (name) => fs.writeFileSync(path.join(dir, 'answer'), name === null ? 'not json' : JSON.stringify({ Self: { DNSName: name && `${name}.` } }));
  const count = () => { try { return fs.readFileSync(calls, 'utf8').trim().split('\n').length; } catch { return 0; } };
  answer(first);
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const tailnet = tailnetName(ts), refuse = makeGuard(4317, tailnet.get);
  const ask = (host) => { tailnet.seen(host); return refuse({ method: 'GET', headers: { host } }); };
  const settle = async (n) => { // the nth lookup has run and been read
    for (let i = 0; i < 200 && count() < n; i++) await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(count(), n);
  };
  await settle(1);
  return { answer, ask, settle, tick: (ms) => t.mock.timers.tick(ms) };
}

test('after a rename the new name gets in without a restart, and the old one stops', async (t) => {
  const r = await room(t, OLD);
  assert.equal(r.ask(OLD), '');
  r.answer(NEW); r.tick(31000);
  assert.equal(r.ask(NEW), 'host'); // this request starts the lookup
  await r.settle(2);
  assert.equal(r.ask(NEW), '');
  assert.equal(r.ask(OLD), 'host');
});

test('a stranger\'s .ts.net Host never gets in and costs one lookup per 30 s', async (t) => {
  const r = await room(t, OLD);
  r.tick(31000);
  for (let i = 0; i < 20; i++) assert.equal(r.ask(STRANGER), 'host');
  await r.settle(2);
  r.tick(29000); r.ask(STRANGER); await r.settle(2);
  r.tick(2000); r.ask(STRANGER); await r.settle(3);
  assert.equal(r.ask(STRANGER), 'host');
  assert.equal(r.ask(OLD), '');
});

test('our own name, other hosts and no Host cause no lookup', async (t) => {
  const r = await room(t, OLD);
  r.tick(31000);
  for (const h of [OLD, OLD.toUpperCase(), '127.0.0.1:4317', 'example.com', undefined]) r.ask(h);
  await r.settle(1);
});

test('tailscale giving no name keeps the last one', async (t) => {
  const r = await room(t, OLD);
  for (const [n, a] of [[2, ''], [3, null]]) {
    r.answer(a); r.tick(31000); r.ask(NEW); await r.settle(n);
    assert.equal(r.ask(OLD), '');
  }
});
