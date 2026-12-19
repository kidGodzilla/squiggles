// End to end: a real server in a temp room with a git that can be made slow. A stall's line in runs/stalls.jsonl says what held
// the room: the git call by repo and subcommand, or the Mac pausing the whole process. And a repo read from its files isn't held.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { boot } from './room.mjs';

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'stalls-')));
const HOME = path.join(d, 'home'), BIN = path.join(d, 'stub'), SLOW = path.join(d, 'slow');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REAL = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
const stalls = () => { try { return fs.readFileSync(path.join(d, 'runs', 'stalls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
let room, base;
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
async function until(fn, what) { for (const end = Date.now() + 15000; Date.now() < end; await sleep(50)) { const v = fn(); if (v) return v; } throw new Error(`timed out: ${what}; ${JSON.stringify(stalls())}`); }

before(async () => {
  for (const x of [HOME, BIN]) fs.mkdirSync(x);
  const s = path.join(d, 'squiggles', 'lead'); fs.mkdirSync(s, { recursive: true });
  fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name: 'Lead', role: 'Test', cwd: '~', every: 0, paused: false, permissionMode: 'auto', lead: true }));
  fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  // odd's git folder has a layout the file reader refuses, so the board asks git there.
  const repos = ['plain', 'odd'].map((n) => path.join(d, n));
  for (const r of repos) {
    fs.mkdirSync(r); const g = (...a) => execFileSync(REAL, ['-C', r, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'pipe' });
    g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'one'); g('checkout', '-q', '-b', 'work'); g('commit', '-q', '--allow-empty', '-m', 'two'); g('checkout', '-q', 'main');
  }
  fs.mkdirSync(path.join(repos[1], '.git', 'reftable'));
  fs.writeFileSync(path.join(d, 'goals.json'), JSON.stringify({ active: repos.map((r) => ({ id: path.basename(r), title: 'App', merge: 'gated', repos: [r] })) }));
  fs.writeFileSync(path.join(BIN, 'git'), `#!/bin/sh\n[ -e '${SLOW}' ] && sleep 0.4\nexec '${REAL}' "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  room = await boot(d, {}, { HOME, PATH: `${BIN}:${process.env.PATH}` });
  assert.ok(room.up, room.out); base = `http://127.0.0.1:${room.port}`; await sleep(1500);
});
after(() => room?.stop());

// Sends a task in this repo to review while git is slow; returns the stall lines it made and the longest another request waited.
async function review(goal) {
  const t = await (await post('/api/tasks', { op: 'add', title: `Change in ${goal}`, goal, owner: 'lead' })).json(); assert.ok(t.id, JSON.stringify(t));
  const n = stalls().length; let worst = 0, over = false; fs.writeFileSync(SLOW, '');
  const move = post('/api/tasks', { op: 'move', id: t.id, status: 'review', branch: `${path.join(d, goal)}:work`, note: 'ran it', ask: 'The change for the app, please read it and merge it if it seems right to you.' }).finally(() => { over = true; });
  while (!over) { const at = Date.now(); await fetch(`${base}/api/health`, { headers: { connection: 'close' } }); worst = Math.max(worst, Date.now() - at); await sleep(50); }
  fs.rmSync(SLOW); const r = await move; assert.equal(r.status, 200, await r.text()); await sleep(600);
  return { worst, lines: stalls().slice(n) };
}

test('a repo read from its files holds nobody, however slow git is', async () => {
  const { worst, lines } = await review('plain');
  assert.ok(worst < 1000, `another request waited ${worst} ms; ${JSON.stringify(lines)}`);
});

test('a paused process is told apart from a blocked loop', async () => {
  const n = stalls().length; process.kill(room.pid, 'SIGSTOP'); await sleep(2500); process.kill(room.pid, 'SIGCONT');
  const s = await until(() => stalls().slice(n).find((x) => x.ms >= 1000), 'the pause was logged');
  assert.ok(s.other >= 1500, `the second thread was late too: ${s.other} ms`); assert.equal(s.syncN, 0);
});

test('a stall on git names the repo and subcommand, and the second thread was on time', async () => {
  const { worst, lines } = await review('odd');
  assert.ok(worst >= 1000, `the room was held: ${worst} ms`);
  const s = lines.find((x) => x.ms >= 1000); assert.ok(s, JSON.stringify(lines));
  assert.match(s.sync.join(), /git odd rev-parse \d+ms/); assert.ok(s.syncN >= 1 && s.syncMs >= 1000, JSON.stringify(s));
  assert.ok(s.other < s.ms / 2, JSON.stringify(s)); assert.ok('spawnMs' in s && 'spawnN' in s);
});
