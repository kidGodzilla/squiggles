// Command approvals. A squiggle files the exact command it was blocked
// from running; the owner sees one line in Review that opens a modal with Copy, Run and Deny. CLI: asks, ask show|deny.
// Run works on the room's computer and over the tailnet (the server decides; /asks/can only says whether to show the button) and binds to the bytes the modal
// rendered: sha256 of cwd NUL cmd as UTF-8, same as asks.mjs.
const ASK = { list: [], recent: [], can: { run: false } };

// Invisible and direction-changing characters are drawn as <U+XXXX>, controls as \xNN, tabs as \t.
const HIDDEN = /[\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb]|\udb40[\udc00-\udc7f]/;
const ODDSPACE = /[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
const hex = (c) => c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
// Padding can't push a tail out of sight: 2+ blank or space-only lines in a row, and 8+ spaces in a row,
// are drawn as one marked span.
function showCmd(s) {
  let hidden = 0, other = 0, blank = 0, pad = 0;
  const line = (l) => {
    let h = '', sp = 0;
    const flush = () => { if (sp >= 8) { pad++; h += `<span class="inv">[${sp} spaces]</span>`; } else h += ' '.repeat(sp); sp = 0; };
    for (const c of l) {
      if (c === ' ') { sp++; continue; }
      if (sp) flush();
      if (c === '\t') h += '<span class="inv">\\t</span>';
      else if (/[\u0000-\u001f\u007f-\u009f]/.test(c)) { hidden++; h += `<span class="inv">\\x${hex(c).slice(2)}</span>`; }
      else if (HIDDEN.test(c) || ODDSPACE.test(c)) { hidden++; h += `<span class="inv">&lt;U+${hex(c)}&gt;</span>`; }
      else { if (c > '~') other++; h += esc(c); }
    }
    if (sp) flush();
    return h;
  };
  const lines = s.split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    let j = i; while (j < lines.length && /^[ \t]*$/.test(lines[j])) j++;
    if (j - i >= 2) { blank = Math.max(blank, j - i); out.push(`<span class="inv">[${j - i} blank lines]</span>`); i = j - 1; }
    else out.push(line(lines[i]));
  }
  return { html: out.join('\n'), hidden, other, blank, pad, lines: lines.length };
}
// Shapes worth a second look. Words, not colours alone.
const RISKY = [
  [/\brm\s+(-\S+\s+)*-[a-zA-Z]*([rR][a-zA-Z]*f|f[a-zA-Z]*[rR])|\brm\s.*--recursive/, 'deletes recursively'],
  [/\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da|k|fi)?sh\b/, 'pipes a download into a shell'],
  [/\bgit\s+push\b/, 'pushes with git'],
  [/\bgit\s+(reset\s+--hard|clean\s+-\S*f|branch\s+-D|checkout\s+--\s|restore\s)/, 'throws away git work'],
  [/\bcurl\b[^;|&]*\s(-[a-zA-Z]*[dFT]|--(data[\w-]*|form[\w-]*|upload-file|json)(\s|=|$))|\bwget\b[^;|&]*--(post|body)-(data|file)|\b(nc|ncat|netcat|socat)\b/, 'sends data out'],
  [/(^|[\s;|&(`])(ssh|scp|sftp|rsync)\s/m, 'reaches another machine'],
  [/\bdokku\b|\bdt\s+(deploy|ssh|dns|cf)\b/, 'changes the fleet'],
  [/\bsudo\b/, 'runs as root'],
  [/\b(chmod|chown)\s+-R\b|\bmkfs\b|\bdd\s+if=|>\s*\/dev\/(disk|sd|nvme)/, 'changes permissions or disks'],
  [/\b(drop\s+(table|database)|dropDatabase|deleteMany|flushall|truncate\s+table)\b/i, 'deletes data'],
  [/\bkill(all)?\b|\bpkill\b|\blaunchctl\s+(bootout|unload)/, 'stops processes'],
];
const risky = (cmd) => RISKY.filter(([re]) => re.test(cmd)).map(([, w]) => w);
async function askSha(cwd, cmd) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${cwd}\u0000${cmd}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const askWho = (id) => S.sq[id]?.name || id;
const askTime = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// What a card says before you approve a command (shared with the watch card). `more`: hidden characters elsewhere on the card.
const askWarn = (c, more, r) => `${r.length ? `<p class="askrisk">Careful: ${esc(r.join(', '))}.</p>` : ''}
    ${c.hidden || more ? `<p class="askrisk">Contains ${c.hidden + more} hidden or control character${c.hidden + more === 1 ? '' : 's'}, shown in brackets.</p>` : ''}
    ${c.blank || c.pad ? `<p class="askrisk">Padded with ${c.blank ? `${c.blank} blank lines in a row` : 'long runs of spaces'}, shown in brackets.</p>` : ''}
    ${c.other ? `<p class="asknote">Contains ${c.other} non-ASCII character${c.other === 1 ? '' : 's'}.</p>` : ''}`;
// Run where the server takes it, or would once unlocked. A watch runs unattended, so approving one stays on the room's computer.
const canRun = () => !!(ASK.can.run || ASK.can.unlock), canApprove = () => canRun() && ASK.can.local !== false;
// The shared address never gets Approve, even opened on that computer, so say which page does.
const hostOnly = (what) => { const at = ASK.can.port && `localhost:${+ASK.can.port}`;
  return `${what} works only on the computer running the room${at ? `, at <a href="http://${at}/?view=merge" target="_blank" rel="noopener">${at}</a>` : ''}.`; };
// A pending watch runs by itself once approved, so its card shows everything the hash covers, uncut.
function watchBody(w) {
  const c = showCmd(w.cmd), d = showCmd(w.cwd || ''), i = showCmd(w.ignore || '');
  return `${askWarn(c, d.hidden + i.hidden, risky(w.cmd))}
    <pre class="askcmd"><code>${c.html}</code></pre>
    <p class="asknote">Runs in <code>${d.html}</code></p>
    ${w.ignore ? `<p class="asknote">Ignores lines matching <code>${i.html}</code></p>` : ''}`;
}
// An ask is one plain line; the command, its warnings and the buttons are in the modal.
const askCard = (a) => plainRow(askWho(a.by), plainLine(a.why, 'Asks to run a command'), `data-askopen="${esc(a.id)}"`);
function openAsk(el, id) {
  const a = ASK.list.find((x) => x.id === id); if (!a) return;
  // Run binds to the bytes this modal drew, not to whatever the list holds later.
  const shown = { cwd: a.cwd, cmd: a.cmd, real: a.real }, c = showCmd(a.cmd), d = showCmd(a.cwd), rl = a.real && a.real !== a.cwd ? showCmd(a.real) : null, why = showCmd(a.why || '');
  const can = canRun(), who = esc(askWho(a.by));
  // The title already says a one-line reason in full; anything it shortened or cleaned is shown whole below.
  const title = plainLine(a.why, `${askWho(a.by)} asks to run a command`), said = (a.why || '').trim();
  openDetail(el, title, `${said && said[0].toUpperCase() + said.slice(1) !== title ? `<p class="askwhy">${why.html}</p>` : ''}
    ${askWarn(c, d.hidden + (rl?.hidden || 0) + why.hidden, risky(a.cmd))}
    <div class="cpb"><pre class="askcmd"><code>${c.html}</code></pre><button class="cpbtn" type="button" data-do="copy">Copy</button></div>
    <p class="asknote">Runs in <code>${d.html}</code>${rl ? `, which is <code>${rl.html}</code>` : ''}${c.lines > 1 ? `, ${c.lines} lines` : ''}. ${who}, ${esc(a.id)}, ${esc(askTime(a.created))}.</p>
    ${can ? '' : `<p class="asknote">${esc(ASK.can.why || 'Run is off here.')}</p>`}
    <div class="mft"><button type="button" class="bad" data-do="deny">Deny</button>${S.sq[a.by] ? `<button type="button" data-do="ask">Ask ${who}</button>` : ''}${can ? '<button type="button" class="go" data-do="run">Run</button>' : ''}</div>`, {
    copy: async (b) => { await copyText(shown.cmd); copied(b); },
    ask: () => { closePop(); discuss(a.by, aboutLine(a.id, a.why || a.cmd)); },
    deny: () => askDeny(a),
    run: (b) => askRun(a, shown, b),
  });
}
function askDone(a) {
  const st = a.status === 'done' ? 'ran' : a.status === 'failed' ? `failed, exit ${a.exit}` : a.status;
  return `<details class="ask past" data-id="${esc(a.id)}" data-ts="${+new Date(a.created)}"><summary><b>${esc(askWho(a.by))}</b>'s ask ${esc(a.id)} ${esc(st)}${a.ms != null ? ` in ${Math.max(1, Math.round(a.ms / 1000))}s` : ''}</summary>
    <pre class="askcmd"><code>${showCmd(a.cmd).html}</code></pre>
    ${a.out != null ? `<pre class="askout">${esc(a.out || '(no output)')}</pre>` : ''}</details>`;
}
// Asks live in the Review tab; a chat only shows the waiting line (review.js), so clear any old stream cards.
function paintAsks(cw) {
  cw.querySelectorAll('.msgs > .ask').forEach((el) => el.remove());
  window.paintWaitBar?.(cw);
}
function paintAskBadge() {
  const b = $('#asksBtn'), n = ASK.list.length;
  b.hidden = !n; b.textContent = `${n} ask${n === 1 ? '' : 's'}`;
  b.title = n ? `Commands waiting for you: ${[...new Set(ASK.list.map((a) => askWho(a.by)))].join(', ')}` : '';
}
async function loadAsks() {
  const [list, all, can] = await Promise.all([api('/asks'), api('/asks?all=1'), api('/asks/can')]).catch(() => [null]);
  if (!Array.isArray(list)) return;
  const day = Date.now() - 864e5;
  ASK.list = list; ASK.can = can || { run: false }; ASK.recent = (all || []).filter((a) => a.status !== 'pending' && a.ended > day && ['done', 'failed', 'interrupted'].includes(a.status));
  paintAskBadge(); document.querySelectorAll('.cw').forEach(paintAsks); window.paintReview?.();
}
// Run uses a raw fetch: api() reloads the page on a 401, and a locked Run is one.
const askPost = (b) => fetch('/api/asks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()).catch(() => ({ error: 'Request failed' }));
async function askDeny(a) {
  if (!await askCode(`Deny ${askWho(a.by)}'s ask?`, `<p>${esc(askWho(a.by))} hears it was denied. It can't be run after this.</p>`, 'Deny', null)) return;
  const r = await unlocked(() => api('/asks', { op: 'deny', id: a.id }), 'Unlock to deny'); if (r === null) return;
  closePop(); if (r?.error) toast(r.error);
  return loadAsks();
}
async function askRun(a, shown, btn) {
  const r0 = risky(shown.cmd);
  if (!await askCode('Run this command?', `<p>Runs once, as you, in <code>${showCmd(shown.real || shown.cwd).html}</code>. ${esc(askWho(a.by))} gets the output.</p><pre class="askcmd"><code>${showCmd(shown.cmd).html}</code></pre>${r0.length ? `<p class="askrisk">Careful: ${esc(r0.join(', '))}.</p>` : ''}`, 'Run', null)) return;
  btn.disabled = true; // still says Run: the code may be asked for next
  const sha = await askSha(shown.cwd, shown.cmd);
  const r = await unlocked(() => askPost({ op: 'run', id: a.id, sha }), 'Unlock to run');
  if (r === null) { btn.disabled = false; return; }
  closePop();
  if (r?.error) { toast(r.error); return loadAsks(); }
  toast(`Running ${a.id}. ${askWho(a.by)} gets the output.`);
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-askopen]'); if (b) openAsk(b, b.dataset.askopen); });
$('#asksBtn').onclick = () => setView('merge');
loadAsks();
