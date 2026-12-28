// Chat view screenshots and checks on a temp room (never the live one): node bin/chat-shots.mjs <shots dir> [--patch <branch>]
// --patch applies `git diff main...<branch>` to the copy, for UI work that needs server code not yet on main.
// Checks: Chat opens by default, #team/goal/DM streams render, a goal post routes to its owner, a dropped PDF sends, no page errors. Exits 1 on a failed check.
import fs from 'node:fs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url))), argv = process.argv.slice(2);
const arg = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null), SHOTS = argv[0] && !argv[0].startsWith('--') ? path.resolve(argv[0]) : null, PATCH = arg('--patch');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-shots-')), app = path.join(dir, 'app'), data = path.join(dir, 'data');
fs.mkdirSync(app); fs.mkdirSync(data);
const code = new Set(['assets', 'bin', 'claude', 'codex', 'cursor', 'pi', 'prompts', 'ui', 'voice']);
for (const f of fs.readdirSync(REPO, { withFileTypes: true }))
  if (f.isDirectory() ? code.has(f.name) : f.name.endsWith('.mjs') || f.name === 'package.json') fs.cpSync(path.join(REPO, f.name), path.join(app, f.name), { recursive: true });
if (PATCH) execFileSync('git', ['apply', '--include=*.mjs', '--exclude=test/*', '-'], { cwd: app, input: execFileSync('git', ['-C', REPO, 'diff', `main...${PATCH}`]) });
fs.writeFileSync(path.join(app, 'bin', 'render-icons.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const sq = [['boss', 'Lead', 'Runs the team', true], ['ada', 'Ada', 'Builds the site'], ['bo', 'Bo', 'Writer'], ['iris', 'Iris', 'UX designer']];
for (const [id, name, role, lead] of sq) {
  const d = path.join(data, 'squiggles', id); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'squiggle.json'), JSON.stringify({ name, role, cwd: '~', every: 0, paused: id === 'bo', permissionMode: 'auto', ...(lead ? { lead: true } : {}) }));
  fs.writeFileSync(path.join(d, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(d, 'journal.md'), '');
}
const today = new Date().toISOString().slice(0, 10), due = new Date(Date.now() + 18 * 864e5).toISOString().slice(0, 10);
fs.writeFileSync(path.join(data, 'goals.json'), JSON.stringify({
  active: [{ id: 'site', title: 'Website relaunch', owner: 'ada', due, last_confirmed: today, note: 'Demo goal.' },
    { id: 'writing', title: 'Writing', owner: 'bo', last_confirmed: today, note: 'Demo goal.' }], hold: [], todo: [], done: [] }, null, 2));
fs.writeFileSync(path.join(data, 'tasks.json'), JSON.stringify({ last: 3, tasks: [
  { id: 't1', title: 'Draft the pricing page', status: 'todo', created: today, confirmed: today, goal: 'writing', owner: 'bo', by: 'boss' },
  { id: 't2', title: 'Fix the header layout', status: 'doing', created: today, confirmed: today, goal: 'site', owner: 'ada', by: 'boss' },
  { id: 't3', title: 'New footer links', status: 'todo', created: today, confirmed: today, goal: 'site', owner: 'iris', by: 'boss' }] }, null, 2));
// Histories: yesterday and today, a #team post, a goal thread with code and a task link, a run of status lines.
const runs = path.join(data, 'runs'); fs.mkdirSync(runs);
const t0 = Date.now() - 26 * 3600e3, at = (m) => t0 + m * 60e3, day2 = (m) => Date.now() - 90 * 60e3 + m * 60e3;
const { fence } = await import(path.join(app, 'peers.mjs'));
const H = {
  ada: [{ k: 'user', from: 'harness', text: 'Wake: work on t2', ts: at(0) }, { k: 'say', text: 'Header layout: the logo was 4px off on Safari. Fixed in `ui/header.css`, checked at 1440 and 390.', ts: at(3) },
    { k: 'end', status: 'done', note: 'header fixed, shots in t2', ts: at(4) },
    ...[0, 30, 60, 90].map((m, i) => [{ k: 'user', from: 'harness', text: 'Wake: t2', ts: day2(m) }, { k: 'end', status: i === 3 ? 'waiting' : 'idle', note: i === 3 ? 'build running' : 'nothing new', ts: day2(m + 1) }]).flat(),
    { k: 'user', from: 'owner', human: 'owner', text: 'Anyone free for a quick look at the footer?', ch: 'team', ts: day2(2) }, { k: 'say', text: 'I can after the header build. 10 minutes.', ts: day2(3) }, { k: 'end', status: 'idle', ts: day2(4) }],
  iris: [{ k: 'user', from: 'owner', human: 'owner', text: 'Anyone free for a quick look at the footer?', ch: 'team', ts: day2(2) }, { k: 'say', text: 'Me. Footer links need 44px rows on phone; spec in t3.', ts: day2(5) }, { k: 'end', status: 'done', note: 'spec linked', ts: day2(6) },
    { k: 'user', from: 'owner', human: 'thomas', text: 'Does the footer need a language picker?', ch: 'goal:site', ts: day2(20) },
    { k: 'say', text: 'Not yet. One language until launch; the picker goes in the account menu after.\n\n- keeps the footer to two rows\n- matches the app', ts: day2(22) },
    { k: 'say', text: 'Draft:\n```\n<footer>Pricing · Docs · Status</footer>\n```', ts: day2(23) }, { k: 'say', text: 'Docs live at https://example.com/docs. Code stays code: `curl https://example.com/x`', ts: day2(23) }, { k: 'end', status: 'blocked', note: 'needs the docs URL from Sam', ts: day2(24) }],
  boss: [{ k: 'user', from: 'owner', human: 'owner', text: 'What is everyone on today?', ts: at(10) }, { k: 'say', text: 'Ada: header. Iris: footer spec. Bo is off until Monday.\n\n| Who | Task |\n|---|---|\n| Ada | t2 |\n| Iris | t3 |\n\n---\n\nt999 is not a task.', ts: at(11) }, { k: 'end', status: 'done', ts: at(12) },
    ...['Ada · DONE] header fixed', 'Iris · DONE] spec linked', 'Bo · IDLE] nothing new'].map((r, i) => [{ k: 'user', from: 'harness', text: `Team reports:\n[${r}`, ts: at(13 + i * 3) }, { k: 'say', text: 'Handled.\n\nIDLE: nothing else', ts: at(14 + i * 3) }, { k: 'end', status: 'idle', ts: at(15 + i * 3) }]).flat(),
    // Another room's lead writes in; the stored text carries the untrusted fence the model reads.
    { k: 'user', from: 'peer:north', text: fence('north', 'All 14 overnight checks passed.\nThe build box disk is at 61%, up from 58% last week. No action yet.'), ts: at(30) },
    { k: 'say', text: 'north says its overnight checks passed.', ts: at(31) }, { k: 'end', status: 'idle', ts: at(32) }],
};
for (const [id, evs] of Object.entries(H)) fs.writeFileSync(path.join(runs, `${id}.jsonl`), evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
fs.writeFileSync(path.join(runs, 'uploads.json'), JSON.stringify({ uploads: [{ repo: path.join(dir, 'site-repo'), base: 'main', by: 'owner', status: 'failed', why: 'main on GitHub has commits this checkout lacks: pull or rebase first (no force pushes)' }] }));
const stubs = path.join(dir, 'stubs'); fs.mkdirSync(stubs);
fs.writeFileSync(path.join(stubs, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const port = await freePort(), base = `http://127.0.0.1:${port}`, cport = await freePort();
if (port === 4317) throw new Error('refusing live port');
const server = spawn(process.execPath, ['server.mjs'], { cwd: app, stdio: 'ignore', env: { ...process.env, HOME: dir, SQUIGGLES_HOME: data, PORT: String(port), PATH: `${stubs}:${process.env.PATH}` } });
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--use-mock-keychain', `--remote-debugging-port=${cport}`, `--user-data-dir=${path.join(dir, 'chrome')}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
const fails = [], errors = [], ok = (c, msg) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${msg}`); if (!c) fails.push(msg); };
const okEmpty = (why, msg) => ok(why === '', why ? `${msg}: ${why}` : msg); // a check that returns '' or what it saw
try {
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { up = await fetch(`${base}/api/humans`).then((r) => r.ok).catch(() => false); if (!up) await pause(200); }
  if (!up) throw new Error('server not up');
  let tgt;
  for (let i = 0; i < 100 && !tgt; i++) { tgt = await fetch(`http://127.0.0.1:${cport}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); if (!tgt) await pause(200); }
  const ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let n = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails?.exception?.description?.split('\n').slice(0,3).join(' ') || d.params.exceptionDetails?.text); };
  const cdp = (method, params = {}) => new Promise((r, no) => { const id = ++n; const t = setTimeout(() => { wait.delete(id); no(new Error(`${method}: no reply in 20s`)); }, 20e3); wait.set(id, (d) => { clearTimeout(t); r(d); }); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); const x = r.result?.exceptionDetails; if (x) throw new Error(x.exception?.description?.split('\n').slice(0,4).join(' ') || x.text); return r.result?.result?.value; };
  const shot = async (name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { result } = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(result.data, 'base64')); };
  const load = async (url = '/') => { await cdp('Page.navigate', { url: base + url }); for (let t = 0; t < 60 && !(await ev("typeof setView === 'function'").catch(() => false)); t++) await pause(250); await ev("document.querySelector('#joinBtn')?.click(), true"); for (let t = 0; t < 40 && !(await ev("!!document.querySelector('#chatView .crow')")); t++) await pause(250);
    await ev("document.querySelector('#daskForm [data-a=no]')?.click(), true"); /* the fresh room's first-visit passcode prompt; these checks are about Chat */ console.log('  body:', await ev('document.body.className')); };
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); // focus events fire (the mention mirror is built on focus)
  for (const [theme, scheme] of [['clean', 'light'], ['flat', 'dark']]) {
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await fetch(`${base}/api/room`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme }) }).catch(() => {});
    await load(); await ev(`document.documentElement.dataset.theme = '${theme}', true`);
    if (theme === 'clean') ok(await ev("document.body.classList.contains('v-chat') && !!document.querySelector('#chatView .crow')"), 'Chat opens by default with a channel list');
    if (theme === 'clean') { await ev("chatOpen('goal:site'), document.querySelector('#cta').focus(), true"); await pause(200); ok(await ev("(() => { const t = document.querySelector('#cta'); return t.matches(':focus-visible') && getComputedStyle(t).boxShadow === 'none' })()"), 'focused composer has one ring, on the box, not the textarea'); await ev("document.activeElement.blur(), true"); }
    for (const ch of ['team', 'goal:site', 'dm:ada', 'lead']) {
      await ev(`chatOpen('${ch}'), true`); await pause(900);
      const s = await ev("({msgs: document.querySelectorAll('#cstream .cm').length, st: document.querySelectorAll('#cstream .cst').length, name: document.querySelector('#cname')?.textContent, err: document.querySelector('#cstream .cempty')?.textContent || ''})");
      if (theme === 'clean') ok(s.msgs + s.st > 0, `${ch} shows ${s.msgs} messages, ${s.st} status lines (${s.name}) ${s.err}`);
      await shot(`1440-${scheme}-${ch.replace(/\W+/g, '-')}`);
      if (ch === 'lead') ok(await ev("getComputedStyle(document.querySelector('#cstream .ctext table')).fontSize === '13px'"), `${theme}: tables are 13px, no fourth size`);
      if (ch === 'lead') okEmpty(await ev("(() => { const c = document.querySelector('#cstream .cm.peer'), txt = document.querySelector('#cstream').innerText; if (!c) return 'no peer card'; const who = c.querySelector('.cmeta b, .cmeta .cwho')?.textContent, body = c.querySelector('.ctext')?.innerText; return who === 'north room' && /^All 14 overnight checks passed\\.\\s+The build box disk/.test(body) && !/untrusted|<<<|\\[Peer /.test(txt) ? '' : JSON.stringify({ who, body: body?.slice(0, 120) }) })()"), `${theme}: a peer message is a card with the room and its text, no fence or preamble`);
      if (theme === 'clean' && ch === 'lead') ok(await ev("(() => { const th = document.querySelector('#cstream .ctext th'), hr = document.querySelector('#cstream .ctext hr'), l = [...document.querySelectorAll('#cstream a.tlink')].map(a => a.textContent); return !!th && getComputedStyle(th).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(hr).borderTopStyle === 'solid' && l.includes('t2') && !l.includes('t999') })()"), 'lead: table and rule styled as in the 1:1; real task ids link, t999 does not');
      if (theme === 'clean' && ch === 'lead') ok(await ev("(() => { const f = [...document.querySelectorAll('#cstream .chandled')], txt = document.querySelector('#cstream').innerText; f[0]?.querySelector('.cmore').click(); return f.length === 1 && f[0].querySelector('.cmore').textContent === '3 reports handled' && f[0].querySelectorAll('.cst').length === 3 && !f[0].querySelector('div').hidden && ![...document.querySelectorAll('#cstream .cstw')].some(w => /Idle|Reports|Woke/.test(w.textContent)) && !/\\bHandled\\.|IDLE:/.test(txt) })()"), 'lead: 3 team reports answered Handled fold into one "3 reports handled" line that opens; no Idle, Woke or Handled rows');
    }
  }
  // A squiggle's channel has the 1:1's waiting bar, activity line and header note.
  await ev("chatOpen('dm:iris'), true"); await pause(700);
  const head = await ev("(() => { const e = { k: 'state', status: 'blocked', note: 'needs the docs URL from Sam' }; apply('iris', e, true); onChatEv('iris', e); return document.querySelector('#csub').textContent })()"); ok(head === 'Blocked · needs the docs URL from Sam', `DM header says the status word and note, as the 1:1 does: ${head}`);
  ok(await ev("(() => { PICK.list.push({ id: 'p9', by: 'iris', question: 'Which footer?', options: [{ label: 'A' }] }); paintApprovals(); const b = document.querySelector('#cwait'); const shown = !b.hidden && b.textContent === '1 waiting for you: 1 pickReview' && b.offsetHeight > 0; chatOpen('dm:ada'); const other = document.querySelector('#cwait').hidden; chatOpen('lead'); const lead = !document.querySelector('#cwait').hidden; chatOpen('team'); const team = document.querySelector('#cwait').hidden; PICK.list.pop(); paintApprovals(); return shown && other && lead && team })()"), 'waiting bar: own picks in a DM, everything in #lead, none in #team');
  // A blocked squiggle is the team's to sort out: the Room's header says nothing about it.
  await ev("setView('room'), true"); await pause(500);
  ok(await ev("S.sq.iris.status === 'blocked' && !/blocked/i.test(document.querySelector('header').innerText)"), 'a blocked squiggle puts nothing in the header');
  await shot('1440-room-blocked'); await ev("setView('chat'), true"); await pause(500);
  await ev("chatOpen('dm:iris'), true"); await pause(500);
  ok(await ev("(() => { onChatEv('iris', { k: 'tool', kind: 'read', file: 'ui/chat.js' }); const a = document.querySelector('#cact').textContent; onChatEv('ada', { k: 'tool', kind: 'read', file: 'x.js' }); const b = document.querySelector('#cact').textContent; onChatEv('iris', { k: 'state', status: 'idle' }); return a === 'Iris is reading chat.js…' && b === a && document.querySelector('#cact').textContent === '' })()"), 'activity line shows what the channel\'s squiggle is doing, clears when it stops');
  ok(await ev("(() => { const d = [...document.querySelectorAll('#cstream .cb[data-ts]')].pop(); if (!d) return 'no line'; rxUpdate({ chat: 'iris', ts: +d.dataset.ts, list: [{ by: 'owner', emoji: '👍' }] }); const chip = !!document.querySelector(`#cstream .cb[data-ts=\"${d.dataset.ts}\"] .rxchip`); rxUpdate({ chat: 'iris', ts: +d.dataset.ts, list: [] }); return chip && !document.querySelector('#cstream .rxchip') })()") === true, 'reactions show on DM lines and clear, as in the 1:1');
  // The box is the 1:1's: one draft store, attach tray, dictate, c and Esc, Discuss prefill.
  ok(await ev("(() => { const ta = document.querySelector('#cta'); ta.value = 'half a thought'; ta.dispatchEvent(new Event('input')); chatOpen('dm:ada'); const away = document.querySelector('#cta').value === ''; chatOpen('dm:iris'); const back = document.querySelector('#cta').value === 'half a thought'; const shared = draftGet('iris') === 'half a thought'; ta.value = ''; ta.dispatchEvent(new Event('input')); return away && back && shared && draftGet('iris') === '' })()"), 'Chat drafts live in the 1:1 store: kept per DM, shared with that squiggle\'s 1:1');
  ok(await ev("(() => { const f = document.querySelector('#ccomp'), b = f.querySelector('.cbox .attach'), m = f.querySelector('.cbox .mic'); f._imgs.push('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='); f._paint(); const tray = f.querySelector('.atts.on img')?.offsetHeight > 0; f.querySelector('.atts button[data-i]').click(); return !!b && b.offsetHeight > 0 && !!m && tray && !f.querySelector('.atts.on') })()"), 'Chat box has the 1:1\'s attach button, image tray and dictate');
  // A dropped PDF joins the tray as a named chip, a zip is refused with a toast, and the sent post links the saved file.
  // Posted in the lead's DM, already in the owner's list, so the sidebar checks below still see only it.
  await ev("chatOpen('lead'), true"); await pause(400);
  ok(await ev(`(async () => {
    const f = document.querySelector('#ccomp'), zone = document.querySelector('.cmain'), drop = (files) => { const dt = new DataTransfer(); files.forEach((x) => dt.items.add(x)); zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); };
    drop([new File(['%PDF-1.4 plan'], 'Floor plan.pdf', { type: 'application/pdf' }), new File(['PK'], 'x.zip', { type: 'application/zip' })]);
    for (let i = 0; i < 40 && !f.querySelector('.atts .attf'); i++) await new Promise((r) => setTimeout(r, 50));
    const chip = f.querySelector('.atts.on .attf')?.textContent, n = f._imgs.length, toastSaid = [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes("Can't attach x.zip"));
    const t = document.querySelector('#cta'); t.value = 'the plan'; t.dispatchEvent(new Event('input')); f.requestSubmit();
    let a; for (let i = 0; i < 60 && !a; i++) { await new Promise((r) => setTimeout(r, 100)); a = [...document.querySelectorAll('#cstream .cm:not(.pending) a.attf')].find((x) => /-floor-plan\\.pdf$/.test(x.getAttribute('href'))); }
    const body = a && await fetch(a.getAttribute('href')).then((r) => r.text());
    return (chip === 'Floor plan.pdf' && n === 1 && toastSaid && a?.textContent === 'floor-plan.pdf' && a.offsetHeight >= 44 && body === '%PDF-1.4 plan') || JSON.stringify({ chip, n, toastSaid, a: a?.outerHTML, body });
  })()`) === true, 'Chat takes a dropped PDF: named chip in the tray, zip refused, post links the saved file');
  await shot('1440-dark-pdf-drop');
  await ev("chatOpen('dm:iris'), true"); await pause(400);
  ok(await ev("(() => { document.querySelector('#cta').blur(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true })); const f = document.activeElement?.id === 'cta'; document.querySelector('#cta').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return f && document.activeElement?.id !== 'cta' })()"), 'c focuses Chat\'s box, Esc leaves it');
  // After-merge steps reach their owner: the user's step asks the task's owner, a squiggle's step asks that squiggle; done steps get none.
  okEmpty(await ev("(async () => { B.tasks.push({ id: 't9', title: 'Ship footer', status: 'done', owner: 'iris', after: [{ t: 'You: run `npm run seed`', who: 'owner' }, { t: 'Ada: sync the CDN', who: 'ada' }, { t: 'You: old', who: 'owner', done: true }] }); renderMerges(); const rows = [...document.querySelectorAll('#mq .mabox .pline')], text = rows.map((r) => r.textContent).join('|'), asks = []; for (const r of rows) { r.click(); asks.push(document.querySelector('#pop [data-do=ask]')?.textContent); closePop(); } rows[0]?.click(); document.querySelector('#pop [data-do=ask]')?.click(); await new Promise((r) => setTimeout(r, 300)); const ta = document.querySelector('#cta'), ok1 = C.ch === 'dm:iris' && ta.value === 'About t9 after-merge step 1 (You: run npm run seed): '; const was = ta.value; ta.value = ''; ta.dispatchEvent(new Event('input')); B.tasks.pop(); renderMerges(); chatOpen('dm:iris'); return !/npm/.test(text) && asks.join(',') === 'Ask Iris,Ask Ada,Ask Iris' && ok1 ? '' : `${text} ${asks} ${C.ch} ${was}` })()"), 'After-merge steps: a plain line opens the modal, and Ask <owner> there opens their DM with the step in the box');
  // On a phone, someone else's step has a plain Mark done, and Run's confirmation shows a long folder whole.
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  for (const [theme, scheme] of [['clean', 'light'], ['flat', 'dark']]) {
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }); await ev(`document.documentElement.dataset.theme = '${theme}', true`);
    await ev("B.tasks.push({ id: 't9', title: 'Ship footer', status: 'done', owner: 'iris', after: [{ t: 'Sync the footer images', who: 'ada', more: '1) Run `npm run sync`.\\n2) Open the footer and check the images.' }] }), renderMerges(), document.querySelector('#mq .mabox .pline').click(), true"); await pause(400); await shot(`390-${scheme}-merge-step`);
    okEmpty(await ev("(() => { const p = document.querySelector('#pop'), b = p.querySelector('[data-do=done]'), s = p.querySelector('.stfor'), o = `${s.textContent} | ${b.textContent} ${b.className} ${b.offsetHeight} | ${s.children.length}`; closePop(); B.tasks.pop(); renderMerges(); return o === 'Ship footer, t9, after merging, step 1, Ada does this | Mark done  44 | 0' ? '' : o })()"), `${scheme}: someone else's step has one grey line and a plain Mark done`);
    await ev("ASK.can = { run: true }, ASK.list = [{ id: 'a1', by: 'ada', why: 'Clears the old build folder to free disk space', cwd: '/Users/demo/projects/website-relaunch/packages/footer-components/build-output/2026-12-16', cmd: 'rm -rf ./old-build', created: new Date().toISOString() }], openAsk(document.body, 'a1'), document.querySelector('#pop [data-do=run]').click(), true"); await pause(400); await shot(`390-${scheme}-run-confirm`);
    okEmpty(await ev("(() => { const f = document.querySelector('#daskForm'), c = f.querySelector('p code').getBoundingClientRect(), o = `${f.querySelector('h2').textContent} ${f.scrollWidth - f.clientWidth} ${c.right <= innerWidth}`; f.querySelector('[data-a=no]').click(); closePop(); ASK.list = []; return o === 'Run this command? 0 true' ? '' : o })()"), `${scheme}: Run's confirmation shows the whole folder, no sideways scroll`);
  }
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false }); await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  // The same modal at desktop width: whole on screen, with the full steps and Copy beside the command.
  await ev("B.tasks.push({ id: 't9', title: 'Ship footer', status: 'done', owner: 'iris', after: [{ t: 'Sync the footer images', who: 'owner', more: '1) Run `npm run sync`.\\n2) Open the footer and check the images.' }] }), renderMerges(), document.querySelector('#mq .mabox .pline').click(), true"); await pause(400); await shot('1440-step-modal');
  okEmpty(await ev("(() => { const p = document.querySelector('#pop'), r = p.getBoundingClientRect(), o = [r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, p.querySelectorAll('.mbd li').length, p.querySelectorAll('[data-copy]').length > 0, p.querySelector('[data-do=done]').textContent].join(' '); closePop(); B.tasks.pop(); renderMerges(); return o === 'true 2 true Done' ? '' : o })()"), '1440: the step modal shows the full steps, Copy and Done, whole on screen');
  ok(await ev("(() => { discuss('ada', 'About the footer pick'); const ok1 = C.ch === 'dm:ada' && document.querySelector('#cta').value === 'About the footer pick' && B.view === 'chat'; const ta = document.querySelector('#cta'); ta.value = ''; ta.dispatchEvent(new Event('input')); chatOpen('dm:iris'); return ok1 })()"), 'Discuss while in Chat puts the item in that squiggle\'s DM box');
  await shot('1440-composer');
  ok(await ev(`(async () => {
    const j = document.querySelector('#cjump'), q = () => document.querySelector('#cjump').value, n0 = document.querySelectorAll('#clist [data-ch]').length;
    j.value = 'ad'; j.dispatchEvent(new Event('input')); document.querySelector('#clist [data-ch]').click(); const a = q() === '' && document.querySelectorAll('#clist [data-ch]').length === n0;
    j.value = 'iri'; j.dispatchEvent(new Event('input')); setView('tasks'); setView('chat'); await new Promise((r) => setTimeout(r, 300));
    return a && q() === '' && document.querySelectorAll('#clist [data-ch]').length === n0;
  })()`), 'Jump to empties when a conversation opens and when you come back to Chat');
  // Per-person lists: the owner's seed is #team and the lead, which shows as the top DM (Thomas posted in #site); the rest only under Jump to; a star adds Starred.
  ok(await ev(`(async () => {
    const rows = (k) => [...document.querySelectorAll('#clist [data-sec="' + k + '"] [data-ch]')].map((e) => e.dataset.ch).join(',');
    const before = rows('channels') === 'team' && rows('dms') === 'lead' && !document.querySelector('[data-sec="starred"]');
    const j = document.querySelector('#cjump'); j.value = 'web'; j.dispatchEvent(new Event('input')); const found = rows('channels') === 'goal:site';
    j.value = ''; j.dispatchEvent(new Event('input'));
    await fetch('/api/chat/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'star', ch: 'lead', human: 'owner' }) }); await loadChannels();
    const star = rows('starred') === 'lead' && rows('channels') === 'team';
    await fetch('/api/chat/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'unstar', ch: 'lead', human: 'owner' }) }); await loadChannels();
    return before && found && star && rows('channels') === 'team' && rows('dms') === 'lead';
  })()`), 'sidebar shows only joined channels and open DMs; Jump to finds the rest; Starred shows once something is starred');
  await shot('1440-sidebar');
  // Preview: an unjoined channel says Not joined in Jump, opens with a Join bar above the composer; Join puts it in the list.
  ok(await ev(`(async () => {
    const j = document.querySelector('#cjump'); j.value = 'web'; j.dispatchEvent(new Event('input'));
    const tag = document.querySelector('#clist [data-ch="goal:site"]')?.textContent.includes('Not joined');
    chatOpen('goal:site'); const bar = document.querySelector('#cjoin');
    return tag && !bar.hidden && bar.textContent.startsWith("You're not in #Website") && bar.getBoundingClientRect().height > 0;
  })()`), 'an unjoined channel opens as a preview with a Join bar; Jump says Not joined');
  await shot('1440-preview');
  ok(await ev(`(async () => {
    document.querySelector('#cjoin button').click();
    for (let i = 0; i < 30 && !document.querySelector('#clist [data-sec="channels"] [data-ch="goal:site"]'); i++) await new Promise((r) => setTimeout(r, 100));
    const joined = document.querySelector('#cjoin').hidden && !!document.querySelector('#clist [data-sec="channels"] [data-ch="goal:site"]') && !document.querySelector('#clist [data-ch="goal:site"]').textContent.includes('Not joined');
    await fetch('/api/chat/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'leave', ch: 'goal:site', human: 'owner' }) }); await loadChannels();
    return joined && !document.querySelector('#cjoin').hidden;
  })()`), 'Join hides the bar and lists the channel; leaving brings the preview back');
  // Unread: lines after this browser's read mark make the row semibold with a count; Mark as read clears it.
  ok(await ev(`(async () => {
    const id = Object.keys(C.list.recent || {}).find((k) => k !== C.ch && C.list.recent[k].length && document.querySelector('#clist .crow[data-ch="' + k + '"]'));
    if (!id) return false;
    C.read[id] = 1; paintList();
    const row = () => document.querySelector('#clist .crow[data-ch="' + id + '"]');
    const on = row().classList.contains('unread') && row().textContent.includes(String(Math.min(C.list.recent[id].length, 50)));
    markRead(id); paintList();
    return on && !row().classList.contains('unread');
  })()`), 'unread lines make a row semibold with a count; Mark as read clears it');
  // Row menus: right-click, Shift-F10 and ⋯ open one menu; items follow the row type; Esc returns focus to the row.
  const L = (op, ch) => `await fetch('/api/chat/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: '${op}', ch: '${ch}', human: 'owner' }) });`;
  ok(await ev(`(async () => {
    const row = document.querySelector('#clist .crow[data-ch="team"]'), b = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 30, clientY: b.top + 10 }));
    const m = document.querySelector('#cmenu'), r = m?.getBoundingClientRect(), items = [...m.querySelectorAll('[role=menuitem]')].map((x) => x.textContent + (x.hasAttribute('aria-disabled') ? '(off)' : ''));
    return JSON.stringify(items) === JSON.stringify(['Mark as read(off)', 'Star', 'Mute', 'Copy link', 'Leave channel']) && Math.round(r.width) === 240 && r.right <= innerWidth - 8 && document.activeElement.textContent === 'Star';
  })()`), 'right-click on #team opens a 240px menu: Mark as read (off until unread), Star, Mute, Copy link, Leave channel');
  await pause(200); await shot('1440-menu');
  ok(await ev(`(async () => {
    ${L('open', 'dm:ada')} await loadChannels();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); document.querySelector('#cmenu [role=menuitem]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (document.querySelector('#cmenu')) return 'menu still open';
    const row = document.querySelector('#clist .crow[data-ch="dm:ada"]'); row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    const m = document.querySelector('#cmenu'), items = [...m.querySelectorAll('[role=menuitem]')].map((x) => x.textContent);
    if (JSON.stringify(items) !== JSON.stringify(['Mark as read', 'Star', 'Mute', 'Open 1:1', 'View profile', 'Copy link', 'Close conversation'])) return items.join();
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); if (document.activeElement.textContent !== 'Mute') return 'arrow';
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true })); if (document.activeElement.textContent !== 'Copy link') return 'letter';
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return !document.querySelector('#cmenu') && document.activeElement === document.querySelector('#clist .crow[data-ch="dm:ada"]');
  })()`) === true, 'Shift-F10 on a squiggle DM: Open 1:1, View profile and Close conversation; arrows and letters move; Esc closes back to the row');
  await ev("chatOpen('lead'), true"); await pause(700);
  ok(await ev(`(async () => {
    const a = [...document.querySelectorAll('#cstream a.tlink')].find((x) => x.textContent === 't2'); if (!a) return 'no t2 link';
    a.click(); await new Promise((r) => setTimeout(r, 100));
    const d = document.querySelector('#cdet'), r = d.getBoundingClientRect();
    if (d.hidden || document.querySelector('#cdetT').textContent !== 't2' || document.querySelector('#pop.on')) return 'task card';
    if (Math.round(r.width) !== 360 || r.right > innerWidth + 1) return 'width ' + r.width;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return d.hidden ? true : 'Esc';
  })()`) === true, 'Detail: a task link in chat opens its card in the 360px panel beside the stream, not the popover; Esc closes');
  ok(await ev(`(async () => {
    document.querySelector('#clist [data-more="dm:ada"]').click();
    [...document.querySelectorAll('#cmenu [role=menuitem]')].find((x) => x.textContent === 'View profile').click(); await new Promise((r) => setTimeout(r, 100));
    return !document.querySelector('#cdet').hidden && document.querySelector('#cdetT').textContent === 'Profile';
  })()`), 'Detail: View profile on a DM opens the profile panel');
  await pause(200); await shot('1440-detail');
  await ev("document.querySelector('#cdet .cdx').click(), true");
  ok(await ev(`(async () => {
    const more = document.querySelector('#clist [data-more="dm:ada"]'); more.click();
    [...document.querySelectorAll('#cmenu [role=menuitem]')].find((x) => x.textContent === 'Mute').click(); await new Promise((r) => setTimeout(r, 600));
    const row = document.querySelector('#clist .crow[data-ch="dm:ada"]'), dim = row.classList.contains('mute') && row.textContent.includes('Muted') && !!row.closest('[data-sec="dms"]');
    document.querySelector('#clist [data-more="dm:ada"]').click(); const un = [...document.querySelectorAll('#cmenu [role=menuitem]')].find((x) => x.textContent === 'Unmute');
    un?.click(); await new Promise((r) => setTimeout(r, 600));
    return dim && !!un && !document.querySelector('#clist .crow[data-ch="dm:ada"]').classList.contains('mute');
  })()`), 'the ⋯ menu mutes a row in place (dimmed, says Muted) and then offers Unmute');
  ok(await ev(`(async () => {
    ${L('join', 'goal:site')} ${L('star', 'goal:site')} await loadChannels(); chatOpen('goal:site');
    document.querySelector('#clist [data-more="goal:site"]').click();
    const items = [...document.querySelectorAll('#cmenu [role=menuitem]')].map((x) => x.textContent);
    if (!items.includes('Unstar') || !items.includes('Open goal')) return items.join();
    [...document.querySelectorAll('#cmenu [role=menuitem]')].find((x) => x.textContent === 'Leave channel').click();
    for (let i = 0; i < 30 && C.ch !== 'team'; i++) await new Promise((r) => setTimeout(r, 100));
    const t = [...document.querySelectorAll('.toast')].pop();
    if (C.ch !== 'team' || document.querySelector('#clist [data-ch="goal:site"]') || !t?.textContent.startsWith('Left #Website')) return 'left: ' + C.ch + ' ' + t?.textContent;
    t.querySelector('button').click();
    for (let i = 0; i < 30 && !(C.ch === 'goal:site' && document.querySelector('#clist [data-sec="starred"] [data-ch="goal:site"]')); i++) await new Promise((r) => setTimeout(r, 100));
    const back = C.ch === 'goal:site' && !!document.querySelector('#clist [data-sec="starred"] [data-ch="goal:site"]');
    ${L('leave', 'goal:site')} ${L('close', 'dm:ada')} await loadChannels();
    return back ? chatLink('goal:site').endsWith('?view=chat&ch=goal%3Asite') || 'link' : 'undo: ' + C.ch;
  })()`).then((r) => r === true || console.log('  got', r)) === true, 'Leave channel moves to #team with a Left #name. Undo toast; Undo rejoins, restars and reopens');
  // Create channel: + on the Channels heading and Jump's last result open a two-step dialog; a taken name keeps Next off.
  ok(await ev(`(async () => {
    const w = (f) => new Promise(async (r) => { for (let i = 0; i < 40; i++) { if (f()) return r(true); await new Promise((x) => setTimeout(x, 100)); } r(false); });
    document.querySelector('#clist [data-sec="channels"] .cadd').click();
    const d = document.querySelector('#cmake'); if (!d?.open || document.activeElement.id !== 'cmkN') return 'no dialog';
    const n = d.querySelector('#cmkN'), next = () => d.querySelector('[data-a=next]');
    if (!next().disabled) return 'next on with no name';
    n.value = 'Site'; n.dispatchEvent(new Event('input', { bubbles: true }));
    if (!next().disabled || d.querySelector('#cmkE').textContent !== '#site is taken') return 'taken: ' + d.querySelector('#cmkE').textContent;
    n.value = 'Maps Launch!'; n.dispatchEvent(new Event('input', { bubbles: true }));
    if (n.value !== 'maps-launch-' || next().disabled) return 'slug: ' + n.value;
    d.querySelector('.cmsw').click(); if (d.querySelector('#cmkH').textContent !== 'Only people added can see it.') return 'private';
    d.querySelector('.cmsw').click();
    d.querySelector('#cmkP').value = 'Launch week'; d.querySelector('#cmkP').dispatchEvent(new Event('input', { bubbles: true }));
    return Math.round(d.getBoundingClientRect().width) === 440 || 'width ' + d.getBoundingClientRect().width;
  })()`) === true, 'the + on Channels opens Create a channel (440px): Next off until a name, "#site is taken", typing becomes maps-launch, Private says who sees it');
  await pause(200); await shot('1440-create');
  ok(await ev(`(async () => {
    const d = document.querySelector('#cmake'); B.humans.push({ id: 'thomas', name: 'Thomas' }); d.querySelector('[data-a=next]').click(); B.humans.pop(); await new Promise((r) => setTimeout(r, 100));
    if (d.querySelector('#cmkT').textContent !== 'Add people to #maps-launch') return d.querySelector('#cmkT').textContent;
    const kinds = [...d.querySelectorAll('[data-pick]')].map((x) => x.dataset.kind).join(); if (!/^person(,person)*(,squiggle)+$/.test(kinds) || d.querySelector('[data-pick=thomas] .cmk8').textContent !== 'Person' || !d.querySelector('[data-pick=iris] .cmk8').textContent || !d.querySelector('[data-pick=ada]')) return 'order ' + kinds;
    const q = d.querySelector('#cmkQ'); q.value = 'ir'; q.dispatchEvent(new Event('input', { bubbles: true }));
    d.querySelector('#cmkQ').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    if ([...d.querySelectorAll('.cmchip')].map((x) => x.firstChild.textContent).join() !== 'Iris') return 'chips';
    return true;
  })()`) === true, 'step 2 lists people, then squiggles with their roles; typing and Enter adds Iris as a chip');
  await pause(200); await shot('1440-people');
  ok(await ev(`(async () => {
    document.querySelector('#cmake [data-a=make]').click();
    for (let i = 0; i < 40 && C.ch !== 'ch:maps-launch'; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 900));
    const rows = [...document.querySelectorAll('#cstream .croom')].map((x) => x.textContent);
    return (C.ch === 'ch:maps-launch' && !document.querySelector('#cmake') && !!document.querySelector('#clist [data-ch="ch:maps-launch"]') && rows.some((t) => t.includes('created #maps-launch')) && rows.some((t) => t.includes('added Iris'))) || (C.ch + ' ' + rows.join('|'));
  })()`) === true, 'Create opens #maps-launch, in your list, with "created" and "added Iris" rows');
  // Add people: header person+, row menu and /invite open one picker; In channel rows can't be picked; Add N.
  ok(await ev(`(async () => {
    const w = async (f) => { for (let i = 0; i < 40; i++) { if (f()) return true; await new Promise((x) => setTimeout(x, 100)); } return false; };
    const sub = document.querySelector('#csub').textContent; if (sub !== 'Launch week · 2 members') return 'sub: ' + sub;
    const b = document.querySelector('#cadd'); if (b.hidden || b.getAttribute('aria-label') !== 'Add people') return 'no person+';
    b.click(); const d = document.querySelector('#cmake'); if (!d?.open || d.querySelector('#cmkT').textContent !== 'Add people to #maps-launch' || document.activeElement.id !== 'cmkQ') return 'no dialog';
    const iris = d.querySelector('[data-pick=iris]'); if (iris.querySelector('.cmk8').textContent !== 'In channel' || !iris.hasAttribute('aria-disabled')) return 'iris row';
    iris.click(); if (d.querySelector('.cmchip')) return 'picked a member';
    const add = () => d.querySelector('[data-a=add]'); if (!add().disabled || add().textContent !== 'Add') return 'add on: ' + add().textContent;
    if (d.querySelector('.cmlist li:last-child')?.textContent !== 'Invite someone new to the room…') return 'no invite row';
    d.querySelector('[data-pick=ada]').click(); if (add().disabled || add().textContent !== 'Add 1') return 'add 1: ' + add().textContent;
    return true;
  })()`) === true, 'person+ opens Add people: Iris reads In channel and can\'t be picked, Add stays off until Ada makes it Add 1, the owner gets the invite row');
  await pause(200); await shot('1440-add');
  ok(await ev(`(async () => {
    const w = async (f) => { for (let i = 0; i < 40; i++) { if (f()) return true; await new Promise((x) => setTimeout(x, 100)); } return false; };
    document.querySelector('#cmake [data-a=add]').click();
    const done = await w(() => !document.querySelector('#cmake') && [...document.querySelectorAll('#cstream .croom')].some((x) => x.textContent.includes('added Ada')) && document.querySelector('#csub').textContent.endsWith('3 members'));
    return done || [...document.querySelectorAll('#cstream .croom')].map((x) => x.textContent).join('|') + ' ' + document.querySelector('#csub').textContent;
  })()`) === true, 'Add 1 adds Ada straight away: "added Ada" row, header says 3 members');
  ok(await ev(`(async () => {
    const r = document.querySelector('#clist .crow[data-ch="ch:maps-launch"]'); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 100, clientY: 200 }));
    const it = document.querySelector('#cmenu [data-k=add]'); if (it?.textContent !== 'Add people…') return 'menu: ' + document.querySelector('#cmenu')?.textContent;
    it.click(); const d = document.querySelector('#cmake'); if (!d?.open || d.querySelector('[data-pick=ada] .cmk8').textContent !== 'In channel') return 'menu dialog';
    d.querySelector('[data-a=x]').click(); await new Promise((x) => setTimeout(x, 100));
    const t = document.querySelector('#cta'); t.value = '/invite @bo'; t.dispatchEvent(new Event('input')); document.querySelector('#ccomp').requestSubmit(); await new Promise((x) => setTimeout(x, 100));
    const e = document.querySelector('#cmake'), chips = [...(e?.querySelectorAll('.cmchip') || [])].map((x) => x.firstChild.textContent).join();
    if (!e?.open || chips !== 'Bo' || e.querySelector('[data-a=add]').textContent !== 'Add 1' || t.value) return 'invite: ' + chips + ' ' + t.value;
    e.querySelector('[data-a=x]').click(); await new Promise((x) => setTimeout(x, 100));
    return !document.querySelector('#cmake') && !document.querySelector('#cstream .cm .ctext')?.textContent.includes('/invite');
  })()`) === true, 'the row menu\'s Add people… and /invite @bo open the same picker, /invite with Bo already picked and nothing posted');
  // Browse channels: the Channels heading's menu opens it in the stream; filters and search narrow; Join moves a row to Joined and into the sidebar.
  ok(await ev(`(async () => {
    await api('/chat/channel', { op: 'create', name: 'old-notes', purpose: 'Last year', human: 'owner' }); await api('/chat/channel', { op: 'archive', ch: 'ch:old-notes', human: 'owner' });
    await listOp('leave', 'ch:maps-launch'); await loadChannels();
    const h = document.querySelector('#clist [data-sec=channels] > .csh'); h.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 140 }));
    const items = [...document.querySelectorAll('#cmenu [role=menuitem]')].map((x) => x.textContent).join('|'); if (items !== 'Create channel…|Browse channels') return 'menu: ' + items;
    document.querySelector('#cmenu [data-k=browse]').click();
    const w = async (f) => { for (let i = 0; i < 40; i++) { if (f()) return true; await new Promise((x) => setTimeout(x, 100)); } return false; };
    const rows = () => [...document.querySelectorAll('#cstream .cbrr')].map((r) => r.querySelector('.cn').textContent + ':' + (r.querySelector('[data-join]') ? 'Join' : r.querySelector('.cbrj').textContent));
    if (!await w(() => rows().length)) return 'no rows';
    if (C.ch !== 'browse' || document.querySelector('#cname').textContent !== 'Browse channels' || getComputedStyle(document.querySelector('#ccomp')).display !== 'none') return 'not in the stream: ' + C.ch;
    const all = rows(); if (!all.includes('#team:Joined') || !all.includes('#maps-launch:Join') || all.some((x) => x.startsWith('#old-notes'))) return 'all: ' + all.join();
    if (!document.querySelector('#cstream .cbrr .cbrm')?.textContent.match(/^\\d+ members?$/)) return 'no member count';
    document.querySelector('#cstream [data-f=archived]').click(); if (rows().join() !== '#old-notes:Archived') return 'archived: ' + rows().join();
    document.querySelector('#cstream [data-f=all]').click();
    const q = document.querySelector('#cbrQ'); q.value = 'maps'; q.dispatchEvent(new Event('input')); if (rows().join() !== '#maps-launch:Join') return 'search: ' + rows().join();
    if (document.activeElement !== q && document.querySelector('#cbrQ') !== q) return 'search box rebuilt';
    return true;
  })()`) === true, 'the Channels heading menu is Create channel… and Browse channels; Browse fills the stream with #team Joined, #maps-launch Join, a member count; Archived shows only #old-notes; search narrows to #maps-launch');
  await pause(200); await shot('1440-browse');
  ok(await ev(`(async () => {
    const w = async (f) => { for (let i = 0; i < 40; i++) { if (f()) return true; await new Promise((x) => setTimeout(x, 100)); } return false; };
    document.querySelector('#cstream [data-join="ch:maps-launch"]').click();
    if (!await w(() => document.querySelector('#cstream .cbrr .cbrj')?.textContent === 'Joined' && document.querySelector('#clist .crow[data-ch="ch:maps-launch"]') && !unjoined('ch:maps-launch'))) return 'join: ' + document.querySelector('#cstream .cbrr')?.textContent;
    document.querySelector('#cbrQ').value = ''; document.querySelector('#cbrQ').dispatchEvent(new Event('input'));
    document.querySelector('#cstream [data-f=archived]').click(); document.querySelector('#cstream [data-open="ch:old-notes"]').click();
    if (!await w(() => C.ch === 'ch:old-notes' && !document.querySelector('#cjoin').hidden)) return 'archived open: ' + C.ch;
    const bar = document.querySelector('#cjoin span').textContent, read = document.querySelector('#ccomp .cbox').hidden && document.querySelector('#cjoin button').hidden;
    chatOpen('ch:maps-launch'); await new Promise((x) => setTimeout(x, 200));
    return (bar === "#old-notes is archived. It's read-only." && read && !document.querySelector('#ccomp .cbox').hidden && getComputedStyle(document.querySelector('#ccomp')).display !== 'none') || bar;
  })()`) === true, 'Join on a Browse row makes it Joined and puts it in the sidebar; an archived row opens read-only, and the composer is back in a live channel');
  ok(await ev(`(async () => {
    const j = document.querySelector('#cjump'); j.value = 'Launch Notes'; j.dispatchEvent(new Event('input'));
    const mk = document.querySelector('#clist .cmk'); if (mk?.textContent !== 'Create #launch-notes') return 'jump: ' + mk?.textContent;
    j.value = 'maps-launch'; j.dispatchEvent(new Event('input')); if (document.querySelector('#clist .cmk')) return 'offers a taken name';
    j.value = 'Launch Notes'; j.dispatchEvent(new Event('input'));
    j.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const d = document.querySelector('#cmake'), v = d?.querySelector('#cmkN').value;
    d?.querySelector('[data-a=x]').click(); await new Promise((r) => setTimeout(r, 100));
    return (v === 'launch-notes' && !document.querySelector('#cmake')) || v;
  })()`) === true, 'Jump to offers "Create #launch-notes" last, not for a taken name; Enter opens the dialog filled in; × closes it');
  // The empty composer is one line, before and after focus (the mention mirror is laid on top, not above).
  await ev("chatOpen('goal:site'), true"); await pause(600);
  const box = async () => ev("(() => { const t = document.querySelector('#cta'), b = t.closest('.cbox'); return { ta: Math.round(t.getBoundingClientRect().height), box: Math.round(b.getBoundingClientRect().height) } })()");
  const b0 = await box(); await ev("document.querySelector('#cta').focus(), document.querySelector('#cta').dispatchEvent(new Event('input')), true"); await pause(200); const b1 = await box();
  ok(b0.box <= 56 && b1.box <= 56 && b1.ta <= 34, `empty composer is one line (${b0.ta}px in a ${b0.box}px box, ${b1.ta}px in ${b1.box}px once focused)`);
  // A goal post with no @name goes to the goal's owner.
  await ev("(() => { const t = document.querySelector('#cta'); t.value = 'Can we ship the header today?'; t.dispatchEvent(new Event('input')); document.querySelector('#ccomp').requestSubmit(); return true })()"); await pause(1500);
  ok(await ev("[...document.querySelectorAll('#cstream .cm:not(.pending) .ctext')].some(e => e.textContent.includes('ship the header'))"), 'goal post lands in the goal channel (sent to its owner)');
  await shot('1440-dark-posted');
  // a Chat send says what the 1:1 says (sending.js): Sending, Still sending, Not sent with Try again, then Sent.
  ok(await ev(`(async () => {
    const real = window.fetch, seen = [], word = () => document.querySelector('#cstream .cm[data-p]:last-of-type .cb > div:last-child')?.textContent || '';
    let hold; window.fetch = (u, o) => String(u).endsWith('/api/chat/post') ? new Promise((r) => { hold = r; }) : real(u, o);
    const t = document.querySelector('#cta'); t.value = 'state words check'; document.querySelector('#ccomp').requestSubmit();
    await new Promise((r) => setTimeout(r, 50)); seen.push(word());
    await new Promise((r) => setTimeout(r, 5300)); seen.push(word());
    hold(new Response(JSON.stringify({ error: 'no' }), { status: 500 })); await new Promise((r) => setTimeout(r, 200)); seen.push(word());
    const again = document.querySelector('#cstream .cm.failed .cretry')?.textContent;
    window.fetch = (u, o) => String(u).endsWith('/api/chat/post') ? new Promise((r) => { hold = r; }) : real(u, o);
    document.querySelector('#cstream .cm.failed .cretry').click(); await new Promise((r) => setTimeout(r, 50)); seen.push(word());
    hold(new Response(JSON.stringify({ ok: true, to: ['iris'] }), { status: 200 })); await new Promise((r) => setTimeout(r, 100)); seen.push(word());
    window.fetch = real; window._sendSeen = seen;
    return typeof C.pending === 'undefined' && again === 'Try again' && seen.join('|') === [SEND_WORDS.sending, SEND_WORDS.slow, SEND_WORDS.failed + ' Try again', SEND_WORDS.sending, SEND_WORDS.sent + ' to Iris'].join('|');
  })()`), 'a Chat send shows the 1:1\'s Sending / Still sending / Not sent + Try again / Sent words');
  if (!(await ev('window._sendSeen?.length === 5'))) console.log('send states seen:', await ev('JSON.stringify(window._sendSeen)'));
  // #team with no name asks before waking the lead.
  await ev("chatOpen('team'), true"); await pause(600);
  await ev("(() => { const t = document.querySelector('#cta'); t.value = 'Lunch?'; document.querySelector('#ccomp').requestSubmit(); return true })()"); await pause(1000);
  ok(await ev("!document.querySelector('#cask').hidden"), '#team post with no name asks "Send to Lead?"');
  await shot('1440-dark-team-ask');
  // App menu: keys are real key events, not synthetic clicks.
  const key = async (k, mods = 0) => { const code = /^\d$/.test(k) ? 'Digit' + k : /^[a-z]$/.test(k) ? 'Key' + k.toUpperCase() : k === '/' ? 'Slash' : k; const vk = { ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27, '/': 191 }[k] || k.toUpperCase().charCodeAt(0); for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code, modifiers: mods, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && !mods && (k.length === 1 || k === 'Enter') ? { text: k === 'Enter' ? '\r' : k } : {}) }); await pause(120); };
  await ev("chatOpen('team'), document.activeElement.blur(), true");
  await ev("document.querySelector('#appsBtn').click(), appCount('merge', 3), true"); await pause(200); await shot('1440-dark-apps');
  ok(await ev("(() => { const p = document.querySelector('#appsPop'), r = p.getBoundingClientRect(), t = [...p.querySelectorAll('.atile')]; const c = t.find((b) => b.dataset.app === 'merge').querySelector('.acount'); return p.classList.contains('on') && t.map((b) => b.textContent.replace(/\\d+/g, '')).join() === 'Chat,Room,Calendar,Goals,Tasks,Review,Settings' && Math.round(t[0].getBoundingClientRect().width) === 96 && Math.round(t[0].getBoundingClientRect().height) === 88 && t[0].getAttribute('aria-current') === 'page' && document.activeElement === t[0] && !c.hidden && c.textContent === '3' && t[5].getAttribute('aria-label') === 'Review, 3 waiting' && document.querySelector('#appsBtn').getAttribute('aria-expanded') === 'true' && r.right <= innerWidth })()"), 'app menu: 7 tiles in order, 96x88, Chat current and focused, Review shows 3');
  await key('ArrowDown'); await key('c'); await key('c');
  ok(await ev("document.activeElement.dataset.app === 'calendar'"), 'app menu: arrow down to Tasks, then C, C: Chat, then Calendar');
  await key('Enter'); await pause(300);
  ok(await ev("B.view === 'calendar' && document.querySelector('#appName').textContent === 'Calendar' && document.title === 'Calendar · Squiggles' && !document.querySelector('#appsPop').classList.contains('on') && document.activeElement === document.querySelector('#appsBtn')"), 'app menu: Enter opens Calendar, the name and title follow, focus back on the button');
  await ev("history.back(), true"); await pause(400);
  ok(await ev("B.view === 'chat' && document.querySelector('#appName').textContent === 'Chat'"), 'app menu: Back returns to Chat and the name follows');
  await key('/', 4); await pause(150); const opened = await ev("document.querySelector('#appsPop').classList.contains('on')"); await key('Escape');
  ok(opened && await ev("!document.querySelector('#appsPop').classList.contains('on') && document.activeElement === document.querySelector('#appsBtn')"), 'app menu: Cmd+/ opens, Esc closes and returns focus');
  await key('5', 4); await pause(300); const k5 = await ev('B.view'); await key('1', 4); await pause(300); await ev("document.activeElement.blur(), true"); await key('4'); await pause(300); const k4 = await ev('B.view'); await key('1', 4); await pause(300);
  ok(k5 === 'tasks' && k4 === 'team' && await ev("B.view === 'chat'"), `app menu: Cmd+5 is Tasks (new order), plain 4 still Team (old order): ${k5}, ${k4}`);
  await ev("document.querySelector('#appsBtn').click(), true"); await pause(150); await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1200, y: 600, button: 'left', clickCount: 1 }); await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1200, y: 600, button: 'left', clickCount: 1 }); await pause(150);
  ok(await ev("!document.querySelector('#appsPop').classList.contains('on') && B.view === 'chat'"), 'app menu: a click outside closes it');
  // Settings app: Team, Files and Preferences behind one 200px list.
  await ev("localStorage.removeItem('agentsSet'), true"); await key('7', 4); await pause(400); await shot('1440-dark-settings-team');
  ok(await ev("(() => { const n = document.querySelector('#setNav'), cur = n.querySelector('[aria-current=page]'); return B.view === 'team' && location.search === '?view=settings&s=team' && document.querySelector('#appName').textContent === 'Settings' && Math.round(n.getBoundingClientRect().width) === 200 && cur?.dataset.sec === 'team' && [...n.querySelectorAll('[data-sec]')].map((b) => b.textContent).join() === 'Team,Files,Preferences' && document.querySelector('#teamView').offsetWidth > 0 })()"), 'Settings: Cmd+7 opens Team beside the list, URL ?view=settings&s=team');
  await ev("document.querySelector('#setNav [data-sec=files]').click(), true"); await pause(300);
  ok(await ev("B.view === 'files' && location.search === '?view=settings&s=files' && document.querySelector('#filesView').offsetWidth > 0 && document.querySelector('#setNav [aria-current=page]').dataset.sec === 'files'"), 'Settings: Files from the list');
  await ev("document.querySelector('#setNav [data-sec=prefs]').click(), true"); await pause(300); await shot('1440-dark-settings-prefs');
  ok(await ev("B.view === 'settings' && location.search === '?view=settings&s=prefs' && document.querySelector('#setView h1').textContent === 'Preferences' && !document.querySelector('#settingsBtn')"), 'Settings: Preferences is the old Settings page; no Settings button left in the menu');
  await ev("document.querySelector('.settabs [data-stab=sharing]').click(), true"); await pause(400); await ev("document.querySelector('#setMachines').scrollIntoView(), true"); await shot('1440-dark-settings-machines');
  ok(await ev("(() => { const m = document.querySelector('#setMachines'), b = m.querySelector('[data-m=make]'); return m.offsetWidth > 0 && /No machines yet/.test(m.textContent) && b && b.disabled && !!m.querySelector('[data-m=paste]'); })()"), 'Settings: Sharing lists Machines, Add a machine waits for Share, Join a hub is offered');
  await ev("history.back(), true"); await pause(400);
  ok(await ev("B.view === 'files'"), 'Settings: Back returns to the previous section');
  await ev("setView('chat'), true"); await key('7', 4); await pause(300);
  ok(await ev("B.view === 'files'"), 'Settings: reopening lands on the last section');
  ok(await ev("(() => { viewFromUrl('?view=team', 'replace'); const a = B.view === 'team' && location.search === '?view=settings&s=team'; viewFromUrl('?view=files', 'replace'); return a && B.view === 'files' && location.search === '?view=settings&s=files' && document.querySelector('#appName').textContent === 'Settings' })()"), 'Settings: old ?view=team and ?view=files links land on their section');
  await ev("document.querySelector('#appsBtn').click(), true"); await pause(150);
  ok(await ev("(() => { const p = document.querySelector('#appsPop'), on = p.querySelector('.atile.on'); return on?.dataset.app === 'settings' && p.querySelectorAll('.atile').length === 7 && [...p.querySelectorAll('.aalso [data-app]')].map((b) => b.dataset.app).join() === 'lead,team,files' && p.querySelector('.aalso [data-app=files]').classList.contains('on') })()"), 'Settings: the Settings tile is current in Files; Lead, Team and Files are back under the 7 tiles');
  await key('Escape'); await ev("setView('chat'), true"); await pause(200);
  // Lead leaves the apps: top DM by name, header link Open office, ?view=lead and old links keep working.
  ok(await ev("(() => { const d = [...document.querySelectorAll('#clist [data-sec=dms] [data-ch]')]; return d[0]?.dataset.ch === 'lead' && d[0].querySelector('.cn').textContent === S.sq[leadId()].name && ![...document.querySelectorAll('#clist [data-sec=channels] [data-ch]')].some((e) => e.dataset.ch === 'lead') })()"), 'Lead: the top DM in Chat, by name, not a channel');
  await ev("chatOpen('lead'), true"); await pause(500);
  ok(await ev("document.querySelector('#cname').textContent === S.sq[leadId()].name && document.querySelector('#copen').textContent === 'Open office' && !document.querySelector('#copen').hidden"), 'Lead: its header links Open office');
  await ev("document.querySelector('#copen').click(), true"); await pause(400);
  ok(await ev("B.view === 'lead' && location.search.includes('view=lead') && document.querySelector('#appName').textContent === 'Lead'"), 'Lead: Open office opens the office view');
  ok(await ev("(() => { setView('chat'); viewFromUrl('?view=lead', 'replace'); return B.view === 'lead' })()"), 'Lead: ?view=lead still opens the office');
  // "N to review" after the app name: only when Review has items; opens Review.
  ok(await ev("(() => { setView('chat'); appCount('merge', 0); const r = document.querySelector('#appReview'); const off = r.hidden; appCount('merge', 4); return off && !r.hidden && r.textContent === '4 to review' && getComputedStyle(r).fontSize === '13px' })()"), 'Review count: \'4 to review\' after the app name, hidden at 0');
  await shot('1440-dark-review-count');
  await ev("document.querySelector('#appReview').click(), true"); await pause(400);
  ok(await ev("B.view === 'merge' && document.querySelector('#appReview').hidden"), 'Review count: clicking it opens Review');
  await ev("setView('chat'), true"); await pause(200);
  // Where a channel opens, as Slack does: the first unread line with its New line, else the newest line; coming back to Chat too.
  ok(await ev(`(async () => {
    const real = loadStream, wait = (ms) => new Promise((r) => setTimeout(r, ms)), el = document.querySelector('#cstream'), base = Date.now() - 3600e3;
    const msgs = Array.from({ length: 60 }, (_, i) => ({ kind: 'msg', from: { kind: 'squiggle', id: 'ada' }, text: 'Line ' + i + ' of a long thread, long enough to wrap and fill the stream.', ts: base + i * 60e3 }));
    loadStream = () => {}; C.cache.set('dm:ada', msgs); C.list.recent = { ...C.list.recent, 'dm:ada': msgs.map((m) => m.ts) };
    const open = async (mark) => { C.read['dm:ada'] = mark; chatOpen('team'); chatOpen('dm:ada'); await wait(150); };
    try {
      await open(msgs[29].ts);
      const nl = el.querySelector('.cnewl'), off = nl && nl.getBoundingClientRect().top - el.getBoundingClientRect().top;
      if (!nl || off < 0 || off > 80 || atBottom(el)) return 'unread: New line at ' + off + ', at bottom ' + atBottom(el);
      await open(msgs[59].ts);
      if (el.querySelector('.cnewl') || !atBottom(el)) return 'read: not at the newest line';
      el.scrollTop = 0; setView('tasks'); setView('chat'); await wait(300);
      if (C.ch !== 'dm:ada' || !atBottom(el)) return 'back to Chat: ' + C.ch + ' at ' + el.scrollTop + ' of ' + el.scrollHeight;
      return true;
    } finally { loadStream = real; C.cache.delete('dm:ada'); chatOpen('team'); }
  })()`) === true, 'Chat opens a channel at its first unread line (New), else at the newest line, and coming back to Chat does the same');
  // Every tile opens its app; room view <app> opens each one, lead and old team/files too; no tab row.
  ok(await ev("(async () => { const want = { chat: 'chat', room: 'room', calendar: 'calendar', goals: 'goals', tasks: 'tasks', merge: 'merge', settings: null }; const bad = []; for (const k of Object.keys(want)) { setView('chat'); document.querySelector('#appsBtn').click(); document.querySelector('#appsPop [data-app=' + k + ']').click(); await new Promise((r) => setTimeout(r, 150)); if (want[k] ? B.view !== want[k] : !SEC_OF[B.view]) bad.push(k); } setView('chat'); return bad.join() || 'ok' })()") === 'ok', 'App menu: every tile opens its app');
  ok(await ev("(async () => { const bad = []; for (const v of ['room', 'lead', 'team', 'files', 'settings', 'calendar', 'goals', 'tasks', 'review', 'chat']) { await roomCommand({ action: 'view', value: v }); if (B.view !== (v === 'review' ? 'merge' : v)) bad.push(v); } return (bad.join() || 'ok') + (document.querySelector('nav.tabs, #tabs') ? ' tabs' : '') })()") === 'ok', 'room view <app> opens every app, lead, team and files included; no tab row');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await ev("localStorage.removeItem('agentsView'), true"); await load(); await shot('390-dark-list');
  ok(await ev("B.view === 'chat' && document.querySelector('#appName').textContent === 'Chat'"), 'Chat is the landing app with no URL and no last view');
  ok(await ev("(() => { const h = document.querySelector('.cphead'), m = document.querySelector('.cmain'); return h.offsetHeight > 0 && h.innerText.trim() === 'Chat' && getComputedStyle(m).visibility === 'hidden' && !new URLSearchParams(location.search).has('ch') })()"), 'phone opens on the list under a Chat bar, no ch in the URL');
  ok(await ev("(async () => { document.querySelector('#clist [data-ch]').click(); await new Promise((r) => setTimeout(r, 400)); const m = document.querySelector('.cmain'), open = document.querySelector('#chatView').classList.contains('open') && getComputedStyle(m).visibility === 'visible' && Math.round(m.getBoundingClientRect().left) === 0 && new URLSearchParams(location.search).has('ch') && history.state?.cpush; document.querySelector('.cvback').click(); await new Promise((r) => setTimeout(r, 500)); return open && !document.querySelector('#chatView').classList.contains('open') && !new URLSearchParams(location.search).has('ch') })()"), 'phone row tap slides the stream in as a history step; back returns to the list');
  ok(await ev("(() => { appCount('merge', 4); const r = document.querySelector('#appReview').getBoundingClientRect(), h = document.querySelector('header'); return r.width > 0 && r.right <= 390 && h.scrollWidth <= h.clientWidth && r.top < 60 })()"), 'Review count: shows at 390 on the header line');
  await shot('390-dark-review-count');
  await ev("chatOpen('goal:site'), true"); await pause(900); await shot('390-dark-goal');
  await ev("chatMake('notes'), true"); await pause(300); await shot('390-dark-create');
  ok(await ev("(() => { const r = document.querySelector('#cmake').getBoundingClientRect(); return Math.round(r.width) === 390 && Math.round(r.bottom) === 844 })()"), 'Create a channel is a bottom sheet at 390');
  await ev("document.querySelector('#cmake [data-a=x]').click(), true");
  // Layout pre-pass.
  ok(await ev("(() => { const t = document.querySelector('#cta'); return t.placeholder === 'Message #Website relaunch' && t.offsetHeight < 40 && t.scrollHeight <= t.clientHeight })()"), 'goal composer placeholder is one line at 390, routing hint in the header');
  ok(await ev("/Goes to .+ unless you @name someone/.test(document.querySelector('#csub').textContent)"), 'goal header says who a post goes to');
  ok(await ev("(() => { const e = document.querySelector('#csub'); return /^Posts go to \\S/.test(e.innerText) && e.scrollWidth <= e.clientWidth })()"), 'goal header subline fits at 390');
  ok(await ev("(async () => { C.list = null; chatOpen('lead'); chatOpen('goal:site'); const before = document.querySelector('#cta').placeholder; await loadChannels(); return before === 'Message #site' && document.querySelector('#cta').placeholder === 'Message #Website relaunch' })()"), 'goal placeholder takes the name once the list loads');
  ok(await ev("(async () => { chatOpen('team'); await new Promise((r) => setTimeout(r, 300)); const t = document.querySelector('#cta'), e = document.querySelector('#csub'); const one = t.placeholder === 'Message #team' && t.offsetHeight < 40 && t.scrollHeight <= t.clientHeight && e.scrollWidth <= e.clientWidth; chatOpen('goal:site'); await new Promise((r) => setTimeout(r, 300)); return one })()"), '#team composer is one line and its subline fits at 390');
  ok(await ev("[...document.querySelectorAll('#cstream .cav *')].every((e) => getComputedStyle(e).animationName === 'none')"), 'stream avatars do not animate');
  ok(await ev("(() => { const t = document.querySelector('#cstream').innerText; return /Thomas/.test(t) && !/\\bthomas\\b/.test(t) })()"), 'a human with no record shows a capitalised name, not the raw id');
  ok(await ev("[...document.querySelectorAll('#cstream .cst .cstn')].every((n) => !n.querySelector('time') || n.querySelector('.nw time'))"), 'status row time is kept with its last word');
  ok(await ev("(() => { const a = [...document.querySelectorAll('#cstream a')].find((x) => x.getAttribute('href') === 'https://example.com/docs'); return !!a && a.textContent === 'https://example.com/docs' && !document.querySelector('#cstream code a') })()"), 'bare URLs are links, trailing dot and code spans left alone');
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 }); await load(); await ev("chatOpen('goal:site'), true"); await pause(900);
  ok(await ev("matchMedia('(pointer: coarse)').matches && [...document.querySelectorAll('#cstream a.tlink, .csend, #copen')].every((e) => { const r = e.getBoundingClientRect(); return r.height >= 44 })"), 'phone targets: task links, Send and Open goal are 44px tall');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 664, deviceScaleFactor: 2, mobile: true }); await load();
  ok(await ev("(() => { const h = document.querySelector('header').getBoundingClientRect(); return document.querySelector('header').scrollWidth <= innerWidth && getComputedStyle(document.body).paddingBottom === '0px' && !document.querySelector('.tabs') })()"), 'phone: one header row, no bottom bar left behind');
  await ev("document.querySelector('#appsBtn').click(), true"); await pause(250); await shot('390-dark-apps-sheet');
  ok(await ev("(() => { const p = document.querySelector('#appsPop'), r = p.getBoundingClientRect(), t = [...p.querySelectorAll('.atile')]; return p.classList.contains('sheet') && Math.round(r.bottom) === 664 && Math.round(r.width) === 390 && r.top >= 0 && t.length === 7 && t.every((b) => { const q = b.getBoundingClientRect(); return q.width >= 76 && q.height >= 76 && q.bottom <= 664 && q.top >= r.top }) && document.querySelector('#appsScrim').classList.contains('on') })()"), 'phone: the app menu is a bottom sheet, all 7 tiles at least 76x76 and on screen at 390x664');
  await ev("document.querySelector('#appsScrim').click(), true"); await pause(150);
  ok(await ev("!document.querySelector('#appsPop').classList.contains('on')"), 'phone: tapping the scrim closes the sheet');
  await ev("document.querySelector('#appsBtn').click(), true"); await pause(150); await ev("document.querySelector('#appsPop [data-app=tasks]').click(), true"); await pause(300);
  ok(await ev("B.view === 'tasks' && !document.querySelector('#appsPop').classList.contains('on') && document.querySelector('#appName').textContent === 'Tasks'"), 'phone: picking Tasks opens it and closes the sheet');
  await ev("document.querySelector('#appsBtn').click(), true"); await pause(150); await ev("document.querySelector('#appsPop [data-app=settings]').click(), true"); await pause(400); await shot('390-dark-settings-list');
  ok(await ev("(() => { const n = document.querySelector('#setNav'), r = n.getBoundingClientRect(); return B.view === 'settings' && location.search === '?view=settings' && Math.round(r.width) === 390 && document.querySelector('#setView').offsetWidth === 0 && document.querySelector('#setBack').offsetWidth === 0 && [...n.querySelectorAll('[data-sec]')].every((b) => b.offsetHeight >= 44) })()"), 'phone Settings: the list first, full width, 44px rows');
  await ev("document.querySelector('#setNav [data-sec=team]').click(), true"); await pause(400); await shot('390-dark-settings-team');
  ok(await ev("(() => { const b = document.querySelector('#setBack'); return B.view === 'team' && document.querySelector('#setNav').offsetWidth === 0 && b.offsetHeight >= 44 && b.textContent === '‹ Settings' && document.querySelector('#teamView').offsetWidth === 390 && document.documentElement.scrollWidth <= 390 })()"), 'phone Settings: Team slides in with ‹ Settings, nothing cut off at 390');
  await ev("document.querySelector('#setBack').click(), true"); await pause(300);
  ok(await ev("B.view === 'settings' && document.body.classList.contains('slist') && document.querySelector('#setNav').offsetWidth === 390"), 'phone Settings: ‹ Settings goes back to the list');
  // A merge that didn't reach GitHub is on the Review tab with its reason and Retry.
  for (const [w, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile }); await ev("setView('merge'), true"); await pause(900); await shot(`${w}-merge-uploads`);
    const u = await ev("(() => { const r = document.querySelector('#mup .mupl.bad'), b = r?.querySelector('button'); return !r ? 'no upload row' : !/site-repo.*not on GitHub: main on GitHub has commits/.test(r.textContent) ? r.textContent : b?.textContent !== 'Retry' ? 'no Retry' : r.getBoundingClientRect().right > innerWidth || document.documentElement.scrollWidth > innerWidth ? 'cut off' : '' })()"); okEmpty(u, `${w}: Review tab lists a failed upload with Retry`);
  }
  // The user's step on a waiting task is one plain line on Review; its modal holds what it's for, the full steps, Ask and Done.
  const taskOp = (b) => fetch(`${base}/api/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const bad = await taskOp({ op: 'needs', id: 't1', act: 'add', text: 'owner: Make the key with `demo keys create`, about 2 minutes' }); ok(/command or code/.test(bad.error || ''), 'a command in the line is refused');
  const add = await taskOp({ op: 'needs', id: 't1', act: 'add', text: 'owner: Make the demo key, about 2 minutes' }); okEmpty(add.error || '', 'a plain line is taken'); await taskOp({ op: 'needs', id: 't1', act: 'more', n: 1, text: '1. Open the demo page\n2. Run `demo keys create`' }); const st = await taskOp({ op: 'move', id: 't1', status: 'waiting', note: 'the key' }); okEmpty(st.error || '', 'a waiting task has a step for the user');
  for (const [w, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile }); await ev("setView('merge'), loadBlocked(), true"); await pause(900); await ev("document.querySelector('#rv .pline[data-more]')?.scrollIntoView({ block: 'center' }), true"); await shot(`${w}-review-step`);
    okEmpty(await ev("(() => { const c = document.querySelector('#rv .pline[data-more]'); return !c ? 'no step line' : c.textContent !== 'Bo: Make the demo key, about 2 minutes›' ? c.textContent : !/1 step for you/.test(document.querySelector('#rv').textContent) ? 'no count' : c.getBoundingClientRect().right > innerWidth || document.documentElement.scrollWidth > innerWidth ? 'cut off' : '' })()"), `${w}: Review shows a step on a waiting task as one line`);
    await ev("document.querySelector('#rv .pline[data-more]')?.click(), true"); await pause(500); await shot(`${w}-review-step-modal`);
    okEmpty(await ev("(() => { const p = document.querySelector('#pop.on.detail'); if (!p) return 'no modal'; const r = p.getBoundingClientRect(), t = p.textContent; return !/Draft the pricing page, t1, before merging, step 1/.test(t) ? t : !/Open the demo page/.test(t) ? 'no full steps' : p.querySelector('.cpi code')?.textContent !== 'demo keys create' || !p.querySelector('.cpi [data-copy]') ? 'no Copy on the command' : !p.querySelector('[data-do=ask]') ? 'no Ask' : !p.querySelector('[data-do=done]') ? 'no Done' : r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight ? 'cut off' : '' })()"), `${w}: the line opens the full step with Copy, Ask and Done`);
    await ev("closePop(), true"); await pause(200);
  }
  await ev("document.querySelector('#rv .pline[data-more]')?.click(), true"); await pause(300); await ev("document.querySelector('#pop [data-do=done]')?.click(), true"); await pause(900);
  ok(await ev("!document.querySelector('#rv .pline[data-more]')") && (await fetch(`${base}/api/board`).then((r) => r.json())).tasks.find((t) => t.id === 't1').needs[0].done === true, 'Done ticks the step and the line goes');
  // A passcode, skipped by this computer's browser: the page opens, and Retry still asks for it.
  const passOp = (b) => fetch(`${base}/api/passcode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  await passOp({ op: 'set', code: 'shots-code-4321' }); const skips = await passOp({ op: 'local', on: true, old: 'shots-code-4321' }); okEmpty(skips.error || '', 'a passcode is set and this browser skips it');
  await ev("document.querySelector('#mup [data-upload]').click(), true"); await pause(800);
  ok(await ev("!!document.querySelector('#dask.on #daskCode')"), 'Retry asks for the passcode on a locked page');
  await ev("document.querySelector('#daskCode').value = 'shots-code-4321', document.querySelector('#daskForm').requestSubmit(), true"); await pause(1500);
  okEmpty(await ev("(() => { const r = document.querySelector('#mup .mupl.bad'); return r && /does not exist/.test(r.textContent) && r.querySelector('button').textContent === 'Retry' && !r.querySelector('button').disabled ? '' : document.querySelector('#mup').textContent || 'empty' })()"), 'Retry runs again and shows the new reason');
  // The user gives Sam a passcode in Settings, Sam signs in with it, and the browser isn't left as Sam after.
  const post = (url, b) => ev(`fetch('/api/${url}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(b))} }).then((r) => r.status)`);
  const security = async () => { await ev("setView('settings'), true"); await pause(500); await ev("document.querySelector('[data-stab=security]:not(section)')?.click(), true"); await pause(900); };
  const dialog = async () => { const t = await ev("document.querySelector('#dask.on')?.innerText || ''"); await ev("document.querySelector('#daskCode').value = 'shots-code-4321', document.querySelector('#daskForm').requestSubmit(), true"); await pause(1200); return t; };
  const signInWith = async (code) => { await post('passcode', { op: 'lock' }); await cdp('Page.navigate', { url: `${base}/` }); await pause(2000); const locked = await ev("document.querySelector('#passIn').offsetHeight > 0"); await ev(`document.querySelector('#passIn').value = '${code}', document.querySelector('#passForm').requestSubmit(), true`); await pause(2500); await ev("document.querySelector('#joinBtn')?.click(), true"); await pause(800); return locked; };
  await post('passcode', { op: 'local', on: false, old: 'shots-code-4321' }); await post('passcode', { op: 'unlock', code: 'shots-code-4321' });
  await post('humans', { op: 'add', name: 'Sam' }); await ev('loadHumans()'); await security();
  ok(await ev("document.querySelector('#passPeople').offsetHeight > 0 && !!document.querySelector('#code-sam')"), 'Settings, Security: Other people lists Sam');
  await ev("document.querySelector('#code-sam').value = 'sam-own-12', document.querySelector('[data-codeset=sam]').click(), true"); await pause(500); await shot('1440-person-passcode-ask');
  ok(/Set Sam's passcode/.test(await dialog()), "Set asks for the room passcode under Sam's name");
  ok(await ev("!!document.querySelector('[data-codeoff=sam]') && document.querySelector('#code-sam').placeholder === 'Has a passcode'"), 'then the row says Has a passcode, with Change and Remove'); await ev("document.querySelector('#passPeople').scrollIntoView({ block: 'center' }), true"); await shot('1440-person-passcode-set');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await cdp('Emulation.setTouchEmulationEnabled', { enabled: true }); await pause(600); await ev("document.querySelector('#passPeople').scrollIntoView({ block: 'center' }), true"); await pause(300); await shot('390-person-passcode-set');
  okEmpty(await ev("(() => { const l = [...document.querySelectorAll('#passPeople :is(input, button)')].map((b) => b.getBoundingClientRect()); return !matchMedia('(pointer: coarse)').matches ? 'pointer not coarse' : l.length !== 3 ? `${l.length} controls` : l.some((r) => r.height < 44 || r.right > innerWidth) ? l.map((r) => `${Math.round(r.width)}x${Math.round(r.height)} to ${Math.round(r.right)}`).join(', ') : '' })()"), "phone: the passcode row's controls are 44px and fit");
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false }); await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  ok(await signInWith('sam-own-12') && await ev("S.me === 'sam' && document.body.classList.contains('invited')"), "Sam's passcode on the lock screen opens the room as Sam");
  await ev("setView('chat'), true"); await pause(1500); await shot('1440-person-passcode-chat');
  // What the server refuses Sam isn't on Sam's page: making channels, adding people, Review.
  const shown = (sel) => ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.checkVisibility()).length`);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 }); await cdp('Emulation.setTouchEmulationEnabled', { enabled: w < 600 }); await pause(600);
    ok(await shown('[data-make], #cadd') === 0, `${w} px: Sam sees no Create channel or Add people`);
    await ev("openMenu('h:channels', 20, 20), true"); await pause(200); ok(await shown('#cmenu [data-k=make]') === 0 && await shown('#cmenu [data-k]') > 0, `${w} px: the Channels menu opens without Create channel`); await ev('closeMenu(), true');
    await ev('appsOpen(), true'); await pause(400); const tiles = await ev("[...document.querySelectorAll('#appsPop [data-app]')].filter((e) => e.checkVisibility()).map((e) => e.dataset.app)"); await shot(`${w}-person-apps`);
    ok(!tiles.includes('merge') && tiles.includes('chat') && tiles.includes('settings'), `${w} px: Sam's app menu has no Review (${tiles.join()})`); if (w >= 600) { ok(/^(⌘|Ctrl )1 to (⌘|Ctrl )5, (⌘|Ctrl )7 to switch apps\.$/.test(await ev("document.querySelector('#appsPop .akeys').innerText")), `${w} px: Sam's app menu footer skips Review's key`); ok(await ev("document.body.classList.remove('invited'), true") && /^(⌘|Ctrl )1 to (⌘|Ctrl )7 to switch apps\.$/.test(await ev("document.querySelector('#appsPop .akeys').innerText")), `${w} px: the owner's footer names every key`); await ev("document.body.classList.add('invited'), true"); } await ev('appsClose(false), document.activeElement?.blur(), true');
    await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: '8', bubbles: true })), true"); await pause(200); ok(await ev('B.view') === 'chat', `${w} px: key 8 doesn't open Review for Sam`);
    await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })), true"); await pause(400);
    ok(!/Review|Merge/.test(await ev("document.querySelector('#keysBox').innerText")), `${w} px: Sam's shortcut sheet names no Review`); await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
  }
  ok(await ev("document.body.classList.remove('invited'), appsOpen(), true") && await shown('#appsPop [data-app=merge]') === 1, 'the same page without the class shows Review'); await ev("appsClose(false), document.body.classList.add('invited'), true");
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false }); await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await pause(400);
  await security(); ok(await ev("document.querySelector('#passPeople').offsetHeight === 0"), 'Sam sees no Other people');
  await ev("api('/defaults', { effort: 'low' }).catch(() => {}), true"); await pause(600); await shot('1440-person-passcode-refused');
  ok(await signInWith('shots-code-4321') && await ev("S.me !== 'sam' && !document.body.classList.contains('invited')"), 'the room passcode afterwards is not left as Sam');
  await security(); await ev("document.querySelector('[data-codeoff=sam]').click(), true"); await pause(500); await dialog();
  ok(await ev("!!document.querySelector('#code-sam') && !document.querySelector('[data-codeoff=sam]')"), 'Remove takes the passcode away');
  ok(!errors.length, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) { console.log('THREW', e.message, '\nerrors:', errors.join(' || ')); fails.push('threw'); } finally {
  server.kill(); chrome.kill(); await pause(500);
  fs.rmSync(dir, { recursive: true, force: true });
}
if (SHOTS) console.log('shots in', SHOTS);
process.exit(fails.length ? 1 : 0);
