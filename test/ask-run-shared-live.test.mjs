// End to end: Run over the tailnet behind a fresh room code, on a temp room, and where Review shows the commands in a real browser.
// SRC=<dir> runs other code, SHOTS=<dir> saves pictures.
import test, { after, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto'; import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createAsks } from '../asks.mjs';
import { createWatches } from '../watches.mjs';
import { boot, freePort } from './room.mjs';
const REPO = path.resolve(import.meta.dirname, '..'), SRC = process.env.SRC || REPO, CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const noChrome = !fs.existsSync(CHROME) && 'needs Google Chrome';
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ask-tailnet-'))), DATA = path.join(top, 'data'), HOME = path.join(top, 'home'), BIN = path.join(top, 'stub'), WORK = path.join(top, 'work');
const CODE = 'demo-code-not-real', ANA = 'another-code-not-real', HOST = 'mac.tail.ts.net', TAILNET = { 'x-forwarded-for': '100.64.0.9', 'x-forwarded-proto': 'https' };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 30e3) => { for (const end = Date.now() + ms; Date.now() < end; await pause(80)) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; } throw new Error(`${what}: not in ${ms / 1000}s`); };
// The server's clock, moved from here: the real 5 minute window with no knob in the product.
const CLOCK = path.join(top, 'clock.mjs'), SKEW = path.join(top, 'skew');
let skew = 0; const later = (min) => { skew += min * 60e3; fs.writeFileSync(SKEW, String(skew)); };
const procs = []; let room, port, store, watches, host, n = 0;

