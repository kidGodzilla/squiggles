import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWaits, probe, dur } from '../waits.mjs';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'waits-')), 'waits.json');
// A fake execFile: answers with the next canned result and records what ran.
const fake = (...outs) => { const ran = []; const exec = (cmd, args, o, cb) => { ran.push([cmd, ...args]); const r = outs.shift() || { out: '' }; cb(r.code ? Object.assign(new Error(r.err || 'x'), { code: r.code }) : null, r.out || '', r.err || ''); }; return { exec, ran }; };

test('dur reads s, m, h and bare minutes', () => {
  assert.equal(dur('90s'), 90000); assert.equal(dur('5m'), 300000); assert.equal(dur('4h'), 4 * 36e5); assert.equal(dur('3'), 180000); assert.equal(dur('', 7), 7);
  assert.throws(() => dur('soon'));
});

test('add refuses bad input and non-squiggles', () => {
  const w = createWaits({ file: tmp() });
  assert.throws(() => w.add({ what: 'x', file: '/tmp/a' }), /only a squiggle/);
  assert.throws(() => w.add({ by: 'ana', what: 'x' }), /one of/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', file: '/tmp/a', pid: 3 }), /one of/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', file: "/tmp/a'; rm -rf ~" }), /plain path/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', pid: '1; reboot' }), /number/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', pid: 1, host: '-oProxyCommand=x' }), /host/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', file: '~/a', host: 'ubuntu@1.2.3.4' }), /absolute/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', pid: 1, every: '5s' }), /every/);
  for (let i = 0; i < 5; i++) w.add({ by: 'ana', what: `x${i}`, pid: 1 });
  assert.throws(() => w.add({ by: 'ana', what: 'x6', pid: 1 }), /5 open/);
});

test('pid on a host: ssh with a fixed probe; gone ends it, an ssh failure does not', async () => {
  const f = fake({ code: 255, err: 'Connection timed out' }, { out: 'alive\n' }, { out: 'gone\n' });
  assert.deepEqual(await probe({ pid: 42, host: 'ubuntu@100.1.2.3' }, f), { fail: 'Connection timed out' });
  assert.deepEqual(await probe({ pid: 42, host: 'ubuntu@100.1.2.3' }, f), { done: false });
  assert.deepEqual(await probe({ pid: 42, host: 'ubuntu@100.1.2.3' }, f), { done: true, result: 'pid 42 on ubuntu@100.1.2.3 exited' });
  assert.deepEqual(f.ran[0], ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=25', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3', 'ubuntu@100.1.2.3', 'kill -0 42 2>/dev/null && echo alive || echo gone']);
});

test('a /tmp file is read back masked; other files only reported', async () => {
  const f = fake({ out: 'present\n0\nTOKEN=abc123secret\n' }, { out: 'present\n' }, { out: 'absent\n' });
  const r = await probe({ file: '/tmp/scan.exit' }, f);
  assert.equal(r.done, true); assert.match(r.result, /^\/tmp\/scan\.exit appeared:\n0\nTOKEN=\[masked\]/);
  assert.equal((await probe({ file: '/var/log/x' }, f)).result, '/var/log/x appeared');
  assert.deepEqual(await probe({ file: '/tmp/none' }, f), { done: false });
  assert.match(f.ran[0][2], /head -c 2048 '\/tmp\/scan\.exit'/); assert.doesNotMatch(f.ran[1][2], /head/);
});

test('tick: ends done, failing and timed-out waits; skips paused squiggles; survives a reload', async () => {
  let t = 1e6; const file = tmp(), now = () => t;
  const w = createWaits({ file, now });
  const a = w.add({ by: 'ana', what: 'scan', pid: 1, task: 't1' }), b = w.add({ by: 'bo', what: 'build', file: '/tmp/b' }), c = w.add({ by: 'mo', what: 'slow', pid: 2, max: '1m' });
  t += 31000;
  assert.deepEqual(await w.tick({ exec: fake({ out: 'alive' }, { out: 'absent' }).exec, skip: (id) => id === 'mo' }), []);
  t += 2 * 6e4;
  const again = createWaits({ file, now }); // the server restarted
  const ended = await again.tick({ exec: fake({ out: 'gone' }, { code: 255, err: 'no route' }, { out: 'alive' }).exec });
  assert.deepEqual(ended.map((x) => [x.id, x.status]), [[a.id, 'done'], [c.id, 'timedout']]);
  assert.equal(again.get(b.id).fails, 1); assert.equal(again.get(b.id).lastFail, 'no route');
  assert.deepEqual(again.list().map((x) => x.id), [b.id]);
});

