// End to end: a real server in a temp room with a stub `claude` that behaves as the real one does (Claude Code 2.1.337 and
// 2.1.351): it reads a message only between steps, names a running command 3 s in (0.5 s here, or when the test says so), and moves it to the
// background on a `background_tasks` request, then wakes itself with the result.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot } from './room.mjs';

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'busy-')));
const HOME = path.join(d, 'home'), BIN = path.join(d, 'stub');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inbox = (id) => { try { return fs.readFileSync(path.join(HOME, `inbox-${id}.jsonl`), 'utf8'); } catch { return ''; } };
const events = (id) => { try { return fs.readFileSync(path.join(d, 'runs', `${id}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
async function until(fn, what, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out: ${what}\n${room?.out.slice(-600)}`);
}

// "long <ms>" runs a command that long; "silent" ends it with no turn after; "cued" names it only once cue-<id> exists, so a
// slow computer can't name it before the test has looked; anything else is answered at once.
const stub = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const home = process.env.HOME, id = process.env.AGENTS_ID, sid = 'stub-' + id;
const out = (o) => process.stdout.write(JSON.stringify({ session_id: sid, ...o }) + '\\n');
const init = () => out({ type: 'system', subtype: 'init' });
const say = (text) => { out({ type: 'assistant', message: { id: 'm' + ++n, content: [{ type: 'text', text }], usage: {} } }); cost += 1; out({ type: 'result', subtype: 'success', result: text, usage: { input_tokens: 10, output_tokens: 1 }, total_cost_usd: cost }); };
let buf = '', n = 0, cost = 0, run = null, waiting = [];
const read = () => { const w = waiting; waiting = []; if (w.length) say(w.some((x) => x.includes('are you there')) ? 'Yes, here.\\n\\nWAITING: the long command' : 'DONE: ok'); else if (!run) say('DONE: command finished'); };
const start = (ms, how) => {
  const silent = how === 'silent';
  const t = run = { id: 'b' + ++n, call: 'toolu_' + n, named: false, moved: false };
  out({ type: 'assistant', message: { id: 'm' + n, content: [{ type: 'tool_use', id: t.call, name: 'Bash', input: { command: 'sleep ' + ms } }], usage: {} } });
  const name = () => { if (run === t) { t.named = true; out({ type: 'system', subtype: 'task_started', task_id: t.id, tool_use_id: t.call, description: 'sleep ' + ms, is_backgrounded: false, task_type: 'local_bash' }); } };
  if (how === 'cued') { const w = setInterval(() => { if (fs.existsSync(path.join(home, 'cue-' + id))) { clearInterval(w); name(); } }, 20); } else setTimeout(name, 500);
  setTimeout(() => {
    run = null;
    out({ type: 'system', subtype: 'task_notification', task_id: t.id, status: 'completed' });
    if (t.moved) { if (!silent) { init(); say('DONE: long command gave 42'); } return; }
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: t.call, content: 'finished' }] } });
    read();
  }, ms);
};
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    fs.appendFileSync(path.join(home, 'inbox-' + id + '.jsonl'), l + '\\n');
    const o = JSON.parse(l);
    if (o.type === 'control_request') {
      const t = run, go = t && t.named && !t.moved;
      if (go) { t.moved = true; out({ type: 'system', subtype: 'task_updated', task_id: t.id, patch: { is_backgrounded: true } }); }
      out({ type: 'control_response', response: { subtype: 'success', request_id: o.request_id } });
      if (go) { out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: t.call, content: 'Command was manually backgrounded by user with ID: ' + t.id }] } }); setTimeout(read, 100); }
      continue;
    }
    const m = l.match(/long (\\d+)(?: (silent|cued))?/);
    if (run && !run.moved) { waiting.push(l); continue; }
    init();
    if (m) start(+m[1], m[2]); else { waiting.push(l); read(); }
  }
});
process.stdin.on('end', () => process.exit(0));
`;

let room, base;
const PAGE = { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin' }; // the signed-in page is a person; without it a message is the terminal's
const api = (p, b, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });
const wake = (id, text) => api(`/api/squiggles/${id}/send`, { text, from: 'harness' });

before(async () => {
  for (const x of [HOME, BIN]) fs.mkdirSync(x, { recursive: true });
  for (const [id, extra] of [['boss', { lead: true }], ['ann', {}], ['bea', {}], ['cal', {}], ['dee', {}]]) {
    const s = path.join(d, 'squiggles', id); fs.mkdirSync(s, { recursive: true });
    fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name: id, role: 'Test', cwd: '~', every: 0, paused: true, permissionMode: 'auto', ...extra }));
    fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  }
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  room = await boot(d, {}, { HOME, SQUIGGLES_HELD_MS: '800', PATH: `${BIN}:${process.env.PATH}` });
  assert.ok(room.up, room.out); base = PAGE.origin = `http://127.0.0.1:${room.port}`;
  const set = await api('/api/passcode', { op: 'set', code: 'demo-code-not-real' }, PAGE);
  PAGE.cookie = (set.headers.get('set-cookie') || '').split(';')[0];
});
after(() => room?.stop());

