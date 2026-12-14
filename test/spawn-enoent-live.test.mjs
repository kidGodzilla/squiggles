// End to end: a squiggle whose provider CLI is missing (spawn ENOENT) fails its own turn; the server and
// other turns live on. Before the fix an unhandled 'error' crashed the server. HOME is a temp room.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveBin } from '../bins.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spawn-enoent-')));
const SRC = process.env.SRC || REPO;
const HOME = path.join(room, 'home'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub');
const GONE = path.join(room, 'no-such-dir', 'cli');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const events = (id) => { try { return fs.readFileSync(path.join(DATA, 'runs', `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
async function until(fn, what, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${typeof what === 'function' ? what() : what}`);
}
const port = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => res(p)); }); });

const stub = `#!/usr/bin/env node
const id = process.env.AGENTS_ID, sid = 'stub-' + id;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let buf = '', n = 0;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    n++;
    out({ type: 'system', subtype: 'init', session_id: sid });
    out({ type: 'assistant', message: { id: 'm' + n, content: [{ type: 'text', text: 'IDLE: nothing new' }], usage: { input_tokens: 5, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } } });
    out({ type: 'result', subtype: 'success', result: 'IDLE: nothing new', session_id: sid, usage: {}, total_cost_usd: n });
  }
});
process.stdin.on('end', () => process.exit(0));
`;

let server, base, log = '';
const api = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const wake = (id, text) => api(`/api/squiggles/${id}/send`, { text, from: 'harness' });
const up = () => fetch(`${base}/api/humans`).then((r) => r.ok).catch(() => false);

before(async () => {
  fs.mkdirSync(HOME); fs.mkdirSync(BIN); fs.mkdirSync(path.join(DATA, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ codex: true, pi: ['test/pi-model'], cursor: ['test-cursor-model'] }));
  for (const [id, extra] of [['boss', { lead: true }], ['ok', {}], ['cx', { model: 'gpt-6.1-sol' }], ['pi', { model: 'test/pi-model' }], ['cu', { model: 'test-cursor-model' }]]) {
    const d = path.join(DATA, 'squiggles', id); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'squiggle.json'), JSON.stringify({ name: id, role: 'Test', cwd: '~', every: 0, paused: true, permissionMode: 'auto', ...extra }));
    fs.writeFileSync(path.join(d, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(d, 'journal.md'), '');
  }
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  // Cursor turns refuse to start unfenced; fence the temp home so the spawn itself is what fails.
  fs.mkdirSync(path.join(HOME, '.cursor')); fs.writeFileSync(path.join(HOME, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { preToolUse: [{ command: path.join(SRC, 'cursor', 'guard.sh'), failClosed: true }] } }));
  const p = await port(); base = `http://127.0.0.1:${p}`;
  server = spawn(process.execPath, ['server.mjs'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME, SQUIGGLES_HOME: DATA, PORT: String(p), PATH: `${BIN}:${process.env.PATH}`, CODEX_BIN: GONE, PI_BIN: GONE, CURSOR_BIN: GONE } });
  server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  await until(up, () => `server up: ${log.slice(-400)}`);
});
after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => { server.on('exit', r); setTimeout(r, 3000); }); }
  await sleep(500);
  fs.rmSync(room, { recursive: true, force: true });
});

test('a missing provider CLI ends that turn with a log, and the server keeps serving', async () => {
  for (const id of ['cx', 'pi', 'cu']) {
    await wake(id, 'wake');
    await until(() => events(id).some((e) => e.k === 'log' && /could not start: spawn .*ENOENT/.test(e.text)), () => `${id} logged: ${JSON.stringify(events(id))} ${log.slice(-600)}`);
    await until(() => events(id).some((e) => e.k === 'end'), () => `${id} turn ended: ${JSON.stringify(events(id))}`);
    assert.ok(await up(), `server alive after ${id}: ${log.slice(-600)}`);
  }
  await sleep(1000);
  assert.ok(await up(), `server alive: ${log.slice(-600)}`);
  assert.equal(server.exitCode, null);
  // A Claude squiggle still runs a whole turn.
  await wake('ok', 'wake');
  await until(() => events('ok').some((e) => e.k === 'end'), () => `ok turn ended: ${log.slice(-400)}`);
});

test('resolveBin: a bare name is found on PATH, a path or unknown name comes back as given', () => {
  assert.equal(resolveBin('claude', BIN), path.join(BIN, 'claude'));
  assert.equal(resolveBin('/x/y'), '/x/y');
  assert.equal(resolveBin('no-such-cli-anywhere', BIN), 'no-such-cli-anywhere');
});
