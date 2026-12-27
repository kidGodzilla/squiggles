// The usage routes on a real server: Team asks for local usage alone, the CLI for both in one call.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot } from './room.mjs';

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'usage-')));
let room;
const get = async (p) => { const r = await fetch(`http://127.0.0.1:${room.port}${p}`); assert.equal(r.status, 200); return r.json(); };

before(async () => {
  const home = path.join(d, 'home'), none = path.join(d, 'missing');
  fs.mkdirSync(home, { recursive: true });
  room = await boot(d, {}, { HOME: home, CODEX_BIN: none, MUSE_BIN: none, AGY_BIN: none });
  assert.ok(room.up, room.out);
});
after(() => room?.stop());

test('local usage arrives on its own', async () => {
  const u = await get('/api/usage?days=7&providers=0');
  assert.ok(Array.isArray(u.weeks) && u.limits && u.turns, JSON.stringify(u));
  assert.equal(u.providers, undefined);
});

test('the combined reading holds local usage and every provider', async () => {
  const u = await get('/api/usage?days=7');
  assert.ok(Array.isArray(u.weeks) && u.limits && u.turns, JSON.stringify(u));
  assert.deepEqual(u.providers, await get('/api/usage/providers'));
  assert.deepEqual(u.providers.map((p) => p.name), ['Codex', 'Muse', 'Google']);
});
