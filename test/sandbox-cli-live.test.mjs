// End to end: Cursor and Pi squiggles' CLIs run under sandbox-exec. The stub CLI can't read the room's key file or a
// path in Claude's Read deny list, nor write Claude's settings, the room's code or another squiggle's config, but
// writes as usual; a running Pi takes a changed deny list on its next turn; a
// deny list that can't be read refuses the turn.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { KEY_FILES } from '../fence.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-cli-')));
const SRC = process.env.SRC || REPO;
const HOME = path.join(room, 'home'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub'), TMP = path.join(room, 'tmp'), OUT = path.join(TMP, 'out');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const events = (id) => { try { return fs.readFileSync(path.join(DATA, 'runs', `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
async function until(fn, what, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${typeof what === 'function' ? what() : what}`);
}
const port = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => res(p)); }); });

// The stub Cursor reports what it could read and write, then exits.
const stub = `#!/bin/sh
case "$1" in models|--version) exit 1;; esac # the room's own look at the CLI, which isn't a turn
{ cat "${DATA}/${KEY_FILES[0]}"; echo "key=$?"; cat "${HOME}/secret/x"; echo "sec=$?"; echo w > "${OUT}/w"; echo "write=$?";
  echo x > "${HOME}/.claude/settings.json"; echo "settings=$?"; echo x > "${HOME}/.claude/hooks/x"; echo "hook=$?";
  echo x > "${SRC}/.jail-probe"; echo "code=$?"; echo x > "${DATA}/squiggles/boss/squiggle.json"; echo "other=$?";
  echo j >> "${DATA}/squiggles/cu/journal.md"; echo "journal=$?"; echo c > cwd-probe; echo "cwd=$?";
  echo x > "${HOME}/.profile"; echo "rc=$?"; echo x > "${HOME}/.gitconfig"; echo "git=$?"; } > "${OUT}/probe" 2>&1
`;

// The stub Pi notes its pid, then answers each prompt with what it could read.
const piStub = `#!/bin/sh
echo $$ >> "${OUT}/pi-pids"
while IFS= read -r line; do
  { cat "${HOME}/secret2/x"; echo "s2=$?"; } > "${OUT}/pi-probe" 2>&1
  echo '{"type":"agent_settled"}'
done
`;

let server, base, log = '';
const wake = (id) => fetch(`${base}/api/squiggles/${id}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'wake', from: 'harness' }) });
const up = () => fetch(`${base}/api/humans`).then((r) => r.ok).catch(() => false);
const settings = (body) => { fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true }); fs.writeFileSync(path.join(HOME, '.claude', 'settings.json'), body); };

before(async () => {
  for (const d of [HOME, path.join(HOME, 'work'), BIN, OUT, path.join(HOME, '.claude', 'hooks'), path.join(HOME, 'secret'), path.join(HOME, 'secret2'), path.join(DATA, 'runs')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(DATA, KEY_FILES[0]), 'KEY'); fs.writeFileSync(path.join(HOME, 'secret', 'x'), 'SECRET'); fs.writeFileSync(path.join(HOME, 'secret2', 'x'), 'SECOND');
  settings(JSON.stringify({ permissions: { deny: ['Read(~/secret/**)'] } }));
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ cursor: ['test-cursor-model'], pi: ['test-pi-model'] }));
  for (const [id, extra] of [['boss', { lead: true }], ['cu', { model: 'test-cursor-model' }], ['pq', { model: 'test-pi-model' }]]) {
    const d = path.join(DATA, 'squiggles', id); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'squiggle' + '.json'), JSON.stringify({ name: id, role: 'Test', cwd: '~/work', every: 0, paused: true, permissionMode: 'auto', ...extra }));
    fs.writeFileSync(path.join(d, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(d, 'journal.md'), '');
  }
  fs.writeFileSync(path.join(BIN, 'cursor-agent'), stub, { mode: 0o755 }); fs.writeFileSync(path.join(BIN, 'pi'), piStub, { mode: 0o755 });
  fs.mkdirSync(path.join(HOME, '.cursor')); fs.writeFileSync(path.join(HOME, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { preToolUse: [{ command: path.join(SRC, 'cursor', 'guard.sh'), failClosed: true }] } }));
  const p = await port(); base = `http://127.0.0.1:${p}`;
  server = spawn(process.execPath, ['server.mjs'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME, SQUIGGLES_HOME: DATA, PORT: String(p), TMPDIR: TMP, CURSOR_BIN: path.join(BIN, 'cursor-agent'), PI_BIN: path.join(BIN, 'pi') } });
  server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  await until(up, () => `server up: ${log.slice(-400)}`);
});
after(async () => {
  if (server && server.exitCode === null) { server.kill(); await new Promise((r) => { server.on('exit', r); setTimeout(r, 3000); }); }
  await sleep(500);
  fs.rmSync(room, { recursive: true, force: true });
});

