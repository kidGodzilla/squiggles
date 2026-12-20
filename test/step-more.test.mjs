// Full steps are formatted, and the walk-through button lives in the modal only.
// A step or an ask is one plain line with no command, link or value in it; the whole line opens a modal with everything,
// Copy on each command or value, and the buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto, createHash } from 'node:crypto';
import { createBoard } from '../board.mjs';

test('full steps are stored on a step, cleared with empty text, and refused on a missing step', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'more-'));
  try {
    const b = createBoard(dir, () => {}), t = b.taskOp({ op: 'add', title: 'x' });
    b.taskOp({ op: 'after', id: t.id, act: 'add', text: 'Check the wallet pass on your iPhone, 5 minutes' });
    b.taskOp({ op: 'after', id: t.id, act: 'more', n: '1', text: '1) Open Safari.\n2) Tap Add to Wallet.\n' });
    assert.deepEqual(b.tasks().find((y) => y.id === t.id).after, [{ t: 'Check the wallet pass on your iPhone, 5 minutes', done: false, more: '1) Open Safari.\n2) Tap Add to Wallet.' }]);
    b.taskOp({ op: 'after', id: t.id, act: 'done', n: '1' });
    assert.equal(b.tasks().find((y) => y.id === t.id).after[0].more, '1) Open Safari.\n2) Tap Add to Wallet.');
    b.taskOp({ op: 'after', id: t.id, act: 'more', n: '1', text: '' });
    assert.equal('more' in b.tasks().find((y) => y.id === t.id).after[0], false);
    assert.throws(() => b.taskOp({ op: 'needs', id: t.id, act: 'more', n: '1', text: 'x' }), /no need 1/);
    assert.throws(() => b.taskOp({ op: 'after', id: t.id, act: 'more', n: '1', text: 'x'.repeat(20001) }), /20000/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The real ui/steps.js, ui/asks.js and md() from ui/room.js against a stub page.
const ui = (f) => fs.readFileSync(new URL(`../ui/${f}`, import.meta.url), 'utf8');
const tag = (html) => [...html.matchAll(/data-do="(\w+)"/g)].map((m) => m[1]);
function page() {
  const room = ui('room.js'), calls = [], copies = [], clicks = [], at = room.search(/^function md\(src\) \{$/m);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const node = () => ({ classList: { add() {} }, focus() {}, querySelector: () => null });
  const c = vm.createContext({ esc, me: () => ({ name: 'Sam' }), TextEncoder, crypto: webcrypto, setTimeout, clearTimeout, window: {}, S: { sq: { ann: { name: 'Ann' }, ops: { name: 'Remy' } } }, B: { smore: new Map(), tasks: [{ id: 't9', owner: 'ann', title: 'Wallet pass' }], merges: [] },
    document: { addEventListener: (k, f) => clicks.push(f), querySelectorAll: () => [] }, navigator: { clipboard: { writeText: async (t) => copies.push(t) } }, $: () => ({}), setView() {}, loadAsks() {},
    showPop: (el, html, wire, o) => { const pop = node(); c.pop = { html, title: o.title, pop }; wire(pop); }, closePop: () => calls.push(['close']), toast: (t) => calls.push(['toast', t]),
    api: async (u, b) => { calls.push(['api', u, b]); return u === '/asks' && !b ? null : {}; }, oneOnOne: (id) => calls.push(['1on1', id]), discuss: (id, t) => calls.push(['discuss', id, t]), aboutLine: (id, t) => `About ${id} (${t}): `,
    tickMergeStep: (a, id, o) => calls.push(['tick', a, id, o.dataset.n, o.step]), unlocked: (f) => f(), askCode: async (t, h) => { calls.push(['confirm', t, h]); return c.yes !== false; },
    fetch: async (u, o) => { calls.push(['fetch', u, JSON.parse(o.body)]); return { json: async () => ({}) }; } });
  vm.runInContext([...room.slice(0, at).matchAll(/^const (mdImg|IMG_PATH|pathImgs|AUTOLINK|autoA|fileUrl)\b.*$/gm)].map((m) => m[0]).join('\n') + '\n' + room.slice(at, room.indexOf('\n}\n', at) + 3), c);
  vm.runInContext(ui('steps.js'), c); vm.runInContext(`${ui('asks.js')}\nglobalThis.x = { plainLine, stepDoc, copyable, markValues, stepsHtml, openStep, openAsk, askCard, ASK };`, c);
  c.press = (d, b = { dataset: { do: d } }) => c.pop.pop.onclick({ target: { closest: () => b } });
  return Object.assign(c, { calls, copies, clicks });
}
const text = (h) => h.replace(/<[^>]+>/g, '');
const steps = [{ t: 'Run `xcrun notarytool store-credentials site` for the site, then open https://x.example/a?b=1', done: false, who: 'owner', more: 'Five minutes.\n\n1) Open `https://x/invite`.\n   - Tap Add\n2) Run:\n\n```\nnpm run a\nnpm run b\n```\n3) Done.' }, { t: 'Sync R2', done: false, who: 'ops' }];

test('a step or ask row holds no command, link, value or hash', () => {
  const { x } = page();
  for (const [was, now] of [
    ['Run `xcrun notarytool store-credentials site` and enter the password', 'Run the command and enter the password'],
    ['After deploy: curl -I https://a.example/b.md', 'After deploy: the command'],
    ['Open https://a.example/b, then press Save', 'Open the link, then press Save'],
    ['Merge the fix 9aca8b2 first', 'Merge the fix the code first'],
    ['Enter package com.example.demo.app in the portal', 'Enter package the app in the portal'],
    ['Paste 12:AB:34:CD:56:EF:78 in the portal', 'Paste the code in the portal'],
    ['`npm run seed`', 'One step, details inside'],
    ['Publish the merged guide to the help centre (about 1 minute). In the folder on main run `npm run push`, check the list, then run it again', 'Publish the merged guide to the help centre (about 1 minute).'],
    ['Check the wallet pass on your iPhone, 5 minutes', 'Check the wallet pass on your iPhone, 5 minutes'],
  ]) assert.equal(x.plainLine(was), now);
  const long = x.plainLine('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen');
  assert.equal(long.split(' ').length, 15); assert.match(long, /…$/);
});

test('a step being rewritten shows no box, no text and nothing to open', () => {
  const { x, B } = page(), row = x.stepsHtml([{ ...steps[0], rewrite: 'it holds a command or code' }], 'after', 'After merging', 't9');
  assert.match(text(row), /Ann is rewriting this step/);
  assert.doesNotMatch(row, /xcrun|the site|<button|<input|mtick/); assert.equal(B.smore.size, 0);
});

test('a step renders as one button row and the box; the full steps wait for the modal', () => {
  const { x, B } = page(), row = x.stepsHtml(steps, 'after', 'After merging', 't9');
  assert.match(text(row), /You: Run the command for the site, then open the link/);
  assert.doesNotMatch(row, /xcrun|https?:|npm|<code>|Five minutes/);
  assert.equal((row.match(/<button/g) || []).length, 2, 'the line is the only button on each row');
  assert.match(row, /<button class="pline" type="button" data-more="t9:after:1" aria-haspopup="dialog">/);
  assert.match(text(row), /Remy, waiting: Sync R2/);
  assert.equal(B.smore.get('t9:after:1').x, steps[0]);
});

test('the modal shows the whole step and the full steps, numbered, with Copy on each command or value', () => {
  const p = page(); p.x.stepsHtml(steps, 'after', 'After merging', 't9'); p.x.openStep({}, 't9:after:1');
  const { html, title } = p.pop;
  assert.equal(title, 'Run the command for the site, then open the link');
  assert.match(html, /<code>xcrun notarytool store-credentials site<\/code><button class="cpbtn" type="button" data-copy>Copy/);
  assert.match(html, /<a href="https:\/\/x\.example\/a\?b=1"/);
  assert.match(html, /<p>Five minutes\.<\/p><ol><li>Open .*<ul><li>Tap Add<\/li><\/ul><\/li><li>Run:.*<pre><code>npm run a\nnpm run b\n?<\/code><\/pre><button class="cpbtn".*<ol start="3"><li>Done\.<\/li><\/ol>/s);
  assert.deepEqual(tag(html), ['guide', 'ask', 'done']);
});

test('Copy never takes words that are not the command', () => {
  const { x } = page();
  assert.equal(x.markValues('In Terminal: chmod 600 ~/a/creds.json'), 'In Terminal: `chmod 600 ~/a/creds.json`');
  for (const t of ['Run npm run helpdesk:push in web-analytics to publish it', 'Sync public/assets/js/main-v3.js to R2', 'Open https://a.example/9aca8b2f now', 'Use `npm run a --b` here']) assert.equal(x.markValues(t), t);
});

test('the copy button copies the text it sits beside', async () => {
  const p = page(), b = { previousElementSibling: { textContent: 'npm run a' }, textContent: 'Copy' };
  for (const f of p.clicks) await f({ target: { closest: (q) => (q === '[data-copy]' ? b : null) } });
  clearTimeout(b.t); assert.deepEqual(p.copies, ['npm run a']); assert.equal(b.textContent, 'Copied');
});

test('Done ticks the step, Ask opens its owner, the walk-through wakes the owner and opens the 1:1', async () => {
  const p = page(), open = (n) => { p.x.stepsHtml(steps, 'after', 'After merging', 't9'); p.x.openStep({}, `t9:after:${n}`); p.calls.length = 0; };
  open(1); await p.press('done'); await new Promise((r) => setTimeout(r));
  assert.deepEqual(p.calls, [['tick', 'after', 't9', 1, steps[0].t], ['close']]);
  open(1); p.press('ask'); assert.deepEqual(p.calls.map((c) => c.slice(0, 2)), [['close'], ['discuss', 'ann']]);
  open(1); assert.match(p.pop.html, /class="go" data-do="done">Done</); assert.match(p.pop.html, /<p class="stfor">Wallet pass, t9, after merging, step 1<\/p>/);
  p.B.tasks[0].ask = 'Merge it?'; open(1); assert.match(p.pop.html, /Merge it\? t9, after/);
  open(2); assert.match(p.pop.html, /<button type="button" data-do="done">Mark done</, "someone else's step has no filled Done"); assert.deepEqual(tag(p.pop.html), ['ask', 'done']); p.press('ask'); assert.equal(p.calls[1][1], 'ops');
  open(1); await p.press('guide'); await new Promise((r) => setTimeout(r));
  assert.equal(p.calls[0][1], '/squiggles/ann/wake'); assert.match(p.calls[0][2].why, /^Sam opened t9 after step 1 .*walk them through it in your 1:1/);
  assert.deepEqual(p.calls.slice(1), [['close'], ['1on1', 'ann']]);
  p.B.tasks = [{ id: 't9', owner: 'gone' }]; open(1); assert.deepEqual(tag(p.pop.html), ['done'], 'no owner in the room, nobody to ask');
});

test('an ask is a plain row; its modal shows the exact command, warnings, Copy, Run and Deny', async () => {
  const p = page(), a = { id: 'a1', by: 'ops', why: 'Frees disk space on the box by running `rm -rf /tmp/x`', cwd: '/w', real: '/real/w', cmd: 'rm -rf /tmp/x​', created: new Date().toISOString() };
  p.x.ASK.list = [a]; p.x.ASK.can = { run: true };
  const row = p.x.askCard(a); assert.match(text(row), /^Remy: Frees disk space on the box by running the command/); assert.doesNotMatch(row, /rm -rf|\/tmp/);
  p.x.openAsk({}, 'a1'); const { html } = p.pop;
  assert.match(html, /rm -rf \/tmp\/x<span class="inv">&lt;U\+200B&gt;/); assert.match(html, /Careful: deletes recursively/); assert.match(html, /hidden or control character/); assert.match(html, /Runs in <code>\/w<\/code>, which is <code>\/real\/w</);
  assert.deepEqual(tag(html), ['copy', 'deny', 'ask', 'run']);
  const b = { dataset: { do: 'copy' } }; await p.press('copy', b); await new Promise((r) => setTimeout(r)); clearTimeout(b.t); assert.deepEqual(p.copies, [a.cmd]);
  // Run signs what the modal drew, even when the list's ask changed under it.
  const drawn = a.cmd; a.cmd = 'rm -rf /'; p.calls.length = 0; await p.press('run', { dataset: { do: 'run' } }); await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(p.calls[0].slice(0, 2), ['confirm', 'Run this command?']); assert.doesNotMatch(p.calls[0][2], /rm -rf \/</);
  assert.equal(p.calls.find((c) => c[0] === 'fetch')[2].sha, createHash('sha256').update(`/w\0${drawn}`).digest('hex'));
  p.yes = false; p.calls.length = 0; await p.press('run', { dataset: { do: 'run' } }); await p.press('deny'); await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(p.calls.map((c) => c[0]), ['confirm', 'confirm'], 'nothing is sent without the confirm');
  p.x.ASK.can = { run: false }; p.x.openAsk({}, 'a1'); assert.deepEqual(tag(p.pop.html), ['copy', 'deny', 'ask'], 'no Run away from the computer running the room');
});

test('rows are thumb-sized and open from the Review click handler', () => {
  assert.match(ui('board.js'), /const more = e\.target\.closest\('\[data-more\]'\); if \(more\) return openStep\(more, more\.dataset\.more\);/);
  assert.match(ui('index.html'), /steps\.js[\s\S]*board\.js/);
  const css = ui('room.css'), coarse = [...css.matchAll(/@media \(pointer: coarse\) \{([\s\S]*?\}) ?\}/g)].map((m) => m[1]).join('\n');
  assert.match(coarse, /\.cpbtn \{ height: 44px[^}]*\}.*\.mstep \.pline \{ min-height: 44px \}/); assert.match(css, /\.plines \.pline \{ min-height: 44px/);
});

test('an ask shows Run where the server takes it or an unlock would do, else the reason it gave', () => {
  const c = page(); c.x.ASK.list = [{ id: 'a1', by: 'ops', cmd: 'npm run a', cwd: '/r', why: 'Fix it', created: 1 }];
  const at = (can) => { c.x.ASK.can = can; c.x.openAsk({}, 'a1'); return c.pop.html; };
  assert.ok(tag(at({ run: true, local: false })).includes('run'), 'tailnet');
  assert.ok(tag(at({ run: false, unlock: true, local: true })).includes('run'), 'locked: Run asks for the passcode');
  const pub = at({ run: false, unlock: false, local: false, why: 'Run is off over a public Cloudflare link' });
  assert.ok(!tag(pub).includes('run')); assert.match(pub, /Run is off over a public Cloudflare link/);
});

test("an ask's reason is said once, and in full when the title had to change it", () => {
  const c = page(), open = (why) => { c.x.ASK.can = { run: true }; c.x.ASK.list = [{ id: 'a1', by: 'ops', cmd: 'npm run a', cwd: '/r', why, created: 1 }]; c.x.openAsk({}, 'a1'); return c.pop.html; };
  assert.doesNotMatch(open('Fix the stuck page'), /askwhy/);
  assert.match(open('Fix the stuck page with `npm run a`'), /askwhy">Fix the stuck page with `npm run a`/);
});
