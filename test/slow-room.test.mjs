// bin/slow-room.mjs never outlives its run: --help only prints, and a closed pipe or a stop takes its Chrome, server and
// temp folder with it. SRC=<dir> runs another version's script.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, spawnSync } from 'node:child_process';
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), SCRIPT = path.join(process.env.SRC || REPO, 'bin/slow-room.mjs');
const skip = !fs.existsSync('/Applications/Google Chrome.app') && 'needs Google Chrome', pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = () => spawnSync('ps', ['-axww', '-o', 'pid=,pgid=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).stdout.split('\n');
// Whatever a failed run left is stopped before its folder goes: a Chrome still writing there would undo the removal.
const folder = (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slow-test-')));
  t.after(async () => {
    for (const l of ps()) if (l.includes(`${d}/slow-room-`)) try { process.kill(parseInt(l, 10), 'SIGKILL'); } catch {}
    await pause(300); fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  return d;
};
const rooms = (d) => fs.readdirSync(d).filter((f) => f.startsWith('slow-room-'));

// A run in a process group of its own, so everything it started can be counted, and only that is ever killed.
function run(t, cmd, args, tmp) {
  const p = spawn(cmd, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: tmp } });
  p.out = ''; p.stdout.on('data', (b) => (p.out += b)); p.stderr.on('data', (b) => (p.out += b)); p.gone = new Promise((r) => p.once('exit', (code) => r(code)));
  p.left = () => ps().filter((l) => +l.trim().split(/\s+/)[1] === p.pid || l.includes(`${tmp}/slow-room-`));
  t.after(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} });
  return p;
}
const nothingLeft = async (p, tmp) => {
  for (let i = 0; i < 60 && (p.left().length || rooms(tmp).length); i++) await pause(250);
  assert.deepEqual(p.left().map((l) => l.slice(0, 160)), [], 'processes left'); assert.deepEqual(rooms(tmp), [], 'temp folder left');
};

test('--help prints the usage at once, a wrong flag is refused, and neither starts anything', (t) => {
  const tmp = folder(t), go = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8', timeout: 5000, env: { ...process.env, TMPDIR: tmp } });
  for (const f of ['--help', '-h']) { const r = go(f, '--quick'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /--kbps <n>/); }
  for (const [a, why] of [[['--fast'], /unknown: --fast/], [['--kbps'], /--kbps needs a value/], [['--at', '--quick'], /--at needs a value/]]) { const r = go(...a); assert.equal(r.status, 2); assert.match(r.stderr, why); }
  assert.deepEqual(rooms(tmp), []);
});

test('piped to head -1, it leaves no Chrome, server or temp folder', { skip, timeout: 240e3 }, async (t) => {
  const tmp = folder(t), p = run(t, '/bin/sh', ['-c', '"$0" "$1" --quick --kbps 1000 | head -1', process.execPath, SCRIPT], tmp);
  await p.gone; assert.match(p.out, /first load/); await nothingLeft(p, tmp);
});

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) test(`stopped by ${sig} in the middle, it leaves nothing either`, { skip, timeout: 120e3 }, async (t) => {
  const tmp = folder(t), p = run(t, process.execPath, [SCRIPT, '--quick'], tmp);
  for (let i = 0; i < 240 && !p.left().some((l) => l.includes('--headless')); i++) await pause(250);
  assert.ok(p.left().length > 2, `Chrome never started: ${p.out}`);
  p.kill(sig); assert.equal(await p.gone, { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }[sig], p.out); await nothingLeft(p, tmp);
});