test('drop: the owner or a boss, once', () => {
  const w = createWaits({ file: tmp() }), a = w.add({ by: 'ana', what: 'x', pid: 1 });
  assert.throws(() => w.drop(a.id, { by: 'bo' }), /only ana/);
  assert.equal(w.drop(a.id, { by: 'lead', boss: true }).droppedBy, 'lead');
  assert.throws(() => w.drop(a.id, { by: 'ana' }), /dropped/);
});

test('read-back refuses /tmp links to files elsewhere', async () => {
  const d = fs.mkdtempSync('/tmp/waitlink-'), out = fs.mkdtempSync(path.join(os.homedir(), '.waitlink-'));
  try {
    fs.writeFileSync(path.join(out, 'secret'), 'SECRET-OUTSIDE'); fs.writeFileSync(path.join(d, 'ok.exit'), '0');
    fs.symlinkSync(path.join(out, 'secret'), path.join(d, 'sym')); fs.symlinkSync(out, path.join(d, 'dir'));
    let hard = true; try { fs.linkSync(path.join(out, 'secret'), path.join(d, 'hard')); } catch { hard = false; }
    const ok = await probe({ file: path.join(d, 'ok.exit') }); assert.match(ok.result, /appeared:\n0$/);
    for (const f of ['sym', 'dir/secret', ...(hard ? ['hard'] : [])]) {
      const r = await probe({ file: path.join(d, f) });
      assert.equal(r.done, true, f); assert.doesNotMatch(r.result, /SECRET/, f); assert.match(r.result, /appeared$/, f);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }); }
});

