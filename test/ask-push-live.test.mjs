// End to end: a command the owner runs from Review may push through the CLI, as the squiggle that filed it, and only while it runs.
// A real server in a temp room. A bare repo stands in for GitHub: the server is a copy whose createPush alone gets the gitHub option.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createAsks } from '../asks.mjs';
import { boot } from './room.mjs';

const REPO = path.resolve(import.meta.dirname, '..');
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ask-push-')));
const DATA = path.join(top, 'data'), HOME = path.join(top, 'home'), APP = path.join(top, 'app'), BIN = path.join(top, 'stub'), WORK = path.join(HOME, 'demo'), BARE = path.join(top, 'gh', 'demo.git');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f) => { for (const end = Date.now() + 60e3; Date.now() < end; await pause(100)) { let v; try { v = await f(); } catch {} if (v) return v; } throw new Error(`timed out: ${what}`); };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const remote = (b) => { try { return git(BARE, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`); } catch { return ''; } };
const branch = (b) => { git(WORK, 'checkout', '-q', '-B', b); git(WORK, 'commit', '-q', '--allow-empty', '-m', b); return git(WORK, 'rev-parse', 'HEAD'); };
const pushes = () => fs.readFileSync(path.join(DATA, 'runs/pushes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
let room, base, cookie = '';
const post = async (url, b) => { const r = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', origin: base, ...(cookie && { cookie }) }, body: JSON.stringify(b) }); cookie ||= r.headers.get('set-cookie')?.split(';')[0] || ''; return { status: r.status, body: await r.json().catch(() => null) }; };
// The ask goes straight into the store, as a squiggle's process would have filed it; Run is the real route with the owner's session.
async function ask(cmd) {
  const store = createAsks({ file: path.join(DATA, 'runs/asks.json'), log: path.join(DATA, 'runs/asks.log') });
  const a = store.file({ by: 'dev', cwd: WORK, cmd, why: 'test' }), r = await post('/api/asks', { op: 'run', id: a.id, sha: a.sha });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return until(`ask ${a.id}`, () => { const x = store.get(a.id); return ['done', 'failed'].includes(x.status) && x; });
}
const cli = (b) => `${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(APP, 'bin/agents.mjs'))} push ${JSON.stringify(WORK)} ${b}`;

before(async () => {
  for (const x of [DATA, WORK, BIN, path.dirname(BARE)]) fs.mkdirSync(x, { recursive: true });
  fs.cpSync(REPO, APP, { recursive: true, filter: (f) => !['.git', 'node_modules', 'test', 'site', 'docs'].includes(path.relative(REPO, f)) });
  const srv = path.join(APP, 'server.mjs'), parts = fs.readFileSync(srv, 'utf8').split('createPush({ data: DATA,'); assert.equal(parts.length, 2, 'one createPush call to point at the stand-in');
  fs.writeFileSync(srv, parts.join(`createPush({ gitHub: (u) => u === ${JSON.stringify(BARE)}, data: DATA,`));
  fs.writeFileSync(path.join(BIN, 'claude'), '#!/bin/sh\nexec cat > /dev/null\n', { mode: 0o755 });
  for (const [id, lead] of [['lead', true], ['dev', false]]) {
    const s = path.join(DATA, 'squiggles', id); fs.mkdirSync(s, { recursive: true });
    fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name: id, role: 'Test', cwd: '~', every: 0, paused: true, lead, permissionMode: 'auto' }));
    fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  }
  git(WORK, 'init', '-q', '-b', 'main'); git(WORK, 'commit', '-q', '--allow-empty', '-m', 'first');
  git(top, 'clone', '-q', '--bare', WORK, BARE); git(WORK, 'remote', 'add', 'origin', BARE);
  room = await boot(DATA, {}, { HOME, PATH: `${BIN}:${process.env.PATH}` }, srv);
  assert.ok(room.up, room.out); base = `http://127.0.0.1:${room.port}`;
  assert.equal((await post('/api/passcode', { op: 'set', code: '24682468' })).status, 200); assert.ok(cookie);
});
after(async () => { await room?.stop(); fs.rmSync(top, { recursive: true, force: true }); });

test('an approved command pushes a repo through the CLI, logged as its filer', async () => {
  const sha = branch('approved'), r = await ask(`echo start; ${cli('approved')}; echo end`);
  assert.equal(remote('approved'), sha, r.out); assert.doesNotMatch(r.out, /passcode/);
  const last = pushes().at(-1); assert.equal(last.by, 'dev'); assert.equal(last.branch, 'approved');
});

test('a child left running after the command ends gains nothing', async () => {
  branch('left'); const out = path.join(top, 'left.txt');
  await ask(`( while [ ! -e ${top}/go ]; do sleep 0.1; done; ${cli('left')} ) > ${out} 2>&1 &\necho left`);
  await pause(300); fs.writeFileSync(path.join(top, 'go'), '');
  const said = await until('left child', () => fs.readFileSync(out, 'utf8').trim());
  assert.match(said, /Unlock with the room passcode first/); assert.equal(remote('left'), '');
});

test('while an ask runs, a process outside it and other locked routes from inside it are refused as before', async () => {
  branch('outside'); const inside = path.join(top, 'inside.txt');
  const curl = (url, b) => `curl -s -X POST -H 'content-type: application/json' -d '${JSON.stringify(b)}' ${base}${url}`;
  const running = ask(`${curl('/api/asks', { op: 'run', id: 'a1', sha: 'x' })} > ${inside}; ${curl('/api/squiggles/dev/update', { trust: 'high' })} >> ${inside}; touch ${top}/up; while [ ! -e ${top}/stop ]; do sleep 0.1; done`);
  await until('ask up', () => fs.existsSync(path.join(top, 'up')));
  const r = await fetch(`${base}/api/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo: WORK, branch: 'outside', by: 'dev' }) });
  fs.writeFileSync(path.join(top, 'stop'), ''); await running;
  assert.equal(r.status, 403); assert.equal(remote('outside'), '');
  const said = fs.readFileSync(inside, 'utf8'); assert.equal((said.match(/passcode/g) || []).length, 2, said);
});