// One browser: its Host, its headers and its cookie jar.
function browser(host, extra = {}) {
  const jar = new Map();
  const call = (method, url, b) => new Promise((res, rej) => {
    const data = b === undefined ? '' : JSON.stringify(b), cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const r = http.request({ port, host: '127.0.0.1', path: url, method, headers: { host, 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', ...extra, ...(cookie && { cookie }), ...(data && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }) } }, (x) => {
      let t = ''; x.on('data', (d) => { t += d; }).on('end', () => {
        for (const c of x.headers['set-cookie'] || []) { const [kv] = c.split('; '), i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
        let body = t; try { body = JSON.parse(t); } catch {}
        res({ status: x.statusCode, body });
      });
    });
    r.on('error', rej); r.end(data);
  });
  return { jar, get: (u) => call('GET', u), post: (u, b) => call('POST', u, b), can: async () => (await call('GET', '/api/asks/can')).body,
    unlock: (code) => call('POST', '/api/passcode', { op: 'unlock', code }), run: (a, sha = a.sha) => call('POST', '/api/asks', { op: 'run', id: a.id, sha }) };
}
const remote = () => browser(HOST, TAILNET);
// Each ask leaves its own file behind, so "refused" is shown by the missing file and not only by the status.
const file = (why = 'Lists the folder so the log can be checked before tonight') => { const out = path.join(WORK, `ran-${++n}`); return { ...store.file({ by: 'dev', cwd: WORK, cmd: `touch ${out}`, why }), out }; };
const ran = (a) => until(`${a.id} ran`, () => store.get(a.id).status === 'done' && fs.existsSync(a.out)).catch((e) => { const { status, exit, out, pid } = store.get(a.id); throw new Error(`${e.message}: ${JSON.stringify({ status, exit, out, pid, file: fs.existsSync(a.out) })}`); });
const still = async (a) => { await pause(150); assert.equal(store.get(a.id).status, 'pending'); assert.equal(fs.existsSync(a.out), false, 'nothing ran'); };

before(async () => {
  for (const x of [DATA, HOME, BIN, WORK]) fs.mkdirSync(x, { recursive: true });
  for (const [k, sh] of [['claude', 'exec cat > /dev/null'], ['ssh', 'exit 1'], ['tailscale', `[ "$1" = serve ] && echo '{}' || echo '{"Self":{"DNSName":"${HOST}."}}'`]]) fs.writeFileSync(path.join(BIN, k), `#!/bin/sh\n${sh}\n`, { mode: 0o755 });
  fs.writeFileSync(CLOCK, `import fs from 'node:fs'; const real = Date.now; Date.now = () => { try { return real() + Number(fs.readFileSync(${JSON.stringify(SKEW)}, 'utf8')); } catch { return real(); } };`);
  for (const [id, lead] of [['lead', true], ['dev', false]]) {
    const sq = path.join(DATA, 'squiggles', id); fs.mkdirSync(sq, { recursive: true });
    fs.writeFileSync(path.join(sq, 'squiggle.json'), JSON.stringify({ name: id === 'dev' ? 'Dev' : 'Lead', role: 'Test', cwd: '~', every: 0, paused: true, lead, permissionMode: 'auto' }));
    fs.writeFileSync(path.join(sq, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(sq, 'journal.md'), '');
  }
  const runs = path.join(DATA, 'runs'); fs.mkdirSync(runs, { recursive: true });
  store = createAsks({ file: path.join(runs, 'asks.json'), log: path.join(runs, 'asks.log') });
  watches = createWatches({ file: path.join(runs, 'watches.json'), outDir: () => WORK });
  room = await boot(DATA, { tailnet: true }, { HOME, PATH: `${BIN}:${process.env.PATH}`, SQUIGGLES_TAILSCALE: path.join(BIN, 'tailscale'), NODE_OPTIONS: `--import=${pathToFileURL(CLOCK)}` }, path.join(SRC, 'server.mjs'));
  assert.ok(room.up, room.out); port = room.port;
  host = browser(`localhost:${port}`);
  assert.equal((await host.post('/api/passcode', { op: 'set', code: CODE })).status, 200);
  assert.equal((await host.post('/api/humans', { op: 'add', name: 'Ana' })).status, 200);
  const t = await host.post('/api/passcode', { op: 'person-set', human: 'ana', code: ANA, old: CODE }); assert.equal(t.status, 200, JSON.stringify(t.body));
  await until('the tailnet name', async () => (await remote().get('/api/health')).body !== 'refused: host', 10e3); // it comes from tailscale just after the start
}, { timeout: 60e3 });
afterEach(() => { for (const a of store.list()) store.deny(a.id, { by: 'dev' }); }); // five pending is the limit
after(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); await new Promise((r) => p.once('exit', r)); }
  await room?.stop(); fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('tailnet, no session: nothing runs', async () => {
  const a = file(), r = await remote().run(a); assert.equal(r.status, 401, JSON.stringify(r.body)); await still(a);
});
test('tailnet: a stale session is asked for the code, a wrong one is refused, the right one runs it', async () => {
  const b = remote(), a = file(); assert.equal((await b.unlock(CODE)).status, 200); assert.equal((await b.can()).run, true);
  later(6);
  const r = await b.run(a); assert.equal(r.status, 403); assert.equal(r.body.stepUp, true, JSON.stringify(r.body)); await still(a);
  assert.equal((await b.post('/api/passcode', { op: 'confirm', code: 'wrong-code-here' })).status >= 400, true);
  assert.equal((await b.run(a)).body.stepUp, true); await still(a);
  const ok = await b.post('/api/passcode', { op: 'confirm', code: CODE }); assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const go = await b.run(a); assert.equal(go.status, 200, JSON.stringify(go.body)); await ran(a);
});
test('tailnet: the code covers 5 minutes, not longer', async () => {
  const b = remote(); await b.unlock(CODE);
  later(4); const a = file(); assert.equal((await b.run(a)).status, 200); await ran(a);
  later(2); const c = file(); assert.equal((await b.run(c)).body.stepUp, true); await still(c);
});
test('tailnet: a person with their own code can\'t run, and the page shows them no Run', async () => {
  const b = remote(), a = file(); assert.equal((await b.unlock(ANA)).status, 200);
  const r = await b.run(a); assert.ok([401, 403].includes(r.status), JSON.stringify(r)); await still(a);
  const c = await b.can(); assert.equal(c.run, false); assert.ok(!c.unlock, 'and no unlock to offer');
});
for (const [name, h] of [['Funnel', { 'tailscale-funnel-request': '?1' }], ['Cloudflare', { 'cf-connecting-ip': '203.0.113.9' }]]) test(`a public ${name} link is refused even with a live session, and the page says why`, async () => {
  const b = remote(), a = file(); await b.unlock(CODE);
  const f = browser(HOST, { ...TAILNET, ...h }); for (const [k, v] of b.jar) f.jar.set(k, v);
  const r = await f.run(a); assert.equal(r.status, 403, JSON.stringify(r)); assert.match(r.body.error, new RegExp(`public ${name} link`)); await still(a);
  const c = await f.can(); assert.equal(c.run, false); assert.equal(c.unlock, false); assert.match(c.why, /public/);
});
test('tailnet: only the bytes the card showed', async () => {
  const b = remote(), a = file(); await b.unlock(CODE);
  const r = await b.run(a, crypto.createHash('sha256').update('other').digest('hex')); assert.ok(r.status >= 400); await still(a);
});
// Approving a watch: anywhere Run works, behind the same gate.
const watch = () => watches.add({ owner: 'dev', cmd: 'true', every: '1h', cwd: WORK });
const approve = (b, w) => b.post('/api/watches', { op: 'approve', id: w.id, hash: w.hash });
const stateOf = (w) => watches.list({ all: true }).find((x) => x.id === w.id).state;
test('tailnet: approving a watch needs a live session and the code from the last 5 minutes', async () => {
  const w = watch(); assert.equal((await approve(remote(), w)).status, 401); assert.equal(stateOf(w), 'pending');
  const t = remote(); await t.unlock(ANA); assert.ok((await approve(t, w)).status >= 400, 'not with a person\'s own code'); assert.equal(stateOf(w), 'pending');
  const b = remote(); await b.unlock(CODE); later(6);
  const r = await approve(b, w); assert.equal(r.body.stepUp, true, JSON.stringify(r.body)); assert.equal(stateOf(w), 'pending');
  assert.equal((await b.post('/api/passcode', { op: 'confirm', code: CODE })).status, 200);
  const f = browser(HOST, { ...TAILNET, 'tailscale-funnel-request': '?1' }); for (const [k, v] of b.jar) f.jar.set(k, v);
  const pub = await approve(f, w); assert.equal(pub.status, 403, 'not over Funnel, even fresh'); assert.match(pub.body.error, /Approving a watch is off over a public Funnel link/); assert.equal(stateOf(w), 'pending');
  const ok = await approve(b, w); assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(stateOf(w), 'on');
});
test("the room's computer still approves a watch with its own live session, and not without one", async () => {
  later(60); const w = watch(); assert.equal((await approve(browser(`localhost:${port}`), w)).status, 401); assert.equal(stateOf(w), 'pending');
  const r = await approve(host, w); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(stateOf(w), 'on');
});
test("the room's computer still runs with its own live session, and not without one", async () => {
  const a = file(); later(60); assert.equal((await host.run(a)).status, 200); await ran(a);
  const c = file(), r = await browser(`localhost:${port}`).run(c); assert.equal(r.status, 401); await still(c);
});

// The page itself, as the tailnet sees it: the browser sends the header tailscale serve adds.
for (const [w, h] of [[390, 844], [1440, 900]]) {
  test(`${w} px: commands are open near the top of Review, and Run asks for the code and runs, Approve approves`, { skip: noChrome, timeout: 60e3 }, async () => {
    const a = file(), b = file('Restarts the test printer queue so the stuck page clears'), wt = watch(), cport = await freePort(), dir = path.join(top, `chrome-${w}`);
    const chrome = spawn(CHROME, ['--headless=new', '--use-mock-keychain', `--remote-debugging-port=${cport}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' }); procs.push(chrome);
    const tgt = await until('Chrome', () => fetch(`http://127.0.0.1:${cport}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')));
    const ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
    let k = 0; const wait = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); wait.delete(d.id); };
    const cdp = (method, params = {}) => new Promise((ok, no) => { const id = ++k, t = setTimeout(() => no(new Error(`${method}: no reply`)), 20e3); wait.set(id, (d) => { clearTimeout(t); ok(d); }); ws.send(JSON.stringify({ id, method, params })); });
    const ev = async (expression) => { const { result } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; };
    const shot = async (name) => { if (!process.env.SHOTS) return; await pause(400); const { result } = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, `${name}-${w}.png`), Buffer.from(result.data, 'base64')); };
    const go = async (sel) => { const r = await until(sel, () => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { w: b.width, h: b.height }; })()`), 8e3); if (w < 760) assert.ok(r.w >= 44 && r.h >= 44, `${sel} is ${r.w}x${r.h}`); await ev(`document.querySelector(${JSON.stringify(sel)}).click(); true`); };
    try {
      await cdp('Page.enable'); await cdp('Network.enable'); await cdp('Network.setExtraHTTPHeaders', { headers: { 'x-forwarded-for': '100.64.0.9' } });
      await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
      if (w < 600) await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
      await cdp('Page.navigate', { url: `http://localhost:${port}/` }); await until('first page', () => ev("document.readyState === 'complete' && location.port !== ''"));
      assert.equal(await ev(`fetch('/api/passcode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'unlock', code: ${JSON.stringify(CODE)} }) }).then((r) => r.status)`), 200);
      later(6);
      await cdp('Page.navigate', { url: `http://localhost:${port}/` });
      await until('page', () => ev("typeof setView === 'function' && typeof openAsk === 'function' && !!S.sq.dev"));
      await ev("document.querySelector('#joinBtn')?.click(); setView('merge'); true");
      const row = `[data-askopen="${a.id}"]`;
      const at = await until('the command row', () => ev(`(() => { const e = document.querySelector('${row}'); if (!e) return null; const r = e.getBoundingClientRect(); if (!r.height) return null; return { top: r.top, seen: r.bottom <= innerHeight, folded: !!e.closest('details'), wide: Math.max(...[...document.querySelectorAll('#rv *')].map((x) => x.getBoundingClientRect().right)) - innerWidth }; })()`));
      assert.equal(at.folded, false, 'nothing to open first'); assert.ok(at.seen, `on screen without scrolling, top ${at.top}`); assert.ok(at.wide <= 0, 'nothing runs off the side');
      await shot('review'); await go(row); await until('modal', () => ev("document.querySelector('#pop').classList.contains('on')")); await shot('command');
      const said = await ev("document.querySelector('#pop').innerText"), why = await ev(`ASK.list.find((x) => x.id === '${a.id}').why`);
      assert.equal(said.split(why).length - 1, 1, 'the reason is said once');
      await go('#pop [data-do=run]'); await until('confirm', () => ev("document.querySelector('#dask').classList.contains('on')")); await go('#daskForm .primary');
      await until('code prompt', () => ev("!!document.querySelector('#daskCode')")); await still(a); await shot('code');
      assert.equal(await ev("document.querySelector('#pop [data-do=run]').textContent"), 'Run', 'not Running before the code');
      await ev(`(() => { document.querySelector('#daskCode').value = ${JSON.stringify(CODE)}; return true; })()`); await go('#daskForm .primary');
      await ran(a); await still(b);
      await go(`#mergeView [data-wa=approve][data-w="${wt.id}"]`); await until('approve confirm', () => ev("document.querySelector('#dask').classList.contains('on')")); await shot('watch'); await go('#daskForm .primary'); await until('the watch approved', () => stateOf(wt) === 'on', 8e3);
    } finally { ws.close(); chrome.kill('SIGKILL'); }
  });
}
