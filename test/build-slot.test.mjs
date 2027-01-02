// At most two builds, and two test suites or browser runs, at once on the machine. Stubs only; the real tools never run here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const SHIMS = new URL('../bin/builds', import.meta.url).pathname, ENVFILE = new URL('../bin/squiggle-env.sh', import.meta.url).pathname;
const room = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slot-')), bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  // A stub build: says it started, holds until `go` appears.
  for (const n of ['xcodebuild', 'gradle']) fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho $$ >> ${dir}/started\nwhile [ ! -e ${dir}/go ]; do sleep 0.02; done\necho ran "$@"\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${SHIMS}:${SHIMS}:${bin}:${process.env.PATH}`, AGENTS_BUILD_DIR: path.join(dir, 'slots'), AGENTS_BUILD_POLL: '0.05' };
  const kids = [], run = (name, args = [], more = {}) => { const p = spawn(name, args, { env: { ...env, ...more } }); kids.push(p); p.out = ''; p.err = ''; p.stdout.on('data', (d) => p.out += d); p.stderr.on('data', (d) => p.err += d); p.done = new Promise((r) => p.on('close', r)); return p; };
  return { dir, env, run, started: () => { try { return fs.readFileSync(path.join(dir, 'started'), 'utf8').trim().split('\n').length; } catch { return 0; } }, go: () => fs.writeFileSync(path.join(dir, 'go'), ''), end: () => { for (const p of kids) p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); } }; // a failed test leaves no stub behind
};
const until = async (f) => { for (let i = 0; i < 600 && !f(); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(f(), 'timed out'); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('two builds run, the third waits and says so, across tools', async () => {
  const r = room();
  try {
    const a = r.run('xcodebuild', ['build']), b = r.run('gradle', ['assemble']);
    await until(() => r.started() === 2);
    const c = r.run('xcodebuild', ['test']);
    await until(() => /waiting for a build slot/.test(c.err));
    await pause(300);
    assert.equal(r.started(), 2);
    r.go();
    assert.deepEqual(await Promise.all([a.done, b.done, c.done]), [0, 0, 0]);
    assert.equal(r.started(), 3);
    assert.match(c.out, /ran test/);
  } finally { r.end(); }
});

test('a build that died frees its slot', async () => {
  const r = room();
  try {
    const a = r.run('xcodebuild', ['build']), b = r.run('xcodebuild', ['build']);
    await until(() => r.started() === 2);
    a.kill('SIGKILL'); await a.done;
    const c = r.run('xcodebuild', ['build']);
    await until(() => r.started() === 3);
    r.go(); await Promise.all([b.done, c.done]);
  } finally { r.end(); }
});

test('a full house never hangs: past the wait it runs anyway', async () => {
  const r = room();
  try {
    const a = r.run('gradle'), b = r.run('gradle');
    await until(() => r.started() === 2);
    const c = r.run('gradle', [], { AGENTS_BUILD_WAIT: '0' });
    await until(() => r.started() === 3);
    assert.match(c.err, /running without a slot/);
    r.go(); await Promise.all([a.done, b.done, c.done]);
  } finally { r.end(); }
});

test('a question to the tool takes no slot', async () => {
  const r = room();
  try {
    const a = r.run('xcodebuild', ['build']), b = r.run('xcodebuild', ['build']);
    await until(() => r.started() === 2);
    const q = r.run('xcodebuild', ['-showsdks']);
    await until(() => r.started() === 3);
    assert.equal(q.err, '');
    r.go(); await Promise.all([a.done, b.done, q.done]);
  } finally { r.end(); }
});

test('a tool that is not installed says so instead of looping', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slot-')), sh = '/bin:/usr/sbin';
  try {
    assert.throws(() => execFileSync(path.join(SHIMS, 'gradle'), [], { env: { PATH: `${SHIMS}:${sh}`, AGENTS_BUILD_DIR: dir }, stdio: 'pipe' }), (e) => e.status === 127 && /not found/.test(e.stderr));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a squiggle shell finds the cap first, even after a login shell reorders PATH', () => {
  const out = execFileSync('/bin/zsh', ['-c', `export PATH=/usr/bin:/bin; source ${ENVFILE}; command -v xcodebuild`], { env: { ...process.env, AGENTS_BUILDS: SHIMS }, encoding: 'utf8' });
  assert.equal(out.trim(), path.join(SHIMS, 'xcodebuild'));
});

// Full test suites and browser runs take turns, at most two at once. Stub node only.
const turns = () => {
  const r = room(), f = (n, text = '') => { const p = path.join(r.dir, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text, { mode: 0o755 }); return p; };
  f('bin/node', `#!/bin/sh\necho $$ >> ${r.dir}/started\nwhile [ ! -e ${r.dir}/go ]; do sleep 0.02; done\necho "ran nice $(ps -o ni= -p $$ | tr -d ' ') $*"\n`);
  const env = { AGENTS_RUN_DIR: path.join(r.dir, 'turns'), AGENTS_RUN_POLL: '0.05', AGENTS_TURN: '' };
  return { ...r, f, node: (args, more = {}) => r.run('node', args, { ...env, ...more }) };
};
const few = (n) => Array.from({ length: n }, (_, i) => `t${i}.test.mjs`);

