// Merges upload themselves when the room setting `uploads` is on. Throwaway repos in the temp folder; a local bare repo stands in for GitHub, so no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { createPush, jsonlLog, Refused } from '../push.mjs';
import { createUploads } from '../uploads.mjs';
import { boot } from './room.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...ID, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const temp = (n) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), n)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The repo is in a gated goal only, so its main is locked: the strictest case.
function setup({ name = 'app', wrap = (p) => p } = {}) {
  const tmp = temp('uploads-'), home = path.join(tmp, 'home'), bare = path.join(tmp, 'gh', `${name}.git`), repo = path.join(home, name);
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(bare, { recursive: true }); git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first'); git(repo, 'push', '-q', 'origin', 'main');
  const logFile = path.join(home, '.squiggles', 'runs', 'pushes.jsonl'), file = path.join(home, '.squiggles', 'runs', 'uploads.json');
  const p = createPush({ home, data: path.join(home, '.squiggles'), goals: () => ({ now: [{ id: 'g1', repos: [`~/${name}`] }] }), log: jsonlLog(logFile), gitHub: (u) => u === bare });
  let changes = 0; const make = () => createUploads({ file, home, ...wrap(p), onChange: () => { changes++; } });
  return {
    tmp, home, bare, repo, p, file, make, u: make(), changes: () => changes,
    commit: (m, dir = repo) => git(dir, 'commit', '-q', '--allow-empty', '-m', m), head: () => git(repo, 'rev-parse', 'main'), hub: () => git(bare, 'rev-parse', 'main'),
    logged: () => fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    // Someone else pushes to GitHub: origin moves past this checkout.
    elsewhere() { const c = path.join(tmp, 'other'); git(tmp, 'clone', '-q', bare, c); git(c, 'commit', '-q', '--allow-empty', '-m', 'elsewhere'); git(c, 'push', '-q', 'origin', 'main'); },
    done: () => fs.rmSync(tmp, { recursive: true, force: true }),
  };
}

test("an approved merge uploads a locked repo's main; an ordinary push of it stays refused", async (t) => {
  const s = setup(); t.after(s.done); s.commit('merged');
  await assert.rejects(s.p.push({ repo: '~/app', branch: 'main', by: 'mo' }), (e) => e instanceof Refused && /never pushed/.test(e.message));
  assert.notEqual(s.hub(), s.head());
  const run = s.u.start({ repo: '~/app', base: 'main', by: 'owner', gated: true });
  assert.equal((await s.u.list())[0].status, 'uploading');
  assert.deepEqual(await run, { ok: true });
  assert.equal(s.hub(), s.head()); assert.deepEqual(await s.u.list(), []); assert.ok(s.changes() >= 2);
  const l = s.logged().at(-1); assert.deepEqual([l.by, l.branch, l.ok, l.merged], ['owner', 'main', true, true]);
});

test('a merge nobody approved gets no exception on a locked repo', async (t) => {
  const s = setup(); t.after(s.done); s.commit('x');
  const r = await s.u.start({ repo: s.repo, base: 'main', by: 'mo' });
  assert.equal(r.ok, false); assert.match(r.why, /never pushed/); assert.notEqual(s.hub(), s.head());
});

test('only main or master goes up this way', async (t) => {
  const s = setup(); t.after(s.done); git(s.repo, 'branch', 'release');
  assert.equal(s.u.start({ repo: s.repo, base: 'release', gated: true }), null);
  await assert.rejects(s.p.pushMerged({ repo: s.repo, branch: 'release' }), /only main or master/);
  await assert.rejects(s.p.pushMerged({ repo: s.repo }), /only main or master/);
});

test('origin moved: nothing is forced, it is listed with the reason, and Retry works once that is fixed', async (t) => {
  const s = setup(); t.after(s.done); s.commit('merged'); s.elsewhere(); const theirs = s.hub();
  const r = await s.u.start({ repo: s.repo, base: 'main', by: 'owner', gated: true });
  assert.equal(r.ok, false); assert.equal(s.hub(), theirs);
  const [e] = await s.u.list(); assert.equal(e.status, 'failed'); assert.match(e.why, /commits this checkout lacks/);
  assert.equal((await s.u.retry('app', 'owner')).ok, false); assert.equal(s.hub(), theirs);
  git(s.repo, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'main');
  assert.deepEqual(await s.u.retry('app', 'owner'), { ok: true });
  assert.equal(s.hub(), s.head()); assert.deepEqual(await s.u.list(), []);
});

