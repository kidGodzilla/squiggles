import test from 'node:test'; import assert from 'node:assert/strict';
import { slowSync, timedSync, takeHeld, countSpawns, otherClock } from '../slow.mjs';
import { execFile, execFileSync, spawn } from 'node:child_process';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('slow sync calls are labelled cmd, repo, subcommand', () => {
  const f = timedSync(() => { const t = Date.now(); while (Date.now() - t < 210); });
  slowSync.length = 0;
  f('git', ['status', '--porcelain']); f('git', ['-C', '/x/myrepo', 'rev-parse', '--verify']); f('rg', ['-n', 'foo']);
  const quick = timedSync(() => {}); quick('git', ['log']);
  assert.deepEqual(slowSync.map((s) => s.replace(/ \d+ms$/, '')), ['git status', 'git myrepo rev-parse', 'rg foo']);
});

test('short sync calls and child starts are counted too, then reset', async () => {
  takeHeld(); countSpawns(); countSpawns();
  const f = timedSync(() => { const t = Date.now(); while (Date.now() - t < 30); }); f('git', ['log']); f('git', ['log']);
  await new Promise((r) => execFile('true', r));
  const h = takeHeld();
  assert.equal(h.syncN, 2); assert.ok(h.syncMs >= 58 && h.syncMs < 1000, `${h.syncMs}`); assert.equal(h.spawnN, 1);
  assert.deepEqual(takeHeld(), { syncMs: 0, syncN: 0, spawnMs: 0, spawnN: 0 });
});

test('the second clock stays on time while a sync child blocks the loop', async () => {
  const late = otherClock(20); await sleep(400); late();
  const t = Date.now(); execFileSync('sleep', ['1']); const ms = Date.now() - t, other = late();
  assert.ok(ms >= 1000); assert.ok(other < ms / 2, `the other thread was ${other} ms late`);
});

test('a pause of the whole process is reported once, not again in the next reading', async () => {
  const code = `const { otherClock } = await import(${JSON.stringify(new URL('../slow.mjs', import.meta.url).href)}); const late = otherClock(); let tick = Date.now(), hit = null;
    setInterval(() => { const now = Date.now(), l = late(); if (hit !== null) { console.log(JSON.stringify([hit, l])); hit = null; } else if (now - tick > 700) hit = l; tick = now; }, 50); console.log('up');`;
  const p = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }); let out = ''; p.stdout.on('data', (b) => { out += b; });
  const until = async (n) => { for (const end = Date.now() + 15000; out.trim().split('\n').length < n; await sleep(20)) if (Date.now() > end) throw new Error(`timed out: ${out}`); };
  try {
    while (!out) await sleep(20); await sleep(400);
    for (let i = 0; i < 3; i++) { p.kill('SIGSTOP'); await sleep(1000); p.kill('SIGCONT'); await until(i + 2); await sleep(200); }
  } finally { p.kill('SIGKILL'); }
  for (const [first, next] of out.trim().split('\n').slice(1).map((l) => JSON.parse(l))) { assert.ok(first >= 500, out); assert.ok(next < 500, out); }
});
