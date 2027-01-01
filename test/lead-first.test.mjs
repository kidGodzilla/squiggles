// A squiggle's ask to run, and a step it files for the owner, wait for the lead's pass before the owner sees them.
// First the stores alone, then a real server in a temp room whose stub `claude` runs our CLI, so the caller is a real squiggle process. SRC=<dir> runs other code.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), SRC = process.env.SRC || REPO;
const { createAsks } = await import(path.join(SRC, 'asks.mjs')), { createBoard } = await import(path.join(SRC, 'board.mjs')), needs = await import(path.join(SRC, 'needs.mjs'));
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))), dirs = [];
const whoIs = (w) => ({ owner: 'owner', remy: 'ops', ops: 'ops', builder: 'builder', lead: 'lead' }[w.toLowerCase()] || null);

test('an ask filed for the lead is off the owner\'s list, and can\'t run, until it is passed', () => {
  const dir = tmp('lf-'); dirs.push(dir); let t = 1000;
  const s = createAsks({ file: path.join(dir, 'a.json'), log: path.join(dir, 'a.log'), now: () => t });
  const a = s.file({ by: 'dev', cwd: dir, cmd: 'echo hi', why: 'test', lead: true, tried: 'ran it myself', asked: 'Remy: not mine' });
  assert.deepEqual(s.list({}), []); assert.deepEqual(s.list({ lead: true }).map((x) => x.id), [a.id]);
  assert.throws(() => s.claim(a.id, a.sha, 'owner'), /still with the lead/);
  t += 5000; const p = s.pass(a.id, 'boss'); assert.equal(p.expires, t + 864e5);
  assert.deepEqual(s.list({}).map((x) => x.id), [a.id]); assert.deepEqual(s.list({ lead: true }), []);
  assert.throws(() => s.pass(a.id, 'boss'), /already with the owner/); assert.throws(() => s.back(a.id, 'boss', 'Remy: run it'), /already with the owner/);
  const b = s.file({ by: 'dev', cwd: dir, cmd: 'echo two', why: 'test', lead: true });
  assert.equal(s.back(b.id, 'boss', 'Remy: run it').status, 'returned'); assert.throws(() => s.pass(b.id, 'boss'), /is returned/); assert.throws(() => s.claim(b.id, b.sha, 'owner'));
  const own = s.file({ by: 'boss', cwd: dir, cmd: 'echo three', why: 'test' }); assert.ok(s.list({}).some((x) => x.id === own.id));
});

test('filing says what was tried and which teammate was asked', () => {
  const gap = (tried, asked) => needs.triedGap({ tried, asked, by: 'builder', whoIs }, 'ask run');
  assert.match(gap('', 'Remy: not my box'), /what you tried/); assert.match(gap('ran it twice', ''), /name the teammate/);
  assert.match(gap('ran it twice', 'Owner: said yes'), /name the teammate/); assert.match(gap('ran it twice', 'Nobody: said yes'), /name the teammate/);
  assert.match(gap('ran it twice', 'Builder: said yes'), /not yourself/); assert.match(gap('ran it twice', 'Remy: no'), /what Remy answered/);
  assert.equal(gap('ran it twice', 'Remy: not my box'), '');
});

const rig = (leadFirst = () => true) => {
  const dir = tmp('lf-'); dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'G' }] }));
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ id: 't1', title: 'x', goal: 'g', owner: 'builder', status: 'waiting', needs: [{ t: 'Sign in once', done: false, who: 'owner' }] }, { id: 't2', title: 'y', goal: 'g', owner: 'builder', status: 'waiting' }] }));
  const b = createBoard(dir, () => {}, { whoIs, leadFirst }), sq = { by: 'builder', free: false }, lead = { by: 'lead', free: true };
  const theirs = () => needs.needsList({ tasks: b.view() }).filter((n) => n.kind === 'step').map((n) => n.text), leads = () => needs.leadList({ tasks: b.view() }).map((n) => n.text);
  return { b, theirs, leads, step: (gate, o) => b.taskOp({ op: 'after', id: 't2', gate, ...o }), sq, lead, why: { tried: 'read the docs twice', askedOf: 'Remy: only they can' } };
};

