// End to end with a stub Codex 0.180 app-server: every thread runs under the squiggle permission profile.
// The stub copies Codex: a resumed thread keeps its saved permissions unless thread/resume names a profile.
// A thread Codex won't move to the profile, a deny list or Codex version that can't be read, refuses the turn.
// Fence settings, the room's code and data stay read-only even for a squiggle working in home.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = process.env.SRC || REPO;
const { HOOK_KEY, HOOK_CMD } = await import(path.join(SRC, 'codex', 'guard.mjs'));
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codex-profile-')));
const HOME = path.join(room, 'home'), DATA = path.join(room, 'data'), LOG = path.join(room, 'calls');
const CODEX = path.join(room, 'codex');
const SETTINGS = path.join(HOME, '.claude', 'settings.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const events = (id) => { try { return fs.readFileSync(path.join(DATA, 'runs', `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const calls = (id) => { try { return fs.readFileSync(path.join(LOG, `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
async function until(fn, what, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${typeof what === 'function' ? what() : what}`);
}
const port = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => res(p)); }); });

const stub = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
if (process.argv[2] === '--version') { if (fs.existsSync(${JSON.stringify(path.join(room, 'no-version'))})) process.exit(1); console.log('codex-cli 0.180.0'); process.exit(0); }
const log = (o) => fs.appendFileSync(path.join(${JSON.stringify(LOG)}, process.env.AGENTS_ID + '.jsonl'), JSON.stringify(o) + '\\n');
log({ args: process.argv.slice(2) });
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
// A thread saved under the old sandbox: Codex reapplies its saved permissions unless the request names a profile.
// "stale" is one Codex keeps on its saved permissions whatever the request says.
const active = (m, p) => m === 'thread/start' ? (p.permissions || 'squiggle') : p.threadId === 'stale' ? ':workspace' : (p.permissions || ':workspace');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    const m = JSON.parse(l); log({ method: m.method, params: m.params });
    if (m.id == null) continue;
    let result = {};
    if (m.method === 'hooks/list') result = { data: [{ hooks: [{ key: ${JSON.stringify(HOOK_KEY)}, command: ${JSON.stringify(HOOK_CMD)}, enabled: true, trustStatus: 'trusted' }] }] };
    if (m.method === 'thread/start' || m.method === 'thread/resume') result = { thread: { id: m.params.threadId || 'new-thread' }, activePermissionProfile: { id: active(m.method, m.params) } };
    if (m.method === 'turn/start') result = { turn: { id: 'turn-1' } };
    out({ id: m.id, result });
    if (m.method === 'turn/start') {
      out({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'a1', text: 'IDLE: nothing new' } } });
      out({ method: 'turn/completed', params: { turn: { id: 'turn-1', status: 'completed' } } });
    }
  }
});
process.stdin.on('end', () => process.exit(0));
`;

let server, base, log = '';
const api = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const wake = (id) => api(`/api/squiggles/${id}/send`, { text: 'wake', from: 'harness' });
const up = () => fetch(`${base}/api/humans`).then((r) => r.ok).catch(() => false);
const ends = (id) => events(id).filter((e) => e.k === 'end').length;
async function turn(id) {
  const n = ends(id);
  await wake(id);
  await until(() => ends(id) > n, () => `${id} turn ended: ${JSON.stringify(events(id).slice(-6))} ${log.slice(-400)}`);
}

before(async () => {
  for (const d of [HOME, LOG, path.join(DATA, 'runs'), path.dirname(SETTINGS)]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ codex: true }));
  for (const [id, extra] of [['boss', { lead: true }], ['old', { resume: 'saved-thread' }], ['stale', { resume: 'stale' }], ['fresh', {}], ['nover', {}], ['home', {}]]) {
    const d = path.join(DATA, 'squiggles', id); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'squiggle.json'), JSON.stringify({ name: id, role: 'Test', cwd: '~', every: 0, paused: true, permissionMode: 'auto', model: 'gpt-6.1-sol', ...extra }));
    fs.writeFileSync(path.join(d, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(d, 'journal.md'), '');
  }
  fs.writeFileSync(CODEX, stub, { mode: 0o755 });
  const p = await port(); base = `http://127.0.0.1:${p}`;
  server = spawn(process.execPath, ['server.mjs'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME, SQUIGGLES_HOME: DATA, PORT: String(p), CODEX_BIN: CODEX } });
  server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  await until(up, () => `server up: ${log.slice(-400)}`);
});
after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => { server.on('exit', r); setTimeout(r, 3000); }); }
  await sleep(500);
  fs.rmSync(room, { recursive: true, force: true });
});

