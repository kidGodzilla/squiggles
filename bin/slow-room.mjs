// The room as someone far away loads it: see USAGE, or --help.
// --quick: only the three first loads, each stopping once it is measured (test/first-load-live.test.mjs).
// A temp room with a live-sized board and histories, a slow proxy in front (one shared pipe, like a thin Tailscale link),
// someone signed in with their own passcode, and a board change every few seconds as squiggles edit notes.
// Prints when Direct messages and the Lead tab are filled, when the open notes are in, and what the first load cost: every byte until
// the view is filled and the link goes quiet. Exits 1 if either never arrives or the first load is over LIMIT. Never the live room.
// However it ends (done, Ctrl-C, a closed pipe, an error), its Chrome, server and temp folder go with it.
import fs from 'node:fs'; import http from 'node:http'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const USAGE = `node bin/slow-room.mjs [--at <rev>] [--kbps 150] [--secs 60] [--shots <dir>] [--quick]
  --at <rev>      measure an older version
  --kbps <n>      speed of the link, KB a second (150)
  --secs <n>      how long to watch each view (60)
  --shots <dir>   save screenshots there
  --quick         only the three first loads`;
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url))), argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d), AT = arg('--at', ''), KBPS = +arg('--kbps', 150), SECS = +arg('--secs', 60), SHOTS = arg('--shots', ''), QUICK = argv.includes('--quick');
if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }
for (let i = 0; i < argv.length; i++) {
  const takes = ['--at', '--kbps', '--secs', '--shots'].includes(argv[i]);
  if (takes ? !argv[i + 1] || argv[i + 1].startsWith('--') : argv[i] !== '--quick') { console.error(`${takes ? `${argv[i]} needs a value` : `unknown: ${argv[i]}`}\n${USAGE}`); process.exit(2); }
  if (takes) i++;
}
const DIRS = ['assets', 'bin', 'claude', 'codex', 'cursor', 'muse', 'pi', 'prompts', 'ui', 'voice'], LAG = 120, EVERY = 9000, LIMIT = 300e3, QUIET = 1500; // the live board changes about every 9s
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slow-room-'))), app = path.join(dir, 'app'), data = path.join(dir, 'data');
let chrome, server, proxy, edits, done;
const ended = (p) => !p || p.exitCode !== null || p.signalCode !== null || !p.pid;
const end = async (p) => { if (ended(p)) return; const gone = new Promise((r) => p.once('exit', r)); p.kill(); const hard = setTimeout(() => p.kill('SIGKILL'), 5000); await gone; clearTimeout(hard); };
const cleanUp = () => (done ||= (async () => {
  clearInterval(edits); proxy?.close(); proxy?.closeAllConnections(); await Promise.all([end(chrome), end(server)]);
  await pause(300); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); // Chrome's helpers write for a moment after it exits
})());
const stop = (code) => cleanUp().catch((e) => { try { console.error(`left behind: ${dir} (${e.message})`); } catch {} }).then(() => process.exit(code));
for (const [sig, n] of [['SIGHUP', 1], ['SIGINT', 2], ['SIGTERM', 15]]) process.on(sig, () => stop(128 + n));
for (const out of [process.stdout, process.stderr]) out.on('error', () => stop(141)); // whoever read us (head) has left
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { if (!done) console.error(e); stop(1); });
if (AT) { execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', REPO, app]); execFileSync('git', ['-C', app, 'checkout', '-q', '--detach', AT]); }
else { fs.mkdirSync(app); for (const f of fs.readdirSync(REPO, { withFileTypes: true })) if (f.isDirectory() ? DIRS.includes(f.name) : f.name.endsWith('.mjs') || f.name === 'package.json') fs.cpSync(path.join(REPO, f.name), path.join(app, f.name), { recursive: true }); }
fs.mkdirSync(data);
fs.writeFileSync(path.join(app, 'bin', 'render-icons.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });

// Made-up words, so it compresses about as real notes do.
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const WORDS = Array.from({ length: 3000 }, () => Array.from({ length: 2 + Math.floor(rnd() * 8) }, () => 'etaoinshrdlucmfwypvbgkjqxz'[Math.floor(rnd() * rnd() * 26)]).join(''));
const text = (n) => { let s = ''; while (s.length < n) s += `${WORDS[Math.floor(rnd() * WORDS.length)]} `; return s.trim(); };
const ids = ['boss', ...Array.from({ length: 26 }, (_, i) => `sq${i + 1}`)], day = new Date().toISOString().slice(0, 10), runs = path.join(data, 'runs'); fs.mkdirSync(runs);
const LOOKS = { sq1: 'notionists', sq2: 'avataaars', sq3: 'lorelei' }; // the three whose art loads late
const back = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10), doneOn = (i) => back(i >= 5565 ? (5999 - i) / 63 : 8 + (5565 - i) / 60); // about 435 finished in the last week
for (const id of ids) {
  const d = path.join(data, 'squiggles', id); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'squiggle.json'), JSON.stringify({ name: id === 'boss' ? 'Lead' : `Squiggle ${id.slice(2)}`, role: 'Demo', cwd: '~', every: 0, permissionMode: 'auto', ...(LOOKS[id] && { look: LOOKS[id] }), ...(id === 'boss' && { lead: true }) }));
  fs.writeFileSync(path.join(d, 'charter.md'), text(4000)); fs.writeFileSync(path.join(d, 'journal.md'), '');
  const n = id === 'boss' ? 300 : 150, evs = Array.from({ length: n }, (_, i) => ({ ts: Date.now() - (n - i) * 60e3, ...(i % 5 === 0 ? { k: 'user', from: 'owner', human: 'owner', text: text(300) } : i % 5 === 4 ? { k: 'end', status: 'done', note: 'ok' } : { k: 'say', text: text(900) }) }));
  fs.writeFileSync(path.join(runs, `${id}.jsonl`), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
}
fs.writeFileSync(path.join(data, 'goals.json'), JSON.stringify({ active: [{ id: 'site', title: 'Website', owner: 'boss', last_confirmed: day, merge: 'open' }], hold: [], todo: [], done: [] }));
const tasks = Array.from({ length: 6350 }, (_, i) => ({ id: `t${i + 1}`, title: text(190), status: i < 6000 ? 'done' : 'todo', created: i < 6000 ? doneOn(i) : day, confirmed: i < 6000 ? doneOn(i) : day, ...(i < 6000 && { finished: doneOn(i) }), goal: 'site', owner: ids[i % 27], by: 'boss', note: text(330), ...(i < 6000 && { ask: text(200), doneWhen: text(100) }) }));
fs.writeFileSync(path.join(data, 'tasks.json'), JSON.stringify({ last: 6350, tasks }, null, 2));
fs.writeFileSync(path.join(dir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); fs.writeFileSync(path.join(dir, 'tailscale'), "#!/bin/sh\necho '{}'\n", { mode: 0o755 });

const [port, slow, cport] = [await freePort(), await freePort(), await freePort()]; if ([port, slow].includes(4317)) throw new Error('refusing live port');
let streams = 0, free = 0, sent = 0, by = {}, flying = 0, lastByte = 0; // flying: requests in the air, the event stream aside
const turn = (n) => { const now = Date.now(); free = Math.max(free, now) + n / KBPS; return free - now; }; // one pipe for everything
proxy = http.createServer((q, s) => {
  const key = q.url.split('?')[0].replace(/squiggles\/[^/]+\/events/, 'squiggles/*/events'), o = by[key] ||= { n: 0, bytes: 0 }; o.n++; lastByte = Date.now();
  if (key === '/api/stream') { streams++; s.on('close', () => streams--); } else { flying++; s.on('close', () => { flying--; lastByte = Date.now(); }); }
  const r = http.request({ host: '127.0.0.1', port, path: q.url, method: q.method, headers: { ...q.headers, host: `127.0.0.1:${port}`, ...(q.headers.origin && { origin: `http://127.0.0.1:${port}` }), 'x-forwarded-for': '100.64.0.9' } }, async (a) => {
    try {
      await pause(LAG); s.writeHead(a.statusCode, a.headers); s.flushHeaders();
      for await (const c of a) for (let i = 0; i < c.length; i += 16384) { const p = c.subarray(i, i + 16384); if (s.destroyed) return; await pause(turn(p.length)); sent += p.length; if (key !== '/api/stream') lastByte = Date.now(); o.bytes += p.length; s.write(p); }
      s.end();
    } catch { s.destroy(); }
  });
  r.on('error', () => s.destroy()); s.on('close', () => r.destroy()); q.pipe(r);
}).listen(slow, '127.0.0.1');
if (done) await new Promise(() => {}); // stopped while setting up: start nothing more
server = spawn(process.execPath, ['server.mjs'], { cwd: app, stdio: 'ignore', env: { ...process.env, HOME: dir, SQUIGGLES_HOME: data, PORT: String(port), TAILSCALE_BIN: path.join(dir, 'tailscale'), PATH: `${dir}:${process.env.PATH}` } });
chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--use-mock-keychain', `--remote-debugging-port=${cport}`, `--user-data-dir=${path.join(dir, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
let bad = 0; const CODE = 'demo-code-not-real', THEIRS = 'sam-demo-not-real';
try {
  const direct = (u, b) => fetch(`http://127.0.0.1:${port}${u}`, b && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  for (let i = 0; !(await direct('/api/health').then(() => true, () => false)); i++) { if (i > 200) throw new Error('server not up'); await pause(100); }
  let tgt; for (let i = 0; i < 100 && !tgt; i++) { tgt = await fetch(`http://127.0.0.1:${cport}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); if (!tgt) await pause(200); }
  const ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let n = 0; const wait = new Map(), errors = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text); };
  const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; wait.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => { const { result: r } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r?.result?.value; };
  const shot = async (name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { result } = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(result.data, 'base64')); };
  const go = async (url) => { await cdp('Page.navigate', { url }); await pause(1500); };
  const post = (u, b) => ev(`fetch('${u}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(b))} }).then((r) => r.text())`);
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
  // The owner sets both passcodes on this Mac; Sam signs in through the slow link.
  await go(`http://127.0.0.1:${port}/api/health`);
  await post('/api/humans', { op: 'add', name: 'Sam' }); await post('/api/passcode', { op: 'set', code: CODE });
  const set = await post('/api/passcode', { op: 'person-set', human: 'sam', code: THEIRS, old: CODE });
  await cdp('Network.clearBrowserCookies'); await go(`http://127.0.0.1:${slow}/api/health`);
  const un = await post('/api/passcode', { op: 'unlock', code: THEIRS });
  const me = await ev("fetch('/api/passcode').then((r) => r.json()).then((p) => p.person || '')"); if (me !== 'sam') throw new Error(`signed in as "${me}", not sam: ${set} ${un}`);
  let e = 0; edits = setInterval(() => direct('/api/tasks', { op: 'edit', id: `t${6001 + (e++ % 300)}`, note: `edit ${e}` }).catch(() => {}), EVERY);
  const SEEN = `({ dms: document.querySelectorAll('#clist [data-sec="dms"] [data-ch]').length, lead: document.querySelectorAll('#cw-boss .msgs .m').length, tiles: document.querySelectorAll('#stage svg').length, notes: typeof B === 'undefined' ? 0 : B.tasks.filter((t) => t.status !== 'done').length })`;
  for (const [name, view, full] of [['Direct messages', 'chat', (s) => s.dms >= 26], ['Lead tab', 'lead', (s) => s.lead >= 60], ['Room', 'room', (s) => s.tiles >= 20]]) {
    await cdp('Page.navigate', { url: 'about:blank' }); await cdp('Network.clearBrowserCache'); await pause(1000); by = {}; sent = 0;
    const t0 = Date.now(); let at = 0, board = 0, first = 0, what, s; cdp('Page.navigate', { url: `http://127.0.0.1:${slow}/?view=${view}` });
    while (Date.now() - t0 < SECS * 1000) {
      await pause(250); await ev("document.body?.classList.contains('locked') && typeof S !== 'undefined' && document.querySelector('#joinBtn').click()");
      s = await ev(SEEN).catch(() => null); if (s && !at && full(s)) { at = Date.now() - t0; await shot(`${view}-filled`); } if (s && !board && s.notes >= 340) board = Date.now() - t0;
      if (at && board && !first && !flying && Date.now() - lastByte > QUIET) { first = sent; what = structuredClone(by); if (QUICK) break; }
    }
    await shot(`${view}-end`); const art = Object.entries(what || {}).reduce((a, [k, v]) => a + (k.startsWith('/ui/gen/') ? v.bytes : 0), 0), ok = at && board && first && first - art <= LIMIT; if (!ok) bad++;
    if (await ev("!!document.querySelector('#dask.on')")) { bad++; console.log('FAIL the room has a passcode, and still asked for one to be set'); }
    const sec = (ms) => (ms ? `${(ms / 1000).toFixed(1)}s` : 'never');
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: filled ${sec(at)}, open notes ${sec(board)}, first load ${first ? `${Math.round((first - art) / 1e3)} KB${art ? ` and ${Math.round(art / 1e3)} KB of characters' drawings` : ''}` : 'never done'} (limit ${LIMIT / 1e3}), ${(sent / 1e6).toFixed(2)} MB in ${Math.round((Date.now() - t0) / 1000)}s at ${KBPS} KB/s; at the end ${JSON.stringify(s)}`);
    console.log('     ' + Object.entries(what || by).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 12).map(([k, v]) => `${k} x${v.n} ${Math.round(v.bytes / 1e3)} KB`).join(', '));
  }
  if (!QUICK) {
  // What the page leaves out of the first load still comes when it's needed.
  const until = async (what, expr) => { let v; for (let i = 0; i < 60; i++) { v = await ev(expr).catch((e) => e.message); if (v === true) break; await pause(250); } if (v !== true) bad++; console.log(`${v === true ? 'ok  ' : 'FAIL'} ${what}${v === true ? '' : `: ${JSON.stringify(v)}`}`); };
  await until('drawings on screen replace their stand-ins', "[...document.querySelectorAll('#stage svg[data-late]')].every((e) => e.getBoundingClientRect().top >= innerHeight)");
  await ev("document.querySelector('#stage svg[data-late]')?.scrollIntoView(), true"); await until('the rest once scrolled to', "document.querySelectorAll('#stage svg[data-late]').length === 0");
  await ev("openSheet(S.order[1])"); await until("a squiggle's sheet opens with its whole charter", "document.querySelector('#sheet').classList.contains('on') && !S.sq[S.order[1]].cut && [...document.querySelectorAll('#sheetBody textarea')].some((t) => t.value === S.sq[S.order[1]].charter)"); await shot('sheet');
  const open = async (v) => { await go(`http://127.0.0.1:${slow}/?view=${v}`); await until(`${v} opens`, "(() => { if (document.body.classList.contains('locked')) document.querySelector('#joinBtn').click(); return typeof S !== 'undefined' && S.order.length > 0 && !document.body.classList.contains('locked'); })()"); };
  // A chat window: history when opened, kept through minimise; the 1:1; Settings' characters; a search over whole charters.
  const some = "[...document.querySelectorAll('.cw .msgs')].some((m) => m.clientHeight && m.querySelectorAll('.m').length >= 20)";
  await open('room'); await ev("openChat(S.order[2])"); await until('a chat opens with its history', some); await shot('chat');
  await ev("document.querySelector('.cw [data-a=min]').click()"); await ev("openChat(S.order[2])"); await until('minimised and opened again, it still has it', some);
  await ev("setView('one', S.order[3])"); await until('the 1:1 opens with its history', some); await shot('one');
  await ev("setView('settings')"); await until('Settings shows the drawn characters', "!!document.querySelector('#setRoom') && !document.querySelector('#v-settings svg[data-late]') && ['avataaars', 'notionists', 'lorelei'].every((g) => hasGen(g))"); await shot('settings');
  await open('team'); await ev("(() => { const s = S.sq[S.order[4]], q = document.querySelector('#teamq'); return api('/squiggles').then((l) => { q.value = l.find((x) => x.id === s.id).charter.trim().slice(-30); q.dispatchEvent(new Event('input')); }); })()"); await until('Team search finds words from the end of a charter', "document.querySelector('#teamList').textContent.includes(S.sq[S.order[4]].name) && !S.sq[S.order[4]].cut"); await shot('team');
  for (const w of [1440, 390]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: w < 500 });
    await open('lead'); await until(`${w}px: Lead chat fills`, "(() => { const b = document.querySelector('#cw-boss .msgs'); return b.querySelectorAll('.m').length >= 60 && b.clientHeight > 0 && b.lastH === b.clientHeight; })()");
    await ev("(() => { const b = document.querySelector('#cw-boss .msgs'); window.was = b.querySelectorAll('.m').length; b.scrollTop = 200; })()"); await until(`${w}px: scrolling up brings the older messages and keeps the place`, "(() => { const b = document.querySelector('#cw-boss .msgs'); return (b.querySelectorAll('.m').length > window.was && b.scrollTop > 1000 && b.pinned === false) || [b.querySelectorAll('.m').length, window.was, b.scrollTop, b.pinned]; })()"); await shot(`lead-older-${w}`);
    await open('room'); await pause(4000); await shot(`room-${w}`); await open('tasks'); await pause(4000); await shot(`tasks-${w}`);
  }
  await pause(1000); if (streams !== 1) bad++; console.log(`${streams === 1 ? 'ok  ' : 'FAIL'} pages left behind let go of their event stream (${streams} open)`);
  }
  if (errors.length) { bad++; console.log('FAIL page errors:', [...new Set(errors)].slice(0, 5).join('\n')); }
  ws.close();
} finally {
  await cleanUp();
}
process.exit(bad ? 1 : 0);