test('a step for the owner waits for the lead: new, retagged, reworded, or from before the rule', () => {
  const { theirs, leads, step, sq, lead, why } = rig();
  assert.deepEqual(theirs(), []); assert.deepEqual(leads(), ['Sign in once']);
  assert.throws(() => step(sq, { act: 'add', text: 'Owner: Press the button' }), /what you tried/);
  step(sq, { act: 'add', text: 'Owner: Press the button', ...why }); assert.deepEqual(theirs(), []); assert.ok(leads().includes('Press the button'));
  assert.throws(() => step(sq, { act: 'pass', n: 1 }), /only the lead or the owner/); assert.throws(() => step(sq, { act: 'back', n: 1, text: 'Remy: do it' }), /only the lead or the owner/);
  assert.throws(() => step(lead, { act: 'pass', n: 1, step: 'Other words' }), /changed/);
  step(lead, { act: 'pass', n: 1, step: 'Press the button' }); assert.deepEqual(theirs(), ['Press the button']);
  step(sq, { act: 'edit', n: 1, text: 'Press the red button' }); assert.deepEqual(theirs(), [], 'a reworded step goes back through the lead');
  step(lead, { act: 'pass', n: 1 }); step(sq, { act: 'more', n: 1, text: 'Open the page and press it.' }); assert.deepEqual(theirs(), [], 'so do new details');
  step(sq, { act: 'add', text: 'Remy: Copy the file' }); assert.throws(() => step(sq, { act: 'tag', n: 2, text: 'owner', who: 'owner' }), /what you tried/);
  step(lead, { act: 'add', text: 'Owner: Open the page' }); assert.deepEqual(theirs(), ['Open the page'], 'the lead\'s own step needs no pass');
});

test('sent back, the step is the named squiggle\'s; the owner is never the answer', () => {
  const { b, theirs, leads, step, sq, lead, why } = rig();
  step(sq, { act: 'add', text: 'Owner: Press the button', ...why });
  assert.throws(() => step(lead, { act: 'back', n: 1, text: 'Owner: press it' }), /say who/); assert.throws(() => step(lead, { act: 'back', n: 1, text: 'press it' }), /say who/);
  step(lead, { act: 'back', n: 1, text: 'Remy: Press it on the server' });
  const x = b.view().find((t) => t.id === 't2').after[0]; assert.equal(x.who, 'ops'); assert.equal(x.t, 'Press it on the server'); assert.equal(x.lead, undefined);
  assert.deepEqual(theirs(), []); assert.deepEqual(leads(), ['Sign in once']);
});

test('a room with no lead works as before', () => { const { theirs, step, sq } = rig(() => false); step(sq, { act: 'add', text: 'Owner: Press the button' }); assert.deepEqual(theirs().sort(), ['Press the button', 'Sign in once']); });