test('an unreadable Codex version refuses the turn and is not remembered', async () => {
  fs.writeFileSync(path.join(room, 'no-version'), '');
  await turn('nover');
  assert.ok(events('nover').some((e) => e.k === 'log' && /Can't read the Codex version/.test(e.text)), JSON.stringify(events('nover').slice(-4)));
  assert.ok(!calls('nover').some((x) => x.args), 'no server without a version');
  fs.rmSync(path.join(room, 'no-version'));
  await turn('nover');
  assert.ok(calls('nover').some((x) => x.method === 'turn/start'), 'runs once the version reads');
});

test('a squiggle working in home cannot rewrite its fence, the room code or the room data', async () => {
  await turn('home');
  const args = calls('home').find((x) => x.args).args.join(' ');
  const mode = (p) => (args.match(new RegExp(`${JSON.stringify(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}="(\\w+)"`)) || [])[1];
  assert.equal(mode(HOME), 'write');
  for (const p of [path.join(HOME, '.codex'), path.join(HOME, '.claude', 'settings.json'), path.join(HOME, '.claude', 'hooks'), DATA, SRC]) assert.equal(mode(p), 'read', p);
  for (const p of [path.join(DATA, 'squiggles', 'home'), path.join(DATA, 'files')]) assert.equal(mode(p), 'write', p);
  for (const f of ['squiggle.json', 'settings.json']) assert.equal(mode(path.join(DATA, 'squiggles', 'home', f)), 'read', f);
});

test('a resumed thread is moved onto the profile, and the turn runs', async () => {
  await turn('old');
  const c = calls('old');
  assert.deepEqual(c.find((x) => x.method === 'initialize').params.capabilities, { experimentalApi: true });
  const resume = c.find((x) => x.method === 'thread/resume').params;
  assert.equal(resume.threadId, 'saved-thread');
  assert.equal(resume.permissions, 'squiggle');
  assert.equal(resume.sandbox, undefined, 'a profile and a sandbox mode cannot be combined');
  assert.ok(c.some((x) => x.method === 'turn/start'), JSON.stringify(c));
});

test('a thread Codex keeps off the profile refuses the turn', async () => {
  await turn('stale');
  assert.ok(events('stale').some((e) => e.k === 'log' && /":workspace", not the squiggle profile/.test(e.text)), JSON.stringify(events('stale')));
  assert.ok(!calls('stale').some((x) => x.method === 'turn/start'), 'no turn on the stale thread');
});

test('a deny list change restarts the server; a broken settings file refuses the turn', async () => {
  await turn('fresh');
  assert.equal(calls('fresh').filter((x) => x.args).length, 1);
  fs.mkdirSync(path.join(HOME, '.aws'));
  fs.writeFileSync(SETTINGS, JSON.stringify({ permissions: { deny: ['Read(~/.aws/**)', 'Edit(~/.gitconfig)'] } }));
  await turn('fresh');
  const starts = calls('fresh').filter((x) => x.args);
  assert.equal(starts.length, 2, 'restarted with the new list');
  assert.ok(starts[1].args.some((a) => a.includes(`${JSON.stringify(path.join(HOME, '.aws'))}="deny"`)), starts[1].args.join(' '));
  assert.ok(starts[1].args.some((a) => a.includes(`${JSON.stringify(path.join(HOME, '.gitconfig'))}="read"`)), 'an Edit deny is read-only');
  fs.writeFileSync(SETTINGS, '{ not json');
  await turn('fresh');
  assert.ok(events('fresh').some((e) => e.k === 'log' && /Can't read the deny list/.test(e.text)), JSON.stringify(events('fresh').slice(-4)));
  assert.equal(calls('fresh').filter((x) => x.method === 'turn/start').length, 2, 'no turn without the deny list');
  assert.ok(await up());
});
