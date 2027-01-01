// The Review step modal by keyboard, and with very long steps, in a real browser on a temp room (SRC=<dir> runs other code).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), SRC = process.env.SRC || REPO, CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !fs.existsSync(CHROME) && 'needs Google Chrome';
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'step-modal-'))), APP = path.join(room, 'app'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub');
const CODE = ['assets', 'bin', 'claude', 'codex', 'cursor', 'muse', 'pi', 'prompts', 'ui', 'voice'];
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
  fs.writeFileSync(path.join(DATA, 'tasks.json'), JSON.stringify({ last: 1, tasks: [{ id: 't1', title: 'Sign the app', status: 'waiting', created: today, confirmed: today, goal: 'site', owner: 'boss', by: 'boss', note: 'Waiting on the owner.', after: [{ t: 'Sign in once, 5 minutes', who: 'owner', lead: 'passed', more: LONG }] }, { id: 't2', title: 'Store the key', status: 'waiting', created: today, confirmed: today, goal: 'site', owner: 'boss', by: 'boss', needs: [{ t: 'Press the unseen button', who: 'owner', lead: 'pending', tried: 'ran it twice', asked: 'Remy: not mine', more: LONG }] }] }));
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

// What the lead checks first. On the lead's card in Team, not in Review, until passed.
for (const [w, h] of [[390, 844], [1440, 900]]) {
  test(`${w} px: an unpassed step waits in the lead's queue and Review never shows it`, { skip, timeout: 60e3 }, async () => {
    await review(w, h); assert.equal(await ev("document.querySelector('#board, main, body').innerText.includes('Press the unseen button')"), false);
    await ev("setView('team'); true");
    const q = await until('queue', () => ev(`(() => { const b = [...document.querySelectorAll('[data-a=lpass], [data-a=lback]')]; if (b.length < 2) return null; b[0].scrollIntoView({ block: 'center' }); const row = b[0].closest('.tmwr'); return { text: row.innerText, wide: document.documentElement.scrollWidth - innerWidth, sizes: b.map((x) => { const r = x.getBoundingClientRect(); return [x.innerText, Math.round(r.width), Math.round(r.height), r.left >= 0 && r.right <= innerWidth]; }) }; })()`));
    for (const t of ['Press the unseen button', 'for Store the key', 'Tried: ran it twice', 'Asked: Remy: not mine', 'Press the button for part 59']) assert.ok(q.text.includes(t), `${t} in ${q.text.slice(0, 300)}`);
    assert.ok(q.wide <= 0, 'nothing runs off the side'); for (const [t, bw, bh, on] of q.sizes) { assert.ok(on, `${t} on screen`); if (w < 760) assert.ok(bw >= 44 && bh >= 44, `${t} is ${bw}x${bh}`); }
    if (process.env.SHOT) { const { result } = await cdp('Page.captureScreenshot', {}); fs.writeFileSync(`${process.env.SHOT}-${w}.png`, Buffer.from(result.data, 'base64')); }
  });
}
test('Pass to me, pressed on the page, puts the step in Review', { skip, timeout: 60e3 }, async () => {
  assert.equal(await ev("fetch('/api/passcode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'set', code: 'demo-code-not-real' }) }).then((r) => r.status)"), 200);
  const locked = await fetch(`${base}/api/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'needs', id: 't2', act: 'pass', n: 1 }) }), no = await locked.json();
  assert.equal(locked.status, 401); assert.equal(no.unlock, true, 'the page asks for the passcode');
  await ev("setView('team'); true"); await until('button', () => ev("!!document.querySelector('[data-a=lpass]')"));
  await ev("document.querySelector('[data-a=lpass]').click(); true"); await until('queue empty', () => ev("!document.querySelector('[data-a=lpass]')"));
  assert.ok((await (await fetch(`${base}/api/needs?merges=0`)).json()).some((x) => x.text === 'Press the unseen button'));
});

// A banner is readable over a chat window and in the Lead view, whichever came first.
for (const [w, h] of [[390, 844], [1440, 900], [1440, 600]]) {
  test(`${w}x${h}: a banner is never under a chat`, { skip, timeout: 60e3 }, async () => {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
    await cdp('Page.navigate', { url: `${base}/` });
    await until('page', () => ev("typeof setView === 'function' && !!S.sq.boss"));
    await ev("GATE.then(() => { PASS.set = true; document.querySelector('#joinBtn')?.click(); return true; })");
    // All along the banner's top, middle and bottom, a click must hit the banner.
    const covered = () => ev(`(() => { const o = document.querySelector('#limit'), r = o.getBoundingClientRect(); if (!r.height) return ['no banner'];
      const hit = []; for (let x = r.left + 4; x < r.right; x += 40) for (const y of [r.top + 4, (r.top + r.bottom) / 2, r.bottom - 4]) { const e = document.elementFromPoint(x, y); if (!o.contains(e)) hit.push(e?.closest('.cw, header, main')?.className || e?.tagName); }
      return [...new Set(hit)]; })()`);
    const show = (on) => ev(`(() => { const o = document.querySelector('#limit'); o.textContent = 'A long reason that wraps on a phone. '.repeat(8); o.classList.toggle('on', ${on}); return new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(true), 100))); })()`);
    await ev("setView('lead'); true"); await until('lead chat', () => ev("!!document.querySelector('.cw.office')")); await show(true);
    assert.deepEqual(await covered(), [], 'lead view');
    if (process.env.SHOT) { const { result } = await cdp('Page.captureScreenshot', {}); fs.writeFileSync(`${process.env.SHOT}-banner-${w}x${h}.png`, Buffer.from(result.data, 'base64')); }
    if (w < 760) return; // on a phone a chat opened from another view is a full-screen sheet
    await ev("setView('tasks'); document.querySelectorAll('.cw').forEach((c) => c.remove()); localStorage.clear(); openChat('boss'); document.querySelector('.cw').style.top = '60px'; true");
    await show(false); await show(true); assert.deepEqual(await covered(), [], 'a window already at the top moves down');
    await ev("document.querySelectorAll('.cw').forEach((c) => c.remove()); localStorage.agentsWins = JSON.stringify({ boss: { x: 600, y: 0, w: 380, h: 400 } }); openChat('boss'); true"); assert.deepEqual(await covered(), [], 'a window opened under a banner');
    // Dragged up against it, the window stops below.
    const [x, y] = await ev("(() => { const r = document.querySelector('.cw .who').getBoundingClientRect(); return [r.left + 10, r.top + 10]; })()"), mouse = (type, my) => cdp('Input.dispatchMouseEvent', { type, x, y: my, button: 'left', buttons: 1, clickCount: 1 });
    await mouse('mousePressed', y); await mouse('mouseMoved', y - 20); await mouse('mouseMoved', 5); await mouse('mouseReleased', 5);
    assert.deepEqual(await covered(), [], 'a window dragged to the top');
  });
}
