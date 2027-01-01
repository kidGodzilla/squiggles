// A task card on the Tasks board stays short however long its title and note are, in a real browser on a temp room (SRC=<dir> runs other code).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), SRC = process.env.SRC || REPO, CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !fs.existsSync(CHROME) && 'needs Google Chrome';
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'task-card-'))), APP = path.join(room, 'app'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub');
const CODE = ['assets', 'bin', 'claude', 'codex', 'cursor', 'muse', 'pi', 'prompts', 'ui', 'voice'];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 30e3) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { const v = await f().catch(() => null); if (v) return v; } throw new Error(`${what}: not in ${ms / 1000}s`); };
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const words = (n, w) => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
const TITLE = words(60, 'title'), NOTE = `${words(80, 'note')} needle ${words(20, 'tail')}`;
const procs = []; let base, cdp, ws;

before(async () => {
  if (skip) return;
  for (const d of [APP, DATA, BIN]) fs.mkdirSync(d);
  for (const f of fs.readdirSync(SRC, { withFileTypes: true })) if (f.isDirectory() ? CODE.includes(f.name) : f.name.endsWith('.mjs') || f.name === 'package.json') fs.cpSync(path.join(SRC, f.name), path.join(APP, f.name), { recursive: true });
  if (fs.existsSync(path.join(REPO, 'node_modules'))) fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(APP, 'node_modules'));
  for (const [n, s] of [['claude', 'exit 0'], ['tailscale', "echo '{}'"], ['ssh', 'exit 1']]) fs.writeFileSync(path.join(BIN, n), `#!/bin/sh\n${s}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(APP, 'bin/render-icons.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const sq = path.join(DATA, 'squiggles/boss'); fs.mkdirSync(sq, { recursive: true });
  fs.writeFileSync(path.join(sq, 'squiggle.json'), JSON.stringify({ name: 'Boss', role: 'Lead', cwd: '~', every: 0, paused: true, lead: true, permissionMode: 'auto' }));
  fs.writeFileSync(path.join(sq, 'charter.md'), 'Test.\n'); fs.writeFileSync(path.join(sq, 'journal.md'), '');
  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(DATA, 'goals.json'), JSON.stringify({ active: [{ id: 'site', title: 'Website', owner: 'boss', last_confirmed: today }], hold: [], todo: [], done: [] }));
  fs.writeFileSync(path.join(DATA, 'tasks.json'), JSON.stringify({ last: 2, tasks: [
    { id: 't1', title: TITLE, note: NOTE, status: 'todo', created: today, confirmed: today, goal: 'site', owner: 'boss', by: 'boss' },
    { id: 't2', title: 'Short one', status: 'todo', created: today, confirmed: today, goal: 'site', owner: 'boss', by: 'boss' }] }));
  const [port, cport] = [await freePort(), await freePort()]; assert.notEqual(port, 4317); base = `http://127.0.0.1:${port}`;
  procs.push(spawn(process.execPath, ['server.mjs'], { cwd: APP, stdio: 'ignore', env: { ...process.env, HOME: room, SQUIGGLES_HOME: DATA, PORT: String(port), TAILSCALE_BIN: path.join(BIN, 'tailscale'), PATH: `${BIN}:${process.env.PATH}` } }));
  procs.push(spawn(CHROME, ['--headless=new', '--use-mock-keychain', `--remote-debugging-port=${cport}`, `--user-data-dir=${path.join(room, 'chrome')}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' }));
  await until('server', () => fetch(`${base}/api/health`).then(() => true));
  const tgt = await until('Chrome', () => fetch(`http://127.0.0.1:${cport}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')));
  ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let n = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); wait.delete(d.id); };
  cdp = (method, params = {}) => new Promise((ok, no) => { const id = ++n, t = setTimeout(() => no(new Error(`${method}: no reply`)), 20e3); wait.set(id, (d) => { clearTimeout(t); ok(d); }); ws.send(JSON.stringify({ id, method, params })); });
  await cdp('Page.enable');
}, { timeout: 90e3 });
after(async () => {
  ws?.close();
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill('SIGKILL'); await new Promise((r) => p.once('exit', r)); }
  fs.rmSync(room, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const ev = async (expression) => { const { result } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; };
const card = (id) => ev(`(() => { const n = document.querySelector('.note[data-task="${id}"]'); return n && { h: Math.round(n.getBoundingClientRect().height), mark: !!n.querySelector('mark'), markShown: (() => { const m = n.querySelector('mark'); if (!m) return false; const r = m.getBoundingClientRect(), p = m.parentElement.getBoundingClientRect(); return r.height > 0 && r.bottom <= p.bottom + 1; })() }; })()`);

for (const [w, h] of [[1440, 900], [390, 844]]) {
  test(`a long task's card stays short and its search hit still shows at ${w}`, { skip, timeout: 60e3 }, async () => {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
    await cdp('Page.navigate', { url: `${base}/` });
    await until('page', () => ev("typeof setView === 'function' && !!S.sq.boss"));
    await ev("GATE.then(() => { PASS.set = true; document.querySelector('#joinBtn')?.click(); localStorage.agentsTidy = '0'; B.tidy = false; setView('tasks'); return true; })");
    const long = await until('cards', () => card('t1')), short = await card('t2');
    assert.ok(long.h <= short.h + 260, `long card is ${long.h}px, short ${short.h}px`);
    await ev("(() => { const q = document.querySelector('#tq'); q.value = 'needle'; q.dispatchEvent(new Event('input')); return true; })()");
    const hit = await until('search hit', () => card('t1').then((c) => c?.mark && c));
    assert.ok(hit.markShown, 'the matched word is visible, not clipped');
    await ev("(() => { const q = document.querySelector('#tq'); q.value = ''; q.dispatchEvent(new Event('input')); return true; })()");
  });
}
