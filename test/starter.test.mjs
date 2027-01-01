// A new room without a working Claude starts on Codex; with one, or with neither, it stays on Claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { boot } from './room.mjs';
import { claudeOut, startOnCodex } from '../starter.mjs';

const fake = (claude, codex) => (bin) => (bin === 'claude' ? claude : codex);
const IN = { code: 0, out: '{"loggedIn": true}' }, OUT = { code: 1, out: '{"loggedIn": false}' }, GONE = { code: null, out: '', missing: true };

test('picks Codex only when Claude is clearly out and Codex is signed in', () => {
  const pick = (c, x) => startOnCodex({ claude: 'claude', codex: 'codex' }, fake(c, x));
  assert.equal(pick(GONE, { code: 0, out: '' }), 'not installed');
  assert.equal(pick(OUT, { code: 0, out: '' }), 'signed out');
  assert.equal(pick(IN, { code: 0, out: '' }), '');
  assert.equal(pick(GONE, { code: 1, out: '' }), '');
  assert.equal(pick(OUT, GONE), '');
  for (const vague of [{ code: 1, out: 'unknown command' }, { code: null, out: '' }]) assert.equal(pick(vague, { code: 0, out: '' }), '');
  assert.equal(claudeOut('/nowhere/claude'), 'not installed');
});

const stub = (dir, name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
async function firstRun(loggedIn) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-start-')), b = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-bin-'));
  stub(b, 'claude', `echo '{"loggedIn": ${loggedIn}}'; ${loggedIn ? 'exit 0' : 'exit 1'}`);
  const env = { PATH: `${b}:${process.env.PATH}`, CODEX_BIN: stub(b, 'codex', 'exit 0') };
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch { return {}; } };
  const r = await boot(d, {}, env); await r.halt();
  const got = { up: r.up, out: r.out, lead: read('squiggles/lead/squiggle.json'), cfg: read('config.json'), room: read('room.json') };
  return { ...got, port: r.port, clean: () => [d, b].forEach((x) => fs.rmSync(x, { recursive: true, force: true })) };
}

test('signed-out Claude: lead, hires and config go to Codex, other settings stay', async () => {
  const r = await firstRun(false);
  try {
    assert.ok(r.up, r.out);
    assert.equal(r.lead.model, 'gpt-6.1-sol'); assert.equal(r.lead.lead, true);
    assert.equal(r.room.defaults.model, 'gpt-6.1-sol');
    assert.equal(r.cfg.codex, true); assert.equal(r.cfg.port, r.port);
    assert.match(r.out, /signed out.*codex-trust-guard/);
  } finally { r.clean(); }
});

test('signed-in Claude: nothing changes', async () => {
  const r = await firstRun(true);
  try { assert.ok(r.up, r.out); assert.equal(r.lead.model, undefined); assert.ok(!r.cfg.codex); } finally { r.clean(); }
});

test('the installer never puts a bare "." on PATH when Claude is missing', () => {
  const src = fs.readFileSync(new URL('../bin/install-app.sh', import.meta.url), 'utf8');
  const lines = src.split('\n').filter((l) => /^CLAUDE(_PATH)?=/.test(l)).join('\n');
  assert.equal(execFileSync('/bin/bash', ['-euc', `${lines}\necho "[$CLAUDE_PATH]"`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }).trim(), '[]');
});
