// The server runs at the priority of the user's apps, its squiggles stay below, and a changed login item is loaded on restart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SRC = process.env.SRC || path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'login-item-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const mac = { skip: process.platform !== 'darwin' && 'macOS only' };

test('the installer asks launchd for an Interactive server', () => {
  assert.match(read('bin/install-app.sh'), /<key>ProcessType<\/key><string>Interactive<\/string>/);
});

test('a CLI starts through taskpolicy; a missing or bare one stays as it was', mac, async () => {
  const { lowBin } = await import(path.join(SRC, 'bins.mjs'));
  assert.deepEqual(lowBin('/bin/echo', ['a b', '-c']), ['/usr/sbin/taskpolicy', ['-c', 'utility', '/bin/echo', 'a b', '-c']]);
  assert.deepEqual(lowBin('/no/such/cli', ['x']), ['/no/such/cli', ['x']]);
  assert.deepEqual(lowBin('claude', ['x']), ['claude', ['x']]);
  assert.deepEqual(lowBin('/bin/echo', ['x'], '/no/taskpolicy'), ['/bin/echo', ['x']]);
  const [bin, args] = lowBin('/bin/sh', ['-c', 'echo "$$ $1"', 'sh', 'one two']);
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  assert.equal(r.stdout, `${r.pid} one two\n`); // same pid, so stopping a squiggle still stops its CLI
});

test('every squiggle CLI goes through startCli', () => {
  const src = read('server.mjs');
  assert.equal(src.split('= startCli(s, ').length - 1, 5);
  assert.doesNotMatch(src, /\bspawn\((resolveBin|codexBin|process\.env\.(PI|CURSOR|MUSE)_BIN)/);
});

test('a login item newer than the process counts as changed', async (t) => {
  const { plistChanged } = await import(path.join(SRC, 'login-item.mjs'));
  const f = path.join(tmp(t), 'x.plist'); fs.writeFileSync(f, '');
  assert.equal(plistChanged(Date.now() - 60000, f), true);
  assert.equal(plistChanged(Date.now() + 60000, f), false);
  assert.equal(plistChanged(0, `${f}.gone`), false);
});

test('reloading unloads, then loads until launchd takes it, and gives up in the end', async (t) => {
  const { reloadItem } = await import(path.join(SRC, 'login-item.mjs'));
  const d = tmp(t), log = path.join(d, 'log');
  // Stand-in launchctl: loading fails twice, as while the old item closes.
  fs.writeFileSync(path.join(d, 'launchctl'), `#!/bin/sh\necho "$1 $2 $3" >> "${log}"\n[ "$1" = bootstrap ] && [ "$(grep -c bootstrap "${log}")" -le "$FAILS" ] && exit 5\nexit 0\n`, { mode: 0o755 });
  const run = (FAILS, tries) => new Promise((done) => {
    fs.rmSync(log, { force: true });
    const p = reloadItem('test.item', '/x/test.plist', { tries, env: { PATH: `${d}:/usr/bin:/bin`, FAILS: String(FAILS) } });
    p.ref(); p.on('exit', (code) => done({ code, lines: fs.readFileSync(log, 'utf8').trim().split('\n') }));
  });
  const g = `gui/${process.getuid()}`, load = `bootstrap ${g} /x/test.plist`;
  assert.deepEqual(await run(2, 5), { code: 0, lines: [`bootout ${g}/test.item `, load, load, load] });
  assert.deepEqual(await run(9, 2), { code: 1, lines: [`bootout ${g}/test.item `, load, load] });
});
