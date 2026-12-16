// Homebrew can replace Node under a running server. Every guard then exits 127, and every tool call would be refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..'), HOSTS = ['claude', 'codex', 'cursor'];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'node-upgrade-'));
test.after(() => fs.rmSync(tmp, { recursive: true }));
const stub = (name, body) => { const f = path.join(tmp, name); fs.writeFileSync(f, body, { mode: 0o755 }); return f; };
const GONE = path.join(tmp, 'Cellar/node/1.0.0/bin/node');
const LIB = stub('nolib', '#!/bin/sh\nkill -ABRT $$\n'); // what dyld does when a library is missing
const FENCED = 'git push origin main';
const call = (command) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: '/tmp' });
// PATH has no node, so only AGENTS_NODE and the fixed paths can answer.
const hook = (dir, host, command, node) => spawnSync(path.join(dir, host, 'guard.sh'), { input: call(command), encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: tmp, AGENTS_ID: 'c', AGENTS_NODE: node } });
const FIXED = ['/opt/homebrew/bin/node', '/usr/local/bin/node'], skip = !FIXED.some((f) => fs.existsSync(f)) && 'no Homebrew Node';

for (const [what, node] of [['deleted', GONE], ['missing a library', LIB]]) {
  test(`the server's Node is ${what}: normal calls pass, blocked calls refuse with the guard's own reason`, { skip }, () => {
    for (const h of HOSTS) {
      const ok = hook(root, h, 'ls', node), no = hook(root, h, FENCED, node), want = hook(root, h, FENCED, process.execPath);
      assert.equal(ok.status, 0, `${h}: ${ok.stderr}`);
      assert.equal(want.status, 2, h); assert.doesNotMatch(want.stderr, /guard failed/);
      assert.deepEqual([no.status, no.stdout, no.stderr], [2, want.stdout, want.stderr], h);
    }
  });
}

// The same scripts with the fixed paths pointed elsewhere, and a guard that allows everything.
const copy = (name, fixed) => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  for (const f of ['guard-run.sh', 'guard-wall.pl', 'node-path.sh']) fs.writeFileSync(path.join(dir, 'bin', f), FIXED.reduce((s, p) => s.replaceAll(p, fixed), fs.readFileSync(path.join(root, 'bin', f), 'utf8')));
  for (const h of HOSTS) { fs.mkdirSync(path.join(dir, h)); fs.copyFileSync(path.join(root, h, 'guard.sh'), path.join(dir, h, 'guard.sh')); fs.writeFileSync(path.join(dir, h, 'guard.mjs'), 'process.exit(0)\n'); }
  return dir;
};
test('another working Node answers, wherever the fixed paths point', () => {
  const d = copy('works', process.execPath);
  for (const h of HOSTS) for (const node of [GONE, LIB]) { const r = hook(d, h, 'ls', node); assert.equal(r.status, 0, `${h}: ${r.stderr}`); }
});
test('no working Node anywhere still refuses', () => {
  const dirs = [copy('none', path.join(tmp, 'absent')), copy('broken', LIB), copy('liar', stub('liar-node', '#!/bin/sh\nexit 0\n'))];
  for (const d of dirs) for (const h of HOSTS) for (const node of [GONE, LIB]) {
    const r = hook(d, h, 'ls', node);
    assert.equal(r.status, 2, `${path.basename(d)} ${h} ${node}`); assert.ok(r.stderr.trim());
  }
});
test('a guard that crashes on a working Node is not run again', () => {
  const d = copy('crash', process.execPath), log = path.join(tmp, 'runs');
  fs.writeFileSync(path.join(d, 'claude/guard.mjs'), `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, 'x'); process.kill(process.pid, 'SIGABRT'); setTimeout(() => {}, 5000);\n`);
  assert.equal(hook(d, 'claude', 'ls', process.execPath).status, 2);
  assert.equal(fs.readFileSync(log, 'utf8'), 'x');
});
test('a Node that hangs when tried is given up within the hook timeout', () => {
  const d = copy('hang', stub('hang-node', '#!/bin/sh\nexec sleep 60\n')), t0 = Date.now();
  assert.equal(hook(d, 'claude', 'ls', GONE).status, 2);
  assert.ok(Date.now() - t0 < 15000);
});
test("the commit guard runs on Homebrew's Node too", { skip }, () => {
  const repo = path.join(tmp, 'repo'); spawnSync('git', ['init', '-q', repo]);
  const run = (node) => { const r = spawnSync(path.join(root, 'bin/hooks/pre-commit'), { cwd: repo, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: tmp, AGENTS_ID: 'c', AGENTS_NODE: node } }); return [r.status, r.stderr]; };
  assert.deepEqual(run(GONE), run(process.execPath));
});
