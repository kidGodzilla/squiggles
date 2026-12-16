// ScreenReader.app answers only launches carrying a one-use token the room server minted. The build test copies the helper
// into a temp dir under a test bundle id, points it at a stub server on a free port, and never touches the real app or port 4317.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { screenReader, readerArgs } from '../screen-reader.mjs';
import { readerRefusal } from '../gates.mjs';
import { macHelper } from '../mac-helper.mjs';

test('tokens are one-use and expire', () => {
  let t = 1000;
  const r = screenReader({ port: 1, helper: () => async () => '{}', now: () => t });
  const a = r.mint(), b = r.mint();
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.equal(r.spend(a), true);
  assert.equal(r.spend(a), false, 'spent once');
  assert.equal(r.spend('f'.repeat(64)), false, 'never minted');
  assert.equal(r.spend(''), false);
  t += 70001;
  assert.equal(r.spend(b), false, 'expired');
});

test('each launch but status gets a fresh token in its env, and the port goes into the bundle', async () => {
  let opts;
  const r = screenReader({ port: 5123, helper: (...a) => ((opts = a[4]), async () => '{}') });
  await r.run(['status']);
  assert.deepEqual(opts.info, { RoomPort: '5123' });
  assert.deepEqual(opts.env(['status']), []);
  const [e] = opts.env(['windows']), tok = e.split('=')[1];
  assert.match(e, /^SCREEN_READER_TOKEN=[a-f0-9]{64}$/);
  assert.notEqual(opts.env(['windows'])[0], e, 'fresh per launch');
  assert.equal(r.spend(tok), true);
});

test('the server runs only the reader verbs it knows', () => {
  assert.deepEqual(readerArgs(['windows', '--app', 'Safari']), ['windows', '--app', 'Safari']);
  assert.deepEqual(readerArgs(['capture', '12', '/tmp/a.png']), ['capture', '12', '/tmp/a.png']);
  for (const bad of [[], ['rm'], ['status', 'x'], ['windows', 'Safari'], ['capture', '12', 'a.png'], ['capture', '12', '/tmp/a.txt'], 'status'])
    assert.throws(() => readerArgs(bad), undefined, JSON.stringify(bad));
});

test('the reader route serves this Mac only, and Claude squiggles only', () => {
  assert.equal(readerRefusal({ local: true }), null, 'the owner at their terminal');
  assert.equal(readerRefusal({ local: true, caller: 'security', claude: true }), null);
  assert.equal(readerRefusal({ local: true, caller: 'kit', claude: false })?.status, 403, 'non-Claude squiggle');
  assert.equal(readerRefusal({ local: false })?.status, 403, 'tailnet page');
  assert.equal(readerRefusal({ local: true, remote: true })?.status, 403, 'remote caller');
  assert.equal(readerRefusal({})?.status, 403, 'fails closed');
});

const mac = process.platform === 'darwin' && (() => { try { execFileSync('which', ['swiftc'], { stdio: 'ignore' }); return true; } catch { return false; } })();
test('the built helper refuses a launch without the server\'s token and captures nothing', { skip: !mac && 'needs macOS and swiftc', timeout: 300000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-')), bin = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'bin');
  fs.copyFileSync(path.join(bin, 'screen-reader.swift'), path.join(dir, 'screen-reader.swift'));
  fs.writeFileSync(path.join(dir, 'screen-reader.plist'), fs.readFileSync(path.join(bin, 'screen-reader.plist'), 'utf8').replace('com.squiggles.screen-reader', 'com.squiggles.screen-reader-test'));
  const spent = [];
  let reader;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const t = JSON.parse(b || '{}').token, ok = req.url === '/api/screen/token' && reader.spend(t); spent.push(ok);
      res.writeHead(ok ? 200 : 403, { 'content-type': 'application/json' }); res.end(JSON.stringify(ok ? { ok } : { error: 'no' }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  after(() => { srv.close(); try { execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-u', path.join(dir, 'ScreenReader.app')]); } catch {} fs.rmSync(dir, { recursive: true, force: true }); });
  reader = screenReader({ port, dir });
  try { await reader.run(['status']); } catch (e) { if (e.code === 'SIGN_REFUSED') return t.skip(e.message); throw e; } // builds it; status needs no token
  const png = path.join(dir, 'shot.png'), refused = /Only the room server starts the screen reader/;
  const bare = macHelper('screen-reader', 'ScreenReader', 'the screen reader', dir, { info: { RoomPort: String(port) } });
  await assert.rejects(bare(['capture', '--display', png]), refused, 'no token');
  const forged = macHelper('screen-reader', 'ScreenReader', 'the screen reader', dir, { info: { RoomPort: String(port) }, env: () => [`SCREEN_READER_TOKEN=${'a'.repeat(64)}`] });
  await assert.rejects(forged(['capture', '--display', png]), refused, 'made-up token');
  await assert.rejects(forged(['windows']), refused);
  assert.equal(fs.existsSync(png), false, 'no image');
  const minted = reader.mint(), replay = macHelper('screen-reader', 'ScreenReader', 'the screen reader', dir, { info: { RoomPort: String(port) }, env: () => [`SCREEN_READER_TOKEN=${minted}`] });
  // The server's own token gets past the check (this test bundle has no Screen Recording grant, so it stops there), once only.
  await assert.rejects(replay(['windows']), (e) => !refused.test(e.message));
  await assert.rejects(replay(['windows']), refused, 'replayed token');
  assert.deepEqual(spent, [false, false, true, false]);
});