test('a third suite or browser run waits for a place; a crashed one frees it', async () => {
  const r = turns();
  try {
    const shot = r.f('shot.mjs', "spawn(chrome, ['--headless=new'])");
    const a = r.node(['--test']), b = r.node([shot]);
    await until(() => r.started() === 2);
    const c = r.node(['--test', ...few(9)]);
    await until(() => /waiting for a turn/.test(c.err));
    await pause(300);
    assert.equal(r.started(), 2);
    a.kill('SIGKILL'); await a.done;
    await until(() => r.started() === 3);
    r.go(); assert.deepEqual(await Promise.all([b.done, c.done]), [0, 0]);
    assert.match(c.out, /ran nice 15 /, 'heavy runs go last in line for the processor');
  } finally { r.end(); }
});

test('what waits and what does not', async () => {
  const r = turns();
  try {
    const shot = r.f('shot.mjs', 'import { chromium } from "playwright"'), plain = r.f('plain.mjs', 'console.log(1)'), dir = path.dirname(r.f('tests/a.test.mjs'));
    const ui = r.f('ui.test.mjs', "'--headless'"), nm = (p) => r.f(`node_modules/${p}`, 'playwright'), vitest = nm('.bin/vitest'), tsx = nm('.bin/tsx'), pw = nm('.bin/playwright');
    const cli = r.f('agents.mjs', '--headless'), bin = r.f('codex', 'playwright');
    const held = [r.node(['--test']), r.node(['--test'])];
    await until(() => r.started() === 2);
    const heavy = [['--test', dir], ['--test', 'test/*.mjs'], ['--test', '--test-reporter', 'spec'], ['--test', ui], [vitest, 'run'], [tsx, '--test'], [pw, 'test'], ['-e', 'import("puppeteer")'], [shot, '--out', 'x']].map((x) => r.node(x));
    await until(() => heavy.every((p) => /waiting for a turn/.test(p.err)));
    assert.equal(r.started(), 2);
    const light = [['-e', '1'], [plain], [plain, '--test'], ['--test', ...few(8)], ['--test', '--test-name-pattern', 'x', 'a.test.mjs'], [vitest, 'run', 'a.test.ts'], [vitest, '--version'], [pw, 'install'], [cli, 'tasks'], [bin], ['--check', shot], [nm('npm/cli.js'), 'test'], []].map((x) => r.node(x));
    await until(() => r.started() === 2 + light.length);
    assert.deepEqual(light.map((p) => p.err).filter(Boolean), []);
    const inner = r.node(['--test'], { AGENTS_TURN: '1' });
    await until(() => r.started() === 3 + light.length);
    r.go(); await Promise.all([...held, ...heavy, ...light, inner].map((p) => p.done));
    assert.match(inner.out, /ran nice \d+ --test/);
  } finally { r.end(); }
});

test('a full house never hangs a suite, and a server left running loses its place', async () => {
  const r = turns();
  try {
    const held = [r.node(['--test']), r.node(['--test'])];
    await until(() => r.started() === 2);
    const late = r.node(['--test'], { AGENTS_RUN_WAIT: '0' });
    await until(() => r.started() === 3);
    assert.match(late.err, /running without a slot/);
    execFileSync('/usr/bin/touch', ['-h', '-t', '202601010000', path.join(r.dir, 'turns', '1')]);
    const next = r.node(['--test']);
    await until(() => r.started() === 4);
    r.go(); await Promise.all([...held, late, next].map((p) => p.done));
    assert.equal(next.err, '');
  } finally { r.end(); }
});

test('a squiggle shell finds the turn-taking node first, and it runs the real one', () => {
  const env = { ...process.env, AGENTS_BUILDS: SHIMS };
  const out = execFileSync('/bin/zsh', ['-c', `export PATH=/usr/bin:/bin:"${path.dirname(process.execPath)}"; source ${ENVFILE}; command -v node; node -p 'process.execPath'; node -p 'process.argv.length + process.argv[1]' 'a b'`], { env, encoding: 'utf8' }).trim().split('\n');
  assert.equal(out[0], path.join(SHIMS, 'node'));
  assert.ok(out[1].endsWith('/bin/node') && !out[1].startsWith(SHIMS), out[1]);
  assert.equal(out[2], '2a b');
});

test('a second checkout on PATH is skipped: the real tool runs, and takes one place', async () => {
  const r = turns();
  try {
    const copy = path.join(r.dir, 'other', 'bin', 'builds'); fs.mkdirSync(copy, { recursive: true });
    fs.copyFileSync(path.join(SHIMS, '..', 'build-slot.sh'), path.join(copy, '..', 'build-slot.sh'));
    for (const n of ['node', 'gradle']) fs.symlinkSync('../build-slot.sh', path.join(copy, n));
    const PATH = `${SHIMS}:${copy}:${r.env.PATH}`;
    const light = r.node(['-e', '1'], { PATH }), suite = r.node(['--test'], { PATH }), build = r.run('gradle', ['assemble'], { PATH });
    await until(() => r.started() === 3);
    assert.deepEqual([fs.readdirSync(path.join(r.dir, 'turns')), fs.readdirSync(path.join(r.dir, 'slots'))], [['1'], ['1']]);
    r.go(); assert.deepEqual(await Promise.all([light.done, suite.done, build.done]), [0, 0, 0]);
  } finally { r.end(); }
});

test("another account's slot folder isn't waited on: this account keeps its own", async () => {
  const r = room(), slots = path.join(r.dir, 'slots');
  try {
    fs.mkdirSync(slots, { mode: 0o555 });
    const a = r.run('gradle', ['assemble']);
    await until(() => r.started() === 1);
    assert.doesNotMatch(a.err, /waiting/); assert.ok(fs.existsSync(`${slots}-${process.getuid()}`));
    r.go(); assert.equal(await a.done, 0);
  } finally { r.end(); }
});
