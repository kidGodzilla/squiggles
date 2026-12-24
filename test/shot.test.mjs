// shot: the PNG goes only under the files folder; an HTML file only from the allowed folders; the page can load its own
// folder over http but no file:// URL and nothing above its folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { outPath, source, widthOf, shot, ShotRefused, privateIp, privateHost } from '../shot.mjs';
import { browserCaller, shotChromes } from '../caller.mjs';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shot-test-')));
const files = path.join(dir, 'files'), research = path.join(dir, 'research'), away = path.join(dir, 'away');
for (const d of [files, research, away, path.join(files, 'mail', 'img')]) fs.mkdirSync(d, { recursive: true });
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// A solid PNG of w x h, so a loaded image changes the page height.
function png(w, h) {
  const chunk = (t, d) => { const b = Buffer.alloc(8 + d.length + 4); b.writeUInt32BE(d.length); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(t), d])) >>> 0, 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 200)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

test('the PNG goes under the files folder only, as a .png, through no link', () => {
  assert.equal(outPath('mail/a.png', files), path.join(files, 'mail/a.png'));
  assert.equal(outPath(path.join(files, 'new/b.png'), files), path.join(files, 'new/b.png'));
  // relative to the files folder's parent: 'files/t/c.png' is files/t/c.png, not files/files/t/c.png
  assert.equal(outPath('files/t/c.png', files), path.join(files, 't/c.png'));
  assert.equal(outPath('./files/d.png', files), path.join(files, 'd.png'));
  for (const bad of ['../x.png', path.join(away, 'x.png'), 'a.txt', '', 'mail/../../x.png']) assert.throws(() => outPath(bad, files), ShotRefused, bad);
  fs.symlinkSync(away, path.join(files, 'out-link'));
  assert.throws(() => outPath('out-link/x.png', files), ShotRefused, 'a folder link out of files');
  fs.symlinkSync(path.join(away, 'k.png'), path.join(files, 'k.png'));
  assert.throws(() => outPath('k.png', files), ShotRefused, 'a link at the PNG');
});

test('an HTML file only from the allowed folders; URLs only http(s)', () => {
  fs.writeFileSync(path.join(research, 'r.html'), '<p>x'); fs.writeFileSync(path.join(away, 'a.html'), '<p>x'); fs.writeFileSync(path.join(files, 'n.txt'), 'x');
  assert.equal(source(path.join(research, 'r.html'), [files, research]).file, path.join(research, 'r.html'));
  assert.deepEqual(source('https://example.com/x', [files]), { url: 'https://example.com/x' });
  for (const bad of [path.join(away, 'a.html'), path.join(files, 'n.txt'), 'file:///etc/hosts', 'javascript:1', path.join(files, 'none.html')]) assert.throws(() => source(bad, [files, research]), ShotRefused, bad);
  fs.symlinkSync(path.join(away, 'a.html'), path.join(files, 'l.html'));
  assert.throws(() => source(path.join(files, 'l.html'), [files, research]), ShotRefused, 'a link out of the folder');
  assert.equal(widthOf(undefined), 1280); assert.equal(widthOf('600'), 600);
  for (const bad of ['0', '99', '5000', 'x', '12.5']) assert.throws(() => widthOf(bad), ShotRefused, bad);
});

test('renders a full page; the page loads its own folder, never file:// or above its folder', { skip: !fs.existsSync('/Applications/Google Chrome.app') && 'no Chrome' }, async (t) => {
  fs.writeFileSync(path.join(files, 'mail', 'img', 'tall.png'), png(20, 1500));
  fs.writeFileSync(path.join(away, 'secret.png'), png(20, 3000)); fs.writeFileSync(path.join(files, 'above.png'), png(20, 3000));
  const page = (imgs) => `<!doctype html><style>body{margin:0}img{display:block}</style><div style="height:300px">mail</div>${imgs}`;
  fs.writeFileSync(path.join(files, 'mail', 'ok.html'), page('<img src="img/tall.png">'));
  fs.writeFileSync(path.join(files, 'mail', 'leak.html'), page(`<img src="file://${away}/secret.png"><iframe src="file://${away}/secret.png" style="height:3000px;display:none"></iframe><img src="../above.png"><img src="/../above.png">`));
  let r;
  try { r = await shot({ src: path.join(files, 'mail', 'ok.html'), out: 'mail/ok.png', width: 600, files, roots: [files, research] }); }
  catch (e) { if (/Chrome quit|no picture/.test(e.message)) return t.skip(`Chrome can't start here: ${e.message}`); throw e; }
  assert.equal(r.width, 600); assert.equal(r.height, 1800, 'the relative image loaded: the page is 300 + 1500 tall');
  const b = fs.readFileSync(path.join(files, 'mail', 'ok.png'));
  assert.equal(b.subarray(1, 4).toString(), 'PNG'); assert.equal(b.readUInt32BE(16), 1200, '2x of 600 wide'); assert.equal(b.readUInt32BE(20), 3600, 'full page, not the 800 viewport');
  const l = await shot({ src: path.join(files, 'mail', 'leak.html'), out: 'leak.png', files, roots: [files, research] });
  assert.ok(l.height === 800, `no file:// image and nothing above the page's folder loaded: the page stays at the 800 viewport (height ${l.height})`);
  await assert.rejects(shot({ src: path.join(files, 'mail', 'ok.html'), out: '../x.png', files, roots: [files] }), ShotRefused);
});