// The real server.
const room = tmp('lead-first-'), APP = path.join(room, 'app'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub'), CLI = path.join(APP, 'bin/agents.mjs');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 60e3) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; } throw new Error(`${what}: not in ${ms / 1000}s`); };
const stub = `#!${process.execPath}
const fs = require('fs'), { spawnSync } = require('child_process'), id = process.env.AGENTS_ID, home = process.env.HOME; let buf = '';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
process.stdin.on('data', (d) => { buf += d; const l = buf.split('\\n'); buf = l.pop(); for (const x of l) {
  fs.appendFileSync(home + '/inbox-' + id, x + '\\n'); out({ type: 'system', subtype: 'init', session_id: 's-' + id });
  const m = x.match(/CLI<(\\d+)>([A-Za-z0-9+=/]+)</);
  if (m) { const r = spawnSync(process.execPath, [process.env.LF_CLI, ...JSON.parse(Buffer.from(m[2], 'base64'))], { encoding: 'utf8', cwd: home, env: { ...process.env, PORT: process.env.LF_PORT } }); fs.writeFileSync(home + '/out-' + m[1] + '.tmp', JSON.stringify({ status: r.status, text: r.stdout + r.stderr })); fs.renameSync(home + '/out-' + m[1] + '.tmp', home + '/out-' + m[1]); }
  out({ type: 'result', subtype: 'success', result: 'IDLE: nothing', session_id: 's-' + id, usage: {}, total_cost_usd: 0 });
} });
process.stdin.on('end', () => process.exit(0));
`;
let server, base, cookie = '', n = 0;
const call = async (url, b, anon) => { const r = await fetch(base + url, { ...(b && { method: 'POST', body: JSON.stringify(b) }), headers: { 'content-type': 'application/json', ...(!anon && { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', ...(cookie && { cookie }) }) } }); const c = r.headers.get('set-cookie'); if (c && !anon) cookie = c.split(';')[0]; return { status: r.status, body: await r.json().catch(() => null) }; };
const inbox = (id) => { try { return fs.readFileSync(path.join(room, `inbox-${id}`), 'utf8'); } catch { return ''; } };
// Our CLI, run by that squiggle's own process.
async function as(id, ...argv) {
  const k = ++n, r = await call(`/api/squiggles/${id}/send`, { text: `CLI<${k}>${Buffer.from(JSON.stringify(argv)).toString('base64')}<` }); assert.equal(r.status, 200, JSON.stringify(r.body));
  return JSON.parse(await until(`${id}: ${argv.join(' ')}`, () => fs.readFileSync(path.join(room, `out-${k}`), 'utf8')));
}
const review = async () => JSON.stringify([(await call('/api/needs?merges=0')).body, (await call('/api/asks')).body]);

before(async () => {
  for (const d of [APP, DATA, BIN]) fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(SRC, { withFileTypes: true })) if (f.isDirectory() ? ['assets', 'bin', 'claude', 'codex', 'cursor', 'muse', 'pi', 'prompts', 'ui', 'voice'].includes(f.name) : f.name.endsWith('.mjs') || f.name === 'package.json') fs.cpSync(path.join(SRC, f.name), path.join(APP, f.name), { recursive: true });
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 }); fs.writeFileSync(path.join(BIN, 'tailscale'), "#!/bin/sh\necho '{}'\n", { mode: 0o755 }); fs.writeFileSync(path.join(APP, 'bin/render-icons.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  for (const [id, name, lead] of [['boss', 'Boss', true], ['dev', 'Dev'], ['ops', 'Remy']]) { const d = path.join(DATA, 'squiggles', id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'squiggle.json'), JSON.stringify({ name, role: id, cwd: '~', every: 0, lead: !!lead, permissionMode: 'auto' })); fs.writeFileSync(path.join(d, 'charter.md'), 'Test.\n'); fs.writeFileSync(path.join(d, 'journal.md'), ''); }
  const day = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(DATA, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'G' }], hold: [], todo: [], done: [] }));
  fs.writeFileSync(path.join(DATA, 'tasks.json'), JSON.stringify({ last: 1, tasks: [{ id: 't1', title: 'Sign the app', goal: 'g', owner: 'dev', by: 'dev', status: 'waiting', created: day, confirmed: day }] }));
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); }); assert.notEqual(port, 4317); base = `http://127.0.0.1:${port}`;
  const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(AGENTS_|CLAUDE)/.test(k)) delete env[k];
  Object.assign(env, { HOME: room, SQUIGGLES_HOME: DATA, PORT: String(port), LF_PORT: String(port), LF_CLI: CLI, CLAUDE_BIN: path.join(BIN, 'claude'), TAILSCALE_BIN: path.join(BIN, 'tailscale'), PATH: `${BIN}:${process.env.PATH}` });
  server = spawn(process.execPath, ['server.mjs'], { cwd: APP, stdio: 'ignore', env });
  await until('server', () => fetch(`${base}/api/health`).then(() => true));
  assert.equal((await call('/api/passcode', { op: 'set', code: 'demo-code-not-real' })).status, 200);
}, { timeout: 120e3 });
after(async () => { if (server && server.exitCode === null) { server.kill('SIGTERM'); await Promise.race([new Promise((r) => server.once('exit', r)), pause(4000)]); if (server.exitCode === null) server.kill('SIGKILL'); } for (const d of [...dirs, room]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const LONG = 'prints one word in the terminal so this test can see who is shown the ask', WHY = ['--tried', 'ran it and it was refused', '--asked', 'Remy: not on my server'];
test('live: a squiggle\'s ask reaches the lead, not the owner, until the lead passes it', { timeout: 120e3 }, async () => {
  const bare = await as('dev', 'ask', 'run', 'echo lf-one', LONG); assert.notEqual(bare.status, 0); assert.match(bare.text, /what you tried/);
  const r = await as('dev', 'ask', 'run', 'echo lf-one', LONG, ...WHY), id = r.text.match(/a\d+/)?.[0]; assert.match(r.text, /with the lead/);
  assert.ok(!(await review()).includes('lf-one'), 'the owner sees nothing');
  await until('the lead hears', () => inbox('boss').includes('lf-one') && inbox('boss').includes(`ask pass ${id}`));
  const mine = await as('dev', 'ask', 'pass', id); assert.notEqual(mine.status, 0); assert.match(mine.text, /only the lead or the user/);
  const a = (await call('/api/asks?lead=1')).body.find((x) => x.id === id);
  assert.equal((await call('/api/asks', { op: 'run', id, sha: a.sha })).status, 409, 'not even by hand'); assert.equal((await call('/api/asks', { op: 'pass', id }, true)).status, 401);
  assert.match((await as('boss', 'needs', 'lead')).text, /lf-one/);
  assert.equal((await as('boss', 'ask', 'pass', id)).status, 0); assert.ok((await review()).includes('lf-one'));
  const two = (await as('dev', 'ask', 'run', 'echo lf-two', LONG, ...WHY)).text.match(/a\d+/)[0];
  assert.match((await as('boss', 'ask', 'back', two, 'run it yourself')).text, /say who/);
  assert.equal((await as('boss', 'ask', 'back', two, 'Remy: run it on the server')).status, 0);
  await until('the filer hears', () => inbox('dev').includes(`Your ask ${two} came back`)); assert.ok(!(await review()).includes('lf-two'));
});
test('live: so does a step for the owner, and a squiggle can\'t say it was passed', { timeout: 120e3 }, async () => {
  const add = (...x) => as('dev', 'task', 'after', 't1', 'add', 'Owner: Press the lf button', ...x);
  assert.match((await add()).text, /what you tried/);
  // The body's own word on the caller counts for nothing.
  const sly = await call('/api/tasks', { op: 'after', id: 't1', act: 'add', text: 'Owner: Press the sly button', gate: { by: 'boss', free: true } }, true); assert.equal(sly.status, 401); assert.equal(sly.body.unlock, true); assert.ok(!(await review()).includes('sly button'));
  assert.equal((await add(...WHY)).status, 0); assert.ok(!(await review()).includes('lf button'));
  const queue = (await as('boss', 'needs', 'lead')).text; assert.match(queue, /Press the lf button/); assert.match(queue, /task after t1 pass 1/); // the notice itself rides the lead's report batch
  assert.notEqual((await as('dev', 'task', 'after', 't1', 'pass', '1')).status, 0); assert.ok(!(await review()).includes('lf button'));
  assert.match((await as('boss', 'task', 'after', 't1', 'pass', '1')).text, /the owner sees it now: Press the lf button/); assert.ok((await review()).includes('lf button'));
  assert.equal((await as('dev', 'task', 'after', 't1', 'edit', '1', 'Press the lf switch')).status, 0); assert.ok(!(await review()).includes('lf switch'));
  assert.match((await as('boss', 'task', 'after', 't1', 'back', '1', 'Remy: Press the switch')).text, /sent back to ops/);
  await until('the new doer hears', () => inbox('ops').includes('Press the switch'));
});
