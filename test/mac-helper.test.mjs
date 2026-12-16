// Lead 11-18: a rebuild's ad-hoc re-sign left Screen Recording stale. The helper now signs with a team identity (requirement =
// bundle id + team, not cdhash) and rebuilds only when source, plist or identity change, not when a checkout touches mtimes.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { macHelper, pickIdentity, signIdentity } from '../mac-helper.mjs';

const LIST = `  1) C44B1796C6F94941CDC84B31FA8441A999A5FC21 "Apple Distribution: Co (AAAA)"
  2) 9CB3CDBE61558AF31B883E492F1D55AF3CDF1AFA "Apple Development: a@b.c (BBBB)"
  3) B8306C018ED5430FE9AE1C0E22169B793D5B1BFC "Developer ID Application: Someone (CCCC)"
     3 valid identities found`;

test('signing prefers Developer ID, then Apple Development, then ad-hoc; the env wins', () => {
  assert.equal(pickIdentity(LIST, {}), 'B8306C018ED5430FE9AE1C0E22169B793D5B1BFC');
  assert.equal(pickIdentity(LIST.replace(/.*Developer ID.*\n/, ''), {}), '9CB3CDBE61558AF31B883E492F1D55AF3CDF1AFA');
  assert.equal(pickIdentity('     0 valid identities found', {}), '-');
  assert.equal(pickIdentity(LIST, { SQUIGGLES_SIGN_IDENTITY: 'X' }), 'X');
});

const mac = process.platform === 'darwin' && (() => { try { execFileSync('which', ['swiftc'], { stdio: 'ignore' }); return true; } catch { return false; } })();
function probe() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-')), src = path.join(dir, 'probe.swift'), app = path.join(dir, 'Probe.app'), exe = `${app}/Contents/MacOS/probe`;
  after(() => { try { execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-u', app]); } catch {} fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(src, 'print("{}")\n');
  fs.writeFileSync(path.join(dir, 'probe.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>CFBundleIdentifier</key><string>com.squiggles.probe-test</string>\n</dict></plist>\n');
  return { dir, src, app, exe };
}
test('rebuilds on a source change only, and keeps a team signature', { skip: !mac && 'needs macOS and swiftc', timeout: 300000 }, (t) => {
  const { dir, src, app, exe } = probe();
  const build = () => { macHelper('probe', 'Probe', 'the probe', dir); return fs.statSync(exe).mtimeMs; };
  let first;
  try { first = build(); } catch (e) { if (e.code === 'SIGN_REFUSED' && signIdentity() !== '-') return t.skip(e.message); throw e; } // a locked keychain, not our bug
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(src, later, later); // a checkout bumps the mtime, same bytes
  assert.equal(build(), first, 'touched source: no rebuild');
  fs.writeFileSync(src, 'print("{ }")\n');
  assert.notEqual(build(), first, 'changed source: rebuilt');
  const req = execFileSync('codesign', ['-d', '-r-', app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (signIdentity() === '-') assert.match(req, /cdhash/);
  else assert.match(req, /identifier "?com\.squiggles\.probe-test"? and anchor apple generic/, 'grant follows bundle id + team, not the build');
});

test('a refused signing key says how to fix it, keeps the last good app, and the next launch signs again', { skip: !mac && 'needs macOS and swiftc', timeout: 300000 }, () => {
  const { dir, src, app, exe } = probe(), fake = path.join(dir, 'fake'), PATH = process.env.PATH;
  const build = () => macHelper('probe', 'Probe', 'the probe', dir, { identity: '-' });
  const refused = (f) => {
    process.env.PATH = `${fake}:${PATH}`;
    try { assert.throws(f, (e) => e.code === 'SIGN_REFUSED' && /the probe/.test(e.message) && /errSecInternalComponent/.test(e.message) && /Unlock this Mac/.test(e.message) && /SQUIGGLES_SIGN_IDENTITY=-/.test(e.message)); }
    finally { process.env.PATH = PATH; }
  };
  fs.mkdirSync(fake);
  fs.writeFileSync(path.join(fake, 'codesign'), '#!/bin/sh\nfor a; do :; done\necho "$a: errSecInternalComponent" >&2\nexit 1\n', { mode: 0o755 });
  refused(build);
  assert.equal(fs.existsSync(app), false, 'no unsigned app left to pass for a built one');
  build();
  execFileSync('codesign', ['--verify', app], { stdio: 'ignore' });
  const good = fs.readFileSync(exe);
  fs.writeFileSync(src, 'print("{ }")\n');
  refused(build);
  assert.deepEqual(fs.readFileSync(exe), good, 'the last good app stays');
  execFileSync('codesign', ['--verify', app], { stdio: 'ignore' });
  build();
  assert.notDeepEqual(fs.readFileSync(exe), good, 'the next launch rebuilds');
  execFileSync('codesign', ['--verify', app], { stdio: 'ignore' });
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.build-')), [], 'no build folders left');
});