// A wait on a board task's status, no file or pid.
test('a task-state wait needs a task and a known status', () => {
  const w = createWaits({ file: tmp() });
  assert.throws(() => w.add({ by: 'ana', what: 'x', state: 'done' }), /--task/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', task: 't1', state: 'shipped' }), /status/);
  assert.throws(() => w.add({ by: 'ana', what: 'x', task: 't1', state: 'done', file: '/tmp/a' }), /one of/);
  const x = w.add({ by: 'ana', what: 'x', task: 't1', state: 'review', max: '3d' });
  assert.equal(x.state, 'review'); assert.ok(x.until - x.created >= 3 * 24 * 36e5);
});
test('a task-state wait ends when the task reaches the status, or is dropped', async () => {
  let t = 0; const w = createWaits({ file: tmp(), now: () => t });
  const st = { t1: 'doing', t2: 'todo' }, taskStatus = (id) => st[id];
  w.add({ by: 'ana', what: 'merge', task: 't1', state: 'done' }); w.add({ by: 'ana', what: 'gone', task: 't2', state: 'review' });
  t = 60000; assert.deepEqual(await w.tick({ taskStatus }), []);
  st.t1 = 'done'; delete st.t2; t = 120000;
  const ended = await w.tick({ taskStatus });
  assert.deepEqual(ended.map((e) => [e.task, e.status]), [['t1', 'done'], ['t2', 'done']]);
  assert.match(ended[0].result, /t1 is done/); assert.match(ended[1].result, /t2 is no longer on the board/);
});

test('remote checks allow a slow first connect and drop a stalled session', async () => {
  let seen; const exec = (cmd, args, o, cb) => { seen = { cmd, args, timeout: o.timeout }; cb(null, 'alive', ''); };
  assert.deepEqual(await probe({ pid: 42, host: 'ubuntu@100.1.2.3' }, { exec }), { done: false });
  assert.equal(seen.cmd, 'ssh');
  assert.ok(seen.args.includes('ConnectTimeout=25') && seen.args.includes('ServerAliveInterval=5') && seen.args.includes('BatchMode=yes'));
  assert.ok(seen.timeout > 25000 + 15000, 'the check outlasts connect + stall limits');
});

test('a file outside /tmp runs a valid script in a real shell', async () => {
  assert.deepEqual(await probe({ file: '/etc/hosts' }), { done: true, result: '/etc/hosts appeared' });
  assert.deepEqual(await probe({ file: '/etc/no-such-wait-file' }), { done: false });
  const t = fs.mkdtempSync('/tmp/wfile-'), f = `${t}/x.exit`; fs.writeFileSync(f, '0');
  assert.equal((await probe({ file: f })).result, `${f} appeared:\n0`);
  fs.rmSync(t, { recursive: true });
});

test('bgStarted and bgEnded read a background Bash run from the stream', async () => {
  const { bgStarted, bgEnded } = await import('../waits.mjs');
  const reply = (text) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: text }] } });
  // A started-in-background reply is plain tool output (`echo` can print it): only task_started counts.
  assert.equal(bgStarted(reply('Command running in background with ID: b64sgxmk6. Output is being written to: /tmp/x')), '');
  assert.equal(bgStarted({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: 'Command running in background with ID: b1' }] }] } }), '');
  // Moved at its timeout: no task_started, so the reply counts when it came at least that long after the call.
  const moved = reply('Command did not complete within its 120s timeout and was moved to the background (ID: b3qgc3bzt). Output is being written to: /tmp/x');
  const call = (ago, timeout = 120000) => () => ({ at: Date.now() - ago, timeout });
  assert.equal(bgStarted(moved, call(120500)), 'b3qgc3bzt');
  assert.equal(bgStarted(moved, call(40)), '');
  assert.equal(bgStarted(moved), '');
  assert.equal(bgStarted(reply('it said Command did not complete within its 120s timeout and was moved to the background (ID: b2)'), call(1e9)), '');
  // The reply's own number is not trusted: an echoed "1ms timeout" still needs the call's real timeout to pass.
  const fake = reply('Command did not complete within its 1ms timeout and was moved to the background (ID: bx)');
  assert.equal(bgStarted(fake, call(50)), '');
  assert.equal(bgStarted(fake, call(50, 600000)), '');
  assert.equal(bgStarted(moved, call(5000, 5000)), 'b3qgc3bzt');
  assert.equal(bgStarted({ type: 'system', subtype: 'task_started', task_type: 'local_bash', task_id: 'b3' }), 'b3');
  assert.equal(bgStarted({ type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'a1' }), '');
  assert.equal(bgEnded({ type: 'system', subtype: 'task_notification', task_id: 'b3' }), 'b3');
  assert.equal(bgEnded({ type: 'system', subtype: 'task_updated', task_id: 'b3', patch: { status: 'running' } }), '');
  assert.equal(bgEnded({ type: 'system', subtype: 'task_updated', task_id: 'b3', patch: { status: 'killed' } }), 'b3');
});

test('ownRuns counts background Bash and live subagents as a wait', async () => {
  const { ownRuns } = await import('../waits.mjs');
  assert.equal(ownRuns({}), 0);
  assert.equal(ownRuns({ bg: { b1: 1 } }), 1);
  assert.equal(ownRuns({ subs: { a1: { desc: 'x' }, a2: { desc: 'y' } } }), 2);
  assert.equal(ownRuns({ bg: {}, subs: {} }), 0);
});

test('waitingOn: pending asks, open picks and waits ended this turn count as WAITING', async () => {
  const { waitingOn } = await import('../waits.mjs');
  const since = 1000;
  assert.equal(waitingOn({ by: 'ann', since }), '');
  assert.equal(waitingOn({ by: 'ann', since, asks: [{ id: 'a222', by: 'ann', status: 'pending' }] }), 'ask a222');
  assert.equal(waitingOn({ by: 'ann', since, asks: [{ id: 'a222', by: 'ann', status: 'done' }, { id: 'a9', by: 'bo', status: 'pending' }] }), '');
  assert.equal(waitingOn({ by: 'ann', since, picks: [{ id: 'p5', by: 'ann', status: 'open' }] }), 'pick p5');
  assert.equal(waitingOn({ by: 'ann', since, picks: [{ id: 'p5', by: 'ann', status: 'picked' }] }), '');
  assert.equal(waitingOn({ by: 'bo', since, waits: [{ id: 'w1079', by: 'bo', status: 'done', ended: 1500 }] }), 'wait w1079');
  assert.equal(waitingOn({ by: 'bo', since, waits: [{ id: 'w1078', by: 'bo', status: 'done', ended: 500 }] }), '');
  assert.equal(waitingOn({ by: 'bo', since, waits: [{ id: 'w1080', by: 'bo', status: 'waiting' }] }), 'wait w1080');
  // The server's lastWake is an ISO date; waits end in ms.
  const iso = new Date(1000).toISOString();
  assert.equal(waitingOn({ by: 'bo', since: iso, waits: [{ id: 'w1', by: 'bo', status: 'done', ended: 1500 }] }), 'wait w1');
  assert.equal(waitingOn({ by: 'bo', since: iso, waits: [{ id: 'w1', by: 'bo', status: 'done', ended: 500 }] }), '');
  assert.equal(waitingOn({ by: 'bo', since: iso, waits: [{ id: 'w1', by: 'bo', status: 'dropped', ended: 1500 }] }), '');
});

