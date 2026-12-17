// End to end: a real server in a temp room with a stub `claude`. A sign-off is recorded as the squiggle whose turn sent it,
// and nothing outside a squiggle's turn can sign as one.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { boot } from './room.mjs';

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ship-')));
const HOME = path.join(d, 'home'), BIN = path.join(d, 'stub'), REPO = path.join(d, 'app');
// `sign <id> as <who>` in a message sends that sign-off from this squiggle's own turn.
const stub = `#!${process.execPath}
const fs = require('fs'), id = process.env.AGENTS_ID;
const port = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(d, 'config.json'))}, 'utf8')).port;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let buf = '';
process.stdin.on('data', async (x) => {
  buf += x; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    const m = l.match(/sign (t\\d+) as (\\w+)/);
    if (m) await fetch('http://127.0.0.1:' + port + '/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'ship', id: m[1], by: m[2], note: 'looked' }) });
    out({ type: 'system', subtype: 'init', session_id: 'stub-' + id });
    out({ type: 'result', subtype: 'success', result: 'IDLE: nothing', session_id: 'stub-' + id, usage: {}, total_cost_usd: 0 });
  }
});
process.stdin.on('end', () => process.exit(0));
`;
let room, base, id;
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const signed = () => (JSON.parse(fs.readFileSync(path.join(d, 'tasks.json'), 'utf8')).tasks.find((t) => t.id === id)?.shipped || []).map((x) => x.by);
const until = async (fn, what) => { for (const end = Date.now() + 30000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (fn()) return; throw new Error(`timed out: ${what}; signed by ${signed()}\n${room.out.slice(-600)}`); };
const say = async (who, text) => assert.equal((await post(`/api/squiggles/${who}/send`, { text, from: 'harness' })).status, 200);

before(async () => {
  for (const x of [HOME, BIN, REPO]) fs.mkdirSync(x, { recursive: true });
  for (const [sid, name, lead] of [['lead', 'Lead', true], ['ux', 'Cora'], ['apps', 'Hugo']]) {
    const s = path.join(d, 'squiggles', sid); fs.mkdirSync(s, { recursive: true });
    fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name, role: 'Test', cwd: '~', every: 0, paused: false, permissionMode: 'auto', ...(lead && { lead }) }));
    fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  }
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const g = (...a) => execFileSync('git', ['-C', REPO, ...a], { stdio: 'pipe', env });
  const commit = (t) => { fs.writeFileSync(path.join(REPO, 'a.txt'), t); g('add', '.'); g('commit', '-q', '-m', t); };
  g('init', '-q', '-b', 'main'); commit('base'); g('checkout', '-q', '-b', 'work'); commit('new look'); g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(d, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'App', merge: 'gated', repos: [REPO] }] }));
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  room = await boot(d, {}, { HOME, PATH: `${BIN}:${process.env.PATH}` });
  assert.ok(room.up, room.out); base = `http://127.0.0.1:${room.port}`;
  const t = await (await post('/api/tasks', { op: 'add', title: 'New look', goal: 'g', owner: 'apps' })).json(); id = t.id; assert.ok(id, JSON.stringify(t));
  const r = await post('/api/tasks', { op: 'move', id, status: 'review', branch: `${REPO}:work`, note: 'ran it', ask: 'The new look for the app, please read it and merge it if it seems right to you.' });
  assert.equal(r.status, 200, await r.text());
});
after(() => room?.stop());

test('a terminal can\'t sign as a squiggle or the lead; its own sign-off says terminal', async () => {
  for (const by of ['ux', 'lead']) { const r = await post('/api/tasks', { op: 'ship', id, by }); assert.equal(r.status, 403); assert.match((await r.json()).error, /own turn/); }
  assert.deepEqual(signed(), []);
  assert.equal((await post('/api/tasks', { op: 'ship', id })).status, 200);
  assert.deepEqual(signed(), ['terminal']);
});

test('a squiggle naming another is recorded as itself', async () => {
  await say('apps', `sign ${id} as ux`); await until(() => signed().includes('apps'), 'Hugo signed');
  assert.ok(!signed().includes('ux'));
  await say('ux', `sign ${id} as ux`); await until(() => signed().includes('ux'), 'Cora signed');
  assert.deepEqual(signed(), ['terminal', 'apps', 'ux']);
});

test('a person can\'t have or sign with a squiggle\'s id, and a squiggle can\'t take a person\'s', async () => {
  const PAGE = { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', origin: base };
  const page = (p, b) => fetch(base + p, { method: 'POST', headers: PAGE, body: JSON.stringify(b) });
  const set = await page('/api/passcode', { op: 'set', code: 'demo-code-not-real' }); PAGE.cookie = (set.headers.get('set-cookie') || '').split(';')[0];
  assert.equal((await (await page('/api/humans', { op: 'add', id: 'ux', name: 'Uma' })).json()).id, 'ux-2');
  assert.equal((await (await page('/api/humans', { op: 'add', name: 'Pat' })).json()).id, 'pat');

  const no = await page('/api/squiggles', { name: 'Pat', role: 'Test', charter: 'Test fixture.' });
  assert.match((await no.json()).error || '', /pat is a person's id/); assert.ok(!fs.existsSync(path.join(d, 'squiggles', 'pat')));

  // One typed into humans.json by hand still can't sign as the squiggle.
  const F = path.join(d, 'humans.json'), { humans } = JSON.parse(fs.readFileSync(F, 'utf8'));
  fs.writeFileSync(F, JSON.stringify({ humans: [...humans, { id: 'lead', name: 'Lee', avatar: '' }] }));
  assert.equal((await page('/api/tasks', { op: 'ship', id, human: 'lead' })).status, 403); assert.ok(!signed().includes('lead'));
  assert.equal((await page('/api/tasks', { op: 'ship', id, human: 'pat' })).status, 200); assert.ok(signed().includes('pat'));
});
