// The Review step modal by keyboard, and with very long steps, in a real browser on a temp room (SRC=<dir> runs other code).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), SRC = process.env.SRC || REPO, CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !fs.existsSync(CHROME) && 'needs Google Chrome';
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'step-modal-'))), APP = path.join(room, 'app'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub');
const CODE = ['assets', 'bin', 'claude', 'codex', 'cursor', 'pi', 'prompts', 'ui', 'voice'];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 30e3) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { const v = await f().catch(() => null); if (v) return v; } throw new Error(`${what}: not in ${ms / 1000}s`); };
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const LONG = `Two values first.\n\n1. Run \`echo one\`\n${Array.from({ length: 58 }, (_, i) => `${i + 2}. Press the button for part ${i + 2} and wait for the tick`).join('\n')}`;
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
  fs.writeFileSync(path.join(DATA, 'tasks.json'), JSON.stringify({ last: 1, tasks: [{ id: 't1', title: 'Sign the app', status: 'waiting', created: today, confirmed: today, goal: 'site', owner: 'boss', by: 'boss', note: 'Waiting on the owner.', after: [{ t: 'Sign in once, 5 minutes', who: 'owner', more: LONG }] }] }));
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
const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27] };
const press = async (key, shift = false) => { const [code, text] = KEYS[key], k = { key, code: key, windowsVirtualKeyCode: code, modifiers: shift ? 8 : 0 }; await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...k, ...(text ? { text } : {}) }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); await pause(60); };
// Where the keyboard is: the focused control's label, and whether it is in the modal and fully on screen.
const at = () => ev(`(() => { const e = document.activeElement, r = e.getBoundingClientRect(); return { text: (e.getAttribute('aria-label') || e.innerText || '').trim().slice(0, 40), row: e.matches('.pline'), inside: !!e.closest('#pop'), seen: r.top >= 0 && r.bottom <= innerHeight && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; })()`);
const opened = async () => { await press('Enter'); await until('modal', isOpen, 5e3); await ev("Promise.all(document.querySelector('#pop').getAnimations().map((a) => a.finished)).then(() => true)"); };   // the phone sheet slides in
const isOpen = () => ev("document.querySelector('#pop').classList.contains('on')");
async function review(width, height) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await cdp('Page.navigate', { url: `${base}/` });
  await until('page', () => ev("typeof setView === 'function' && typeof openStep === 'function' && !!S.sq.boss"));
  await ev("GATE.then(() => { PASS.set = true; document.querySelector('#joinBtn')?.click(); setView('merge'); return true; })");   // no passcode here: don't let the room ask for one
  await until('row', () => ev("(() => { const r = document.querySelector('.plines [data-more]'); r?.focus(); return !!r && document.activeElement === r; })()"));
}

for (const [w, h] of [[390, 844], [1440, 900]]) {
  test(`${w} px: Enter opens the row, Tab stays in the modal and reaches Copy and Done, Escape returns to the row`, { skip, timeout: 60e3 }, async () => {
    await review(w, h); await opened();
    const total = await ev("document.querySelectorAll('#pop button, #pop a[href]').length"), stops = [];
    for (let i = 0; i < total + 2; i++) { await press('Tab'); stops.push(await at()); }
    assert.deepEqual(stops.filter((s) => !s.inside), [], 'Tab never leaves an open modal'); assert.deepEqual(stops.filter((s) => !s.seen), [], 'every stop is on screen');
    for (const name of ['Close', 'Copy', 'Done']) assert.ok(stops.some((s) => s.text === name), `${name} in ${stops.map((s) => s.text)}`);
    await ev("document.querySelector('#pop [data-x]').focus()"); await press('Tab', true); assert.equal((await at()).inside, true, 'Shift+Tab stays too');
    await press('Escape'); assert.equal(await isOpen(), false); assert.equal((await at()).row, true, 'focus is back on the row');
    // A confirm over the modal keeps the keyboard, and Escape closes only the confirm.
    await opened();
    await ev("askCode('Sure?', '', 'Yes', ''); true"); await until('confirm', () => ev("document.activeElement.closest('#daskForm') !== null"), 5e3);
    for (let i = 0; i < 4; i++) { await press('Tab'); assert.equal(await ev("!!document.activeElement.closest('#daskForm')"), true, 'Tab stays in the confirm'); }
    await press('Escape'); assert.equal(await isOpen(), true, 'the modal is still open'); await press('Tab'); assert.equal((await at()).inside, true); await press('Escape');
    // The room repaints while a modal is open, so the row that opened it may be another element by the time it closes.
    await opened();
    await ev("(() => { const r = document.querySelector('.plines [data-more]'); r.replaceWith(r.cloneNode(true)); })()");
    await press('Escape'); assert.equal((await at()).row, true, 'focus is on the repainted row');
  });
  test(`${w} px: a 60-line step scrolls, with Done on screen at the top and the end`, { skip, timeout: 60e3 }, async () => {
    await review(w, h); await opened();
    const look = () => ev(`(() => { const p = document.querySelector('#pop'), b = p.querySelector('.mbd'), d = p.querySelector('[data-do=done]').getBoundingClientRect(), r = p.getBoundingClientRect(), l = [...b.querySelectorAll('li')].at(-1).getBoundingClientRect(), f = b.getBoundingClientRect();
      return { scrolls: b.scrollHeight > b.clientHeight + 100, sideways: b.scrollWidth > b.clientWidth, done: d.top >= 0 && d.bottom <= innerHeight && p.contains(document.elementFromPoint(d.left + d.width / 2, d.top + d.height / 2)), fits: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, last: l.top >= f.top && l.bottom <= f.bottom + 1 }; })()`);
    assert.deepEqual(await look(), { scrolls: true, sideways: false, done: true, fits: true, last: false });
    await ev("(() => { const b = document.querySelector('#pop .mbd'); b.scrollTop = b.scrollHeight; })()");
    assert.deepEqual(await look(), { scrolls: true, sideways: false, done: true, fits: true, last: true });
    if (process.env.SHOTS) { const { result } = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(process.env.SHOTS, `step-${w}.png`), Buffer.from(result.data, 'base64')); }
  });
}