test('Codex can wait for a task status or remote job but cannot register a local detached job', () => {
  const w = createWaits({ file: tmp(), waitHosts: 'ops@worker, runner@other' });
  const ask = { by: 'fixture', provider: 'codex', what: 'check the build' };
  for (const job of [{ pid: 42 }, { file: '/tmp/result' }, { file: '/tmp/result', host: '' }]) {
    assert.throws(() => w.add({ ...ask, ...job }), (error) =>
      error.code === 403 && /foreground of the turn.*give the lead the command and the file it writes/.test(error.message));
  }
  assert.equal(w.list().length, 0);
  assert.equal(w.add({ ...ask, task: 't1', state: 'done' }).state, 'done');
  assert.equal(w.add({ ...ask, provider: 'muse', pid: 42 }).pid, 42);
  assert.equal(w.add({ ...ask, file: '/tmp/result', host: 'ops@worker' }).host, 'ops@worker');
  assert.equal(w.add({ ...ask, pid: 42, host: 'runner@other' }).pid, 42);
  assert.throws(() => w.add({ ...ask, file: 'relative', host: 'ops@worker' }), /absolute path/);
  const denied = (error) => error.code === 403 && /Ask the lead/.test(error.message);
  for (const host of ['ops@unlisted', 'guest@worker', 'worker']) {
    assert.throws(() => w.add({ ...ask, pid: 42, host }), denied);
  }
  const closed = createWaits({ file: tmp(), waitHosts: '' });
  assert.throws(() => closed.add({ ...ask, pid: 42, host: 'ops@worker', waitHosts: 'ops@worker' }), denied);
  assert.throws(() => closed.add({ ...ask, provider: 'muse', pid: 42, host: 'guest@worker' }), denied);
});

test('the allowlist covers all runtimes and is checked again before a persisted probe', async () => {
  const file = tmp();
  let time = 0;
  const store = (waitHosts) => createWaits({ file, waitHosts, now: () => time });
  const allow = store('ops@worker');
  const ask = { by: 'fixture', what: 'remote check', pid: 42 };
  for (const provider of ['claude', 'muse', 'pi', 'cursor', undefined]) {
    assert.throws(() => allow.add({ ...ask, provider, host: 'guest@worker' }), /Ask the lead/);
  }
  const entry = allow.add({ ...ask, provider: 'claude', host: 'ops@worker' });
  time += 30000;
  const revoked = store('');
  await revoked.tick({ exec: () => assert.fail('must not contact an unlisted host') });
  assert.match(revoked.get(entry.id).lastFail, /Ask the lead/);
});
test('Codex hosted file waits persist as existence-only and never publish returned content', async () => {
  const file = tmp(), waitHosts = 'ops@worker';
  const w = createWaits({ file, waitHosts });
  const entry = w.add({ by: 'fixture', provider: 'codex', what: 'check result', file: '/tmp/result', host: waitHosts });
  const persisted = createWaits({ file, waitHosts }).get(entry.id);
  assert.equal(persisted.existenceOnly, true);
  const f = fake({ out: 'present\nprivate contents\n' });
  assert.deepEqual(await probe(persisted, f), { done: true, result: '/tmp/result on ops@worker appeared' });
  assert.equal(f.ran[0].at(-1), "if [ -e '/tmp/result' ]; then echo present; else echo absent; fi");
});