test('Retry only takes a repo on the list, by folder name or path', async (t) => {
  const s = setup(); t.after(s.done); s.commit('x');
  assert.throws(() => s.u.retry('app', 'owner'), /no merge waiting/); assert.throws(() => s.u.retry('', 'owner'), /no merge waiting/); fs.mkdirSync(path.dirname(s.file), { recursive: true });
  fs.writeFileSync(s.file, JSON.stringify({ uploads: ['a', 'b'].map((d) => ({ repo: path.join(s.home, d, 'app'), base: 'main', status: 'failed', why: 'x' })) }));
  assert.throws(() => s.u.retry('app', 'owner'), /more than one/);
});

test('pushed another way since: the entry goes by itself', async (t) => {
  const s = setup(); t.after(s.done); s.commit('merged'); git(s.repo, 'remote', 'set-url', 'origin', path.join(s.tmp, 'gone'));
  const file = s.file; fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ uploads: [{ repo: s.repo, base: 'main', status: 'failed', why: 'offline' }] }));
  assert.equal((await s.u.list()).length, 1);
  git(s.repo, 'remote', 'set-url', 'origin', s.bare); git(s.repo, 'push', '-q', 'origin', 'main');
  assert.deepEqual(await s.u.list(), []);
});

test('a repo with no GitHub origin has nothing to upload: not a failure', async (t) => {
  const s = setup(); t.after(s.done); git(s.repo, 'remote', 'remove', 'origin');
  assert.deepEqual(await s.u.start({ repo: s.repo, base: 'main', gated: true }), { ok: true }); assert.deepEqual(await s.u.list(), []);
});

test('a restart mid-upload shows as failed, with Retry', async (t) => {
  const s = setup(); t.after(s.done); s.commit('merged'); fs.mkdirSync(path.dirname(s.file), { recursive: true });
  fs.writeFileSync(s.file, JSON.stringify({ uploads: [{ repo: s.repo, base: 'main', status: 'uploading' }] }));
  const u = s.make(), [e] = await u.list(); assert.equal(e.status, 'failed'); assert.match(e.why, /restarted/);
  assert.equal((await u.retry('app', 'owner')).ok, true); assert.equal(s.hub(), s.head());
});

test('a merge landing while its repo uploads goes up too', async (t) => {
  let open; const gate = new Promise((r) => { open = r; }); let runs = 0;
  const s = setup({ wrap: (p) => ({ ...p, pushMerged: async (o) => { const r = await p.pushMerged(o); if (!runs++) await gate; return r; } }) }); t.after(s.done);
  s.commit('one'); const one = s.u.start({ repo: s.repo, base: 'main', gated: true });
  for (let i = 0; i < 200 && s.hub() !== s.head(); i++) await sleep(25);
  s.commit('two'); const two = s.u.start({ repo: s.repo, base: 'main', gated: true }); open();
  await Promise.all([one, two]); assert.equal(runs, 2); assert.equal(s.hub(), s.head());
});

