// End to end: a real server in a temp room with a stub `claude` that prints a made-up database address. The password reaches
// neither the saved log, the stream, the activity nor the status note, and a line saved before the mask is hidden when read.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot } from './room.mjs';

const PW = 'Made-up9pw', OLD = 'Older-up7pw', URL_ = (p) => `postgres://app:${p}@db.example.com/shop`;
const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'secrets-')));
const HOME = path.join(d, 'home'), BIN = path.join(d, 'stub'), LOG = path.join(d, 'runs', 'cy.jsonl');
const stub = `#!${process.execPath}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n'), url = ${JSON.stringify(URL_(PW))}, usage = { input_tokens: 5 };
process.stdin.once('data', () => {
  out({ type: 'system', subtype: 'init', session_id: 'stub' });
  out({ type: 'assistant', message: { id: 'm1', usage, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'psql ' + url, description: 'Open the database' } }] } });
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'connected to ' + url }] } });
  out({ type: 'assistant', message: { id: 'm2', usage, content: [{ type: 'text', text: 'DONE: connected to ' + url }] } });
  out({ type: 'result', subtype: 'success', result: 'DONE: connected to ' + url, session_id: 'stub', usage: {}, total_cost_usd: 0 });
});
process.stdin.on('end', () => process.exit(0));
`;
let room, base, stream = '';
const stop = new AbortController();
const read = () => fs.readFileSync(LOG, 'utf8');
const until = async (fn, what) => { for (const end = Date.now() + 20000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return; throw new Error(`timed out: ${what}\n${room.out}`); };

before(async () => {
  for (const x of [HOME, BIN, path.join(d, 'runs')]) fs.mkdirSync(x, { recursive: true });
  for (const [id, extra] of [['boss', { lead: true }], ['cy', {}]]) {
    const s = path.join(d, 'squiggles', id); fs.mkdirSync(s, { recursive: true });
    fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name: id, role: 'Test', cwd: '~', every: 0, paused: true, permissionMode: 'auto', ...extra }));
    fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  }
  fs.writeFileSync(LOG, JSON.stringify({ ts: 1, k: 'out', tid: 't0', text: `was ${URL_(OLD)}` }) + '\n');
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  room = await boot(d, {}, { HOME, PATH: `${BIN}:${process.env.PATH}` });
  assert.ok(room.up, room.out); base = `http://127.0.0.1:${room.port}`;
  const res = await fetch(`${base}/api/stream`, { signal: stop.signal });
  (async () => { const t = new TextDecoder(); try { for await (const b of res.body) stream += t.decode(b, { stream: true }); } catch {} })();
  await fetch(`${base}/api/squiggles/cy/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'go', from: 'harness' }) });
  await until(() => /"k":"state","status":"done"/.test(read()) && /"status":"done"/.test(stream), 'the turn to end');
});
after(async () => { stop.abort(); await room?.stop(); });

test('the saved log and the stream hold the address without its password', () => {
  for (const [what, text] of [['log', read()], ['stream', stream]]) {
    assert.ok(!text.includes(PW), `${what} holds the password`);
    assert.ok(text.includes('postgres://app:[hidden]@db.example.com/shop'), `${what} lost the address`);
  }
});

test('the activity hides it too, in a line saved before the mask as well', async () => {
  const text = await (await fetch(`${base}/api/squiggles/cy/events`)).text();
  assert.ok(read().includes(OLD)); // the old line itself is untouched
  assert.ok(!text.includes(PW)); assert.ok(!text.includes(OLD));
  assert.ok(text.includes('was postgres://app:[hidden]@'));
});

test('the status note is hidden', async () => {
  const text = await (await fetch(`${base}/api/squiggles`)).text();
  assert.ok(text.includes('connected to postgres://app:[hidden]@')); assert.ok(!text.includes(PW));
});
