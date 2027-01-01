// End to end on a fake `codex app-server`: a subagent's turn ending leaves the squiggle's turn open, Stop ends running
// commands, task worktrees are writable, and a squiggle whose folder is gone says so.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { boot } from './room.mjs';
import { HOOK_CMD, HOOK_KEY } from '../codex/guard.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cx-turns-')));
const DATA = path.join(tmp, 'data'), REPO = path.join(tmp, 'lib'), WT = path.join(tmp, 'wt'), CALLS = path.join(tmp, 'calls.jsonl'), FAKE = path.join(tmp, 'codex');
const fake = `#!/usr/bin/env node
const fs = require('fs'), log = (o) => fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify({ id: process.env.AGENTS_ID, ...o }) + '\\n');
if (process.argv[2] === '--version') { console.log('codex-cli 0.180.0'); process.exit(); }
if (process.argv[2] === 'login') process.exit(1);
log({ args: process.argv.slice(2) });
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n'), ev = (method, params) => out({ method, params });
const say = (threadId, text) => ev('item/completed', { threadId, item: { type: 'agentMessage', id: text, text } });
const done = (threadId, id, status = 'completed') => ev('turn/completed', { threadId, turn: { id, status } });
let buf = ''; process.stdin.on('data', (d) => { buf += d; const l = buf.split('\\n'); buf = l.pop(); for (const x of l) on(JSON.parse(x)); });
function on({ id, method, params: p }) {
  if (!id) return; log({ method, threadId: p?.threadId });
  const ok = (result) => out({ id, result });
  if (method === 'hooks/list') return ok({ data: [{ hooks: [{ key: ${JSON.stringify(HOOK_KEY)}, command: ${JSON.stringify(HOOK_CMD)}, enabled: true, trustStatus: 'trusted' }] }] });
  if (method === 'thread/start' || method === 'thread/resume') return ok({ thread: { id: 'main' }, activePermissionProfile: { id: 'squiggle' } });
  if (method === 'turn/interrupt') { ok({}); return p.threadId === 'main' && done('main', 'T', 'interrupted'); }
  if (method !== 'turn/start') return ok({});
  ok({ turn: { id: 'T' } }); ev('turn/started', { threadId: 'main', turn: { id: 'T' } });
  const text = p.input[0].text;
  if (/SUBAGENT/.test(text)) {
    ev('turn/started', { threadId: 'kid', turn: { id: 'K' } }); say('kid', 'kid words'); done('kid', 'K');
    setTimeout(() => { say('main', 'IDLE: parent finished'); done('main', 'T'); }, 300);
  } else if (/LONG/.test(text)) ev('turn/started', { threadId: 'kid2', turn: { id: 'K2' } });
  else { say('main', 'IDLE: ok'); done('main', 'T'); }
}
`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const events = (id) => lines(path.join(DATA, 'runs', `${id}.jsonl`));
async function until(fn, what, ms = 10000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await fn(); if (v) return v; } throw new Error(`timed out: ${what}`); }
let room; const url = (p) => `http://127.0.0.1:${room.port}/api${p}`;
let cookie = ''; // the owner's page, unlocked
const page = () => ({ 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', origin: `http://127.0.0.1:${room.port}`, ...(cookie && { cookie }) });
const post = async (p, b) => { const r = await fetch(url(p), { method: 'POST', headers: page(), body: JSON.stringify(b) }); cookie = (r.headers.get('set-cookie') || '').split(';')[0] || cookie; return { code: r.status, ...(await r.json()) }; };
const put = (id, more) => { const d = path.join(DATA, 'squiggles', id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'squiggle.json'), JSON.stringify({ name: id, role: 'Test', cwd: REPO, every: 0, paused: false, permissionMode: 'auto', model: 'gpt-6.1-sol', ...more })); fs.writeFileSync(path.join(d, 'charter.md'), 'Test.\n'); fs.writeFileSync(path.join(d, 'journal.md'), ''); };

before(async () => {
  fs.mkdirSync(path.join(DATA, 'runs'), { recursive: true }); fs.mkdirSync(REPO); fs.writeFileSync(FAKE, fake, { mode: 0o755 });
  for (const a of [['init', '-q', '-b', 'main'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x']]) execFileSync('git', ['-C', REPO, ...a]);
  put('boss', { lead: true }); put('bolt', {}); put('lost', { cwd: path.join(tmp, 'nowhere') });
  fs.writeFileSync(path.join(DATA, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'G', merge: 'gated', repos: [REPO] }], hold: [], next: [], done: [] }));
  fs.writeFileSync(path.join(DATA, 'tasks.json'), JSON.stringify({ tasks: [{ id: 't1', title: 'Add a helper', status: 'todo', goal: 'g', owner: 'bolt', created: '2027-01-01', confirmed: '2027-01-01' }] }));
  room = await boot(DATA, { codex: true }, { CODEX_BIN: FAKE, AGENTS_WT: WT }); assert.ok(room.up, room.out);
  assert.equal((await post('/passcode', { op: 'set', code: '24682468' })).code, 200); assert.ok(cookie);
});
after(async () => { await room?.halt(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('a subagent finishing leaves the turn open', async () => {
  await post('/squiggles/boss/send', { text: 'SUBAGENT', from: 'harness' });
  await until(() => events('boss').some((e) => e.k === 'end'), 'boss ends');
  const ev = events('boss'), ends = ev.filter((e) => e.k === 'end');
  assert.equal(ends.length, 1); assert.match(ends[0].note, /parent finished/);
  assert.ok(ev.findIndex((e) => /parent finished/.test(e.text || '')) < ev.findIndex((e) => e.k === 'end'));
  assert.ok(!ev.some((e) => /kid words/.test(e.text || '')), 'a subagent does not speak as the squiggle');
});

test('its task worktree is writable before it exists, and can not become its folder', async () => {
  await post('/squiggles/bolt/send', { text: 'hi', from: 'harness' });
  const start = await until(() => lines(CALLS).find((c) => c.id === 'bolt' && c.args), 'bolt server starts');
  const at = path.join(WT, 'lib-t1');
  assert.ok(start.args.some((a) => a.includes(`${JSON.stringify(at)}="write"`)), start.args.join(' '));
  const made = await post('/tasks', { op: 'worktree', id: 't1' }); assert.equal(made.path, at);
  const no = await post('/squiggles/bolt/update', { cwd: at }); assert.equal(no.code, 400); assert.match(no.error, /goes away at merge/);
  assert.equal((await post('/squiggles/bolt/update', { cwd: REPO })).code, 200);
});

test('stop ends the running commands of the turn and its subagents', async () => {
  await until(() => events('bolt').some((e) => e.k === 'end'), 'bolt idle');
  await post('/squiggles/bolt/send', { text: 'LONG', from: 'harness' });
  await until(() => lines(CALLS).filter((c) => c.id === 'bolt' && c.method === 'turn/start').length === 2, 'second turn starts'); await sleep(100);
  assert.equal((await post('/squiggles/bolt/stop', {})).code, 200);
  const cleaned = () => [...new Set(lines(CALLS).filter((c) => c.id === 'bolt' && c.method === 'thread/backgroundTerminals/clean').map((c) => c.threadId))].sort();
  await until(() => cleaned().length >= 2, 'terminals cleaned'); assert.deepEqual(cleaned(), ['kid2', 'main']);
});

test('a missing folder is named, and stuck lists it', async () => {
  await post('/squiggles/lost/send', { text: 'hi', from: 'harness' });
  const l = await until(async () => { const x = await fetch(url('/stuck')).then((r) => r.json()); return x.find((y) => y.id === 'lost') && x; }, 'stuck lists it');
  const x = l.find((y) => y.id === 'lost'); assert.equal(x.kind, 'failed'); assert.match(x.text, /folder is gone.*nowhere/);
});