test("a Cursor squiggle can't read the key file or a Read-denied path, and still writes", async () => {
  await wake('cu');
  const probe = await until(() => { try { const t = fs.readFileSync(path.join(OUT, 'probe'), 'utf8'); return /git=/.test(t) && t; /* the last line */ } catch { return ''; } }, () => `probe: ${JSON.stringify(events('cu'))} ${log.slice(-600)}`);
  assert.doesNotMatch(probe, /KEY|SECRET/, probe);
  assert.match(probe, /key=1/); assert.match(probe, /sec=1/); assert.match(probe, /write=0/);
  // Nor loosen its jail or plant code that runs unjailed: Claude's settings and hooks, the room's code and another
  // squiggle's config are read-only, and so is anything outside its cwd, temp and own folders (a shell startup file,
  // git config); its own journal and cwd aren't.
  for (const k of ['settings', 'hook', 'code', 'other', 'rc', 'git']) assert.match(probe, new RegExp(`${k}=1`), probe);
  assert.match(probe, /journal=0/); assert.match(probe, /cwd=0/);
  assert.equal(fs.existsSync(path.join(HOME, '.profile')), false);
  assert.equal(fs.existsSync(path.join(SRC, '.jail-probe')), false);
  assert.match(probe, /Operation not permitted/);
  await until(() => events('cu').some((e) => e.k === 'end'), () => `turn ended: ${JSON.stringify(events('cu'))}`);
});

test('a running Pi takes a new Read deny on its next turn', async () => {
  const turn = async () => {
    fs.rmSync(path.join(OUT, 'pi-probe'), { force: true });
    const n = events('pq').filter((e) => e.k === 'end').length;
    await wake('pq');
    await until(() => events('pq').filter((e) => e.k === 'end').length > n, () => `pi turn: ${JSON.stringify(events('pq').slice(-4))} ${log.slice(-600)}`);
    return fs.readFileSync(path.join(OUT, 'pi-probe'), 'utf8');
  };
  assert.match(await turn(), /SECOND/);
  assert.match(await turn(), /SECOND/);
  assert.equal(fs.readFileSync(path.join(OUT, 'pi-pids'), 'utf8').trim().split('\n').length, 1, 'an unchanged deny list keeps pi running');
  settings(JSON.stringify({ permissions: { deny: ['Read(~/secret/**)', 'Read(~/secret2/**)'] } }));
  const probe = await turn();
  assert.doesNotMatch(probe, /SECOND/, probe); assert.match(probe, /Operation not permitted/);
  assert.equal(fs.readFileSync(path.join(OUT, 'pi-pids'), 'utf8').trim().split('\n').length, 2, 'pi restarted');
});

test('a deny list that cannot be read refuses the turn; the CLI never starts', async () => {
  fs.rmSync(path.join(OUT, 'probe'), { force: true });
  settings('{ not json');
  await wake('cu');
  await until(() => events('cu').some((e) => e.k === 'log' && /deny list/.test(e.text)), () => `refused: ${JSON.stringify(events('cu').slice(-4))} ${log.slice(-600)}`);
  fs.rmSync(path.join(OUT, 'pi-probe'), { force: true });
  await wake('pq');
  await until(() => events('pq').some((e) => e.k === 'log' && /deny list/.test(e.text)), () => `pi refused: ${JSON.stringify(events('pq').slice(-4))}`);
  await sleep(1000);
  assert.equal(fs.existsSync(path.join(OUT, 'probe')), false);
  assert.equal(fs.existsSync(path.join(OUT, 'pi-probe')), false);
  assert.ok(await up());
});