const person = (id, text) => api(`/api/squiggles/${id}/send`, { text }, PAGE);
const said = (id, re) => events(id).find((e) => e.k === 'say' && re.test(e.text));
const ends = (id) => events(id).filter((e) => e.k === 'end');
const state = (id) => events(id).filter((e) => e.k === 'state').at(-1);
const started = (id) => until(() => events(id).find((e) => e.k === 'tool'), 'started');
const moves = (id) => inbox(id).split('\n').filter((l) => l.includes('background_tasks')).length;

test('a message during a long command is answered while it runs, and its result still arrives', async () => {
  await wake('ann', 'long 7000'); const { ts } = await started('ann'); await sleep(1000);
  assert.equal((await person('ann', 'are you there')).status, 200);
  const a = await until(() => said('ann', /Yes, here/), 'answered');
  assert.ok(a.ts - ts < 7000, `answered ${a.ts - ts} ms into the command, not when it ended`);
  assert.equal(ends('ann').length, 0, 'the turn goes on while the command runs');
  await sleep(300); assert.equal(state('ann').status, 'working');
  // A second message, with the command already in the background, is answered too.
  await person('ann', 'are you there still'); await until(() => events('ann').filter((e) => e.k === 'say' && /Yes, here/.test(e.text)).length === 2, 'answered again');
  assert.equal(moves('ann'), 1, 'nothing left to move the second time');
  assert.equal(ends('ann').length, 0);
  await until(() => said('ann', /gave 42/), 'the result came back');
  await until(() => ends('ann').length === 1, 'one end');
  assert.equal(ends('ann')[0].status, 'done'); assert.equal(ends('ann')[0].note, 'long command gave 42');
  const rows = fs.readFileSync(path.join(d, 'runs', 'cost.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"ann"')).map((l) => JSON.parse(l));
  assert.equal(rows.length, 1, 'one ledger row for the whole turn');
  assert.deepEqual([rows[0].in, rows[0].out, rows[0].cost], [30, 3, 3], 'holding all three parts');
});

test('a message sent before the CLI has named the command moves it once it has', async () => {
  await wake('bea', 'long 60000 cued'); await started('bea'); await person('bea', 'are you there');
  await until(() => inbox('bea').includes('are you there'), 'the message reached the CLI'); await sleep(200);
  assert.equal(moves('bea'), 0, 'not asked too early: the CLI would ignore it');
  fs.writeFileSync(path.join(HOME, 'cue-bea'), '');
  await until(() => said('bea', /Yes, here/), 'answered while the command runs'); assert.equal(moves('bea'), 1);
});

test('a harness message leaves the command alone', async () => {
  await wake('cal', 'long 2500'); await started('cal'); await sleep(800); await wake('cal', 'a wait is over');
  await until(() => ends('cal').length === 1, 'ended'); assert.equal(moves('cal'), 0);
});

test('a moved command that ends with no turn after it does not leave the squiggle busy', async () => {
  await wake('dee', 'long 3000 silent'); await started('dee'); await person('dee', 'are you there');
  await until(() => said('dee', /Yes, here/), 'answered');
  // The team list must load throughout, the wait's timer included.
  await until(async () => { assert.equal((await fetch(base + '/api/squiggles', { headers: PAGE })).status, 200); return ends('dee').length === 1; }, 'ended');
  assert.equal(state('dee').status, 'idle');
});