// The real server: Merge on the page, then GitHub has it. The temp home's own git config sends git@github.com to a local bare repo.
test('live: off by default; on, a merge uploads main; a failure is listed and only the user or the lead can retry', async (t) => {
  const tmp = temp('uploads-live-'), home = path.join(tmp, 'home'), data = path.join(tmp, 'data'), bare = path.join(tmp, 'app.git'), repo = path.join(home, 'app'); let room;
  t.after(async () => { await room?.halt(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  for (const p of [repo, data, bare]) fs.mkdirSync(p, { recursive: true });
  const ssh = path.join(tmp, 'ssh'), down = path.join(tmp, 'down');
  fs.writeFileSync(ssh, `#!/bin/sh\n[ -f '${down}' ] && { echo 'network is down' >&2; exit 1; }\nfor c; do :; done\ncase "$c" in git-receive-pack*) exec git receive-pack '${bare}';; *) exec git upload-pack '${bare}';; esac\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(home, '.gitconfig'), `[core]\n\tsshCommand = ${ssh}\n[user]\n\tname = t\n\temail = t@t\n`);
  git(bare, 'init', '-q', '--bare', '-b', 'main'); git(repo, 'init', '-q', '-b', 'main');
  const add = (f) => { fs.writeFileSync(path.join(repo, f), f); git(repo, 'add', f); git(repo, 'commit', '-qm', f); };
  add('a'); git(repo, 'push', '-q', bare, 'main'); git(repo, 'remote', 'add', 'origin', 'git@github.com:t/app.git');
  room = await boot(data, {}, { HOME: home }); assert.ok(room.up, room.out);
  const base = `http://127.0.0.1:${room.port}`, PAGE = { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', origin: base };
  const post = async (p, b, headers = PAGE) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})), cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  const cli = (...a) => { const r = spawnSync(process.execPath, [path.join(REPO, 'bin', 'agents.mjs'), ...a], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, SQUIGGLES_HOME: data } }); return r.status ? `ERR ${r.stderr}${r.stdout}` : r.stdout.trim(); };
  const CODE = 'demo-code-not-real';
  assert.equal((await post('/api/passcode', { op: 'set', code: CODE })).status, 200);
  PAGE.cookie = (await post('/api/passcode', { op: 'unlock', code: CODE })).cookie; assert.ok(PAGE.cookie);
  const g = (await post('/api/goals', { op: 'add', title: 'Gated', tier: 'now', repos: ['~/app'] })).body; assert.ok(g.id, JSON.stringify(g));
  const review = async (f) => {
    const id = (await post('/api/tasks', { op: 'add', title: `Add ${f}`, goal: g.id })).body.id, br = `${id}-x`; assert.ok(id);
    git(repo, 'checkout', '-qb', br); add(f); git(repo, 'checkout', '-q', 'main');
    const out = cli('task', 'move', id, 'review', br, 'ran it: works'); assert.doesNotMatch(out, /ERR/, out);
    return id;
  };
  const merge = async (f) => { const m = await post('/api/merges', { op: 'merge', id: await review(f) }); assert.equal(m.status, 200, JSON.stringify(m.body)); return m.body; };
  const hub = () => git(bare, 'rev-parse', 'main'), head = () => git(repo, 'rev-parse', 'main'), list = async () => (await fetch(`${base}/api/uploads`, { headers: PAGE })).json();
  const settled = async () => { for (let i = 0; i < 200; i++) { const l = await list(); if (!l.some((u) => u.status === 'uploading')) return l; await sleep(100); } throw new Error('still uploading'); };

  // Off: the merge stays on this Mac.
  const first = hub(); assert.equal(cli('uploads'), 'uploads off');
  assert.deepEqual((await merge('b')).uploading, []); assert.deepEqual(await list(), []); assert.equal(hub(), first); assert.notEqual(head(), first);
  assert.equal(fs.existsSync(path.join(data, 'runs', 'pushes.jsonl')), false, 'nothing was even tried');
  // Turning it on takes the unlocked page or the lead.
  assert.equal((await post('/api/room', { action: 'uploads', value: 'maybe' })).status, 400);
  assert.notEqual((await post('/api/room', { action: 'uploads', value: 'on' }, {})).status, 200); assert.match(cli('uploads', 'on'), /ERR/); assert.equal(cli('uploads'), 'uploads off');
  assert.equal((await post('/api/room', { action: 'uploads', value: 'on' })).status, 200); assert.equal(cli('uploads'), 'uploads on');

  assert.equal((await merge('c')).uploading.length, 1);
  assert.deepEqual(await settled(), []); assert.equal(hub(), head()); assert.match(git(bare, 'ls-tree', '--name-only', 'main'), /^c$/m);

  fs.writeFileSync(down, ''); const before = hub(); await merge('d'); // the merge itself still lands
  const [e] = await settled(); assert.equal(e.status, 'failed'); assert.equal(hub(), before); assert.match(cli('merges'), /NOT ON GITHUB.*merge upload/);
  fs.rmSync(down);
  const no = await post('/api/merges', { op: 'upload', repo: 'app' }, {}); assert.equal(no.status, 403, JSON.stringify(no.body)); assert.match(cli('merge', 'upload', 'app'), /ERR/); assert.equal(hub(), before);
  const ok = await post('/api/merges', { op: 'upload', repo: 'app' }); assert.equal(ok.body.ok, true, JSON.stringify(ok.body));
  assert.equal(hub(), head()); assert.deepEqual(await list(), []);
  const direct = await post('/api/push', { repo: '~/app', branch: 'main' }); assert.equal(direct.status, 403); assert.match(direct.body.error, /never pushed/);
});