test('private hosts: this Mac, the LAN, link-local, CGNAT, the tailnet', async () => {
  for (const ip of ['127.0.0.1', '127.9.9.9', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.127.255.254', '0.0.0.0', '::1', '::', 'fd7a:115c:a1e0::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1'])
    assert.equal(privateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '1.1.1.1', '2606:4700::1111']) assert.equal(privateIp(ip), false, ip);
  const fake = (m) => async (h) => m[h] || [];
  assert.equal(await privateHost('localhost'), true);
  assert.equal(await privateHost('pro.tail1234.ts.net'), true);
  assert.equal(await privateHost('[::1]'), true);
  assert.equal(await privateHost('rebind.example', fake({ 'rebind.example': [{ address: '127.0.0.1' }] })), true, 'a name that points home');
  assert.equal(await privateHost('two.example', fake({ 'two.example': [{ address: '8.8.8.8' }, { address: '10.0.0.1' }] })), true, 'any private answer');
  assert.equal(await privateHost('none.example', fake({})), true, 'no answer is no');
  assert.equal(await privateHost('pub.example', fake({ 'pub.example': [{ address: '93.184.215.14' }] })), false);
});

// A local service the shot must not reach: counts every hit, any path, http or WebSocket.
async function bait() {
  const hits = [];
  const srv = http.createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'content-type': 'image/png' }); res.end(png(20, 3000)); });
  srv.on('upgrade', (req, sock) => { hits.push('ws ' + req.url); sock.destroy(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { hits, port: srv.address().port, close: () => srv.close() };
}

test('a shot reaches no local service: not as the URL, not from the page (img, fetch, form, WebSocket)', { skip: !fs.existsSync('/Applications/Google Chrome.app') && 'no Chrome' }, async (t) => {
  const b = await bait(); t.after(b.close);
  const base = `http://127.0.0.1:${b.port}`;
  for (const src of [`${base}/room`, `http://localhost:${b.port}/room`]) {
    const e = await shot({ src, out: 'u.png', files, roots: [files] }).then(() => null, (x) => x);
    if (/Chrome quit|no picture/.test(e?.message)) return t.skip(e.message); // a sandbox where Chrome can't start
    assert.match(e?.message || 'it loaded', /could not load/);
  }
  fs.writeFileSync(path.join(files, 'mail', 'local.html'), `<!doctype html><style>body{margin:0}img{display:block}</style><img src="${base}/img"><img src="http://localhost:${b.port}/img2">
<script>fetch('${base}/api/x',{method:'POST',mode:'no-cors',body:'{}'});try{new WebSocket('ws://127.0.0.1:${b.port}/ws')}catch(e){}navigator.sendBeacon('${base}/beacon','{}')</script>`);
  let r;
  try { r = await shot({ src: path.join(files, 'mail', 'local.html'), out: 'local.png', files, roots: [files] }); }
  catch (e) { if (/Chrome quit|no picture/.test(e.message)) return t.skip(e.message); throw e; }
  await new Promise((ok) => setTimeout(ok, 300));
  assert.deepEqual(b.hits, [], 'nothing reached the local service');
  assert.equal(r.height, 800, 'no 3000px image loaded');
});

test('a cross-site frame is gated too: it reaches no local service, runs no script', { skip: !fs.existsSync('/Applications/Google Chrome.app') && 'no Chrome' }, async (t) => {
  // The bait sits on [::1]. The page is served as localhost and frames 127.0.0.1: two sites, so without the flags the frame gets
  // its own process and DevTools target. Here only, both pass the gate as if public; [::1] stays private.
  const hits = [];
  const baitSrv = http.createServer((req, res) => { hits.push(req.url); res.end('x'); });
  baitSrv.on('upgrade', (req, sock) => { hits.push('ws ' + req.url); sock.destroy(); });
  await new Promise((r) => baitSrv.listen(0, '::1', r)); t.after(() => baitSrv.close());
  const bait = `[::1]:${baitSrv.address().port}`;
  const site = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url === '/outer' ? `<!doctype html><iframe src="http://127.0.0.1:${site.address().port}/inner" width=400 height=300></iframe>`
      : `<!doctype html><img src="http://${bait}/inner-img"><iframe src="http://${bait}/inner-frame"></iframe>
<script>fetch('http://${bait}/inner-fetch',{mode:'no-cors'});try{new WebSocket('ws://${bait}/inner-ws')}catch(e){}</script>`);
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r)); t.after(() => site.close());
  const isPrivate = async (h) => (h === 'localhost' || h === '127.0.0.1') ? false : privateHost(h);
  try { await shot({ src: `http://localhost:${site.address().port}/outer`, out: 'outer.png', files, roots: [files], isPrivate }); }
  catch (e) { if (/Chrome quit|no picture/.test(e.message)) return t.skip(e.message); throw e; }
  await new Promise((ok) => setTimeout(ok, 500));
  assert.deepEqual(hits, [], 'nothing reached the local service');
});

test('a shot Chrome is never taken for the owner\'s browser', { skip: !fs.existsSync('/Applications/Google Chrome.app') && 'no Chrome' }, async (t) => {
  const seen = [];
  const srv = http.createServer(async (req, res) => { seen.push(await browserCaller(req)); res.end('<p>x'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-own-')); t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const run = () => new Promise((ok) => { const p = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--use-mock-keychain', `--user-data-dir=${tmp}`, '--no-first-run', '--dump-dom', url], { stdio: 'ignore' }); shotChromes.add(p.pid); p.on('exit', () => { shotChromes.delete(p.pid); ok(); }); });
  const plain = () => new Promise((ok) => { const p = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--use-mock-keychain', `--user-data-dir=${tmp}`, '--no-first-run', '--dump-dom', url], { stdio: 'ignore' }); p.on('exit', ok); });
  await plain();
  if (!seen.length || !seen.includes(true)) return t.skip(`a plain headless Chrome isn't a signed browser caller here (${seen})`);
  seen.length = 0; await run();
  assert.ok(seen.length && seen.every((x) => x === false), `a shot Chrome is no browser caller (${seen})`);
});
