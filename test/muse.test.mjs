// Muse squiggles: the fence on each tool call, and a whole turn against a stand-in CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { boot } from './room.mjs';
import { check } from '../muse/guard.mjs';
import { museHooks } from '../muse/hooks.mjs';

const H = os.homedir(), ev = (tool_name, tool_input) => ({ tool_name, tool_input, cwd: '/tmp' });
test('the fence reads Muse\'s tool names and fields', () => {
  for (const [n, i] of [['bash', { command: 'git push' }], ['bash', { cmd: 'cat ~/.ssh/config' }], ['bash', { command: 'ls', workdir: `${H}/Desktop` }], ['read_file', { path: `${H}/Downloads/a` }], ['write_file', { path: `${H}/Documents/a`, content: 'x' }],
    ['edit_file', { path: `${H}/.ssh/config`, old: 'a', new: 'b' }], ['apply_patch', { patch: `*** Begin Patch\n*** Update File: ${H}/Desktop/a\n` }], ['brand_new_tool', { anything: { deep: `${H}/Downloads/a` } }]]) assert.ok(check(ev(n, i)), `${n} ${JSON.stringify(i)}`);
  for (const [n, i] of [['bash', { command: 'ls' }], ['read_file', { path: '/tmp/a' }], ['write_file', { path: '/tmp/a', content: 'hello' }]]) assert.equal(check(ev(n, i)) || '', '', n);
});
test('the hooks file runs the guard, which refuses with exit 2 and on bad input', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-hooks-')), cmd = JSON.parse(fs.readFileSync(museHooks(path.join(d, 'h.json')), 'utf8')).hooks.PreToolUse[0].hooks[0].command;
  const run = (input) => spawnSync('/bin/sh', ['-c', cmd], { input, encoding: 'utf8', env: { ...process.env, AGENTS_ID: 'm' } }).status;
  assert.equal(run(JSON.stringify(ev('bash', { command: 'ls' }))), 0); assert.equal(run(JSON.stringify(ev('bash', { command: 'git push' }))), 2); assert.equal(run('nope'), 2);
  fs.rmSync(d, { recursive: true });
});
test('a turn: fenced, contributor mode off, same session next time, and its words and tools show', async () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'muse-live-'))), b = path.join(d, 'muse'), calls = path.join(d, 'calls');
  fs.writeFileSync(b, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >> ${calls}; echo == >> ${calls}
echo '{"payload_type":"tool.result","payload":{"call_id":"c1","text":"{\\"command\\":\\"ls\\",\\"output\\":\\"a.txt\\"}","correlation_facts":{"tool_name":"bash","outcome":"success"}}}'
echo '{"payload_type":"run.output.delta","payload":{"text":"DONE: hi"}}'
echo '{"payload_type":"run.terminal.completed","payload":{"terminal":"completed","text":"DONE: hi"}}'\n`, { mode: 0o755 });
  const data = path.join(d, 'data'), sq = path.join(data, 'squiggles', 'mu'); fs.mkdirSync(sq, { recursive: true }); fs.mkdirSync(path.join(data, 'runs'));
  fs.writeFileSync(path.join(data, 'runs', 'providers.json'), JSON.stringify({ muse: { models: [{ id: 'muse-x', name: 'x' }] } }));
  fs.writeFileSync(path.join(sq, 'squiggle.json'), JSON.stringify({ name: 'Mu', role: 'Test', cwd: d, every: 0, model: 'muse-x' }));
  const boss = path.join(data, 'squiggles', 'boss'); fs.mkdirSync(boss); fs.writeFileSync(path.join(boss, 'squiggle.json'), JSON.stringify({ name: 'Boss', role: 'Lead', lead: true, cwd: '~', every: 0, model: 'muse-x' }));
  const r = await boot(data, { discover: true }, { MUSE_BIN: b });
  const log = (w = 'mu') => { try { return fs.readFileSync(path.join(data, 'runs', `${w}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const tell = async (n, w = 'mu') => { await fetch(`http://127.0.0.1:${r.port}/api/squiggles/${w}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello' }) }); for (let i = 0; i < 100 && log(w).filter((e) => e.k === 'end').length < n; i++) await new Promise((x) => setTimeout(x, 50)); };
  try {
    assert.ok(r.up, r.out); await tell(1); await tell(2);
    const e = log(); assert.equal(e.filter((x) => x.k === 'end').length, 2, JSON.stringify(e));
    assert.ok(e.some((x) => x.k === 'tool' && x.text === 'ls')); assert.ok(e.some((x) => x.k === 'say' && x.text === 'DONE: hi'));
    const val = (a, k) => a[a.indexOf(k) + 1], all = () => fs.readFileSync(calls, 'utf8').split('\n==\n').map((t) => t.split('\n')), runs = all().filter((a) => val(a, '--workspace') === d); // the lead hears of each DONE and runs too
    assert.equal(val(runs[0], '--model'), 'muse-x'); assert.equal(val(runs[0], '--contributor-mode'), 'off'); assert.match(val(runs[0], '-c'), /managed_hooks_path=".*muse-hooks\.json"/);
    assert.equal(val(runs[0], '--session-id'), val(runs[1], '--session-id')); assert.equal(val(runs[0], '--reasoning-effort'), 'medium');
    await tell(1, 'boss'); // starts in ~, which the sandbox refuses: works from its own folder
    assert.ok(log('boss').some((x) => x.k === 'say'), JSON.stringify(log('boss')));
    assert.ok(all().some((a) => val(a, '--workspace') === boss));
  } finally { await r.halt(); fs.rmSync(d, { recursive: true, force: true }); }
});
