// Review: picks, asks, watches and blocked squiggles live at the top of the Review tab (branches below), never in a chat.
// A chat shows one line: how many wait, and a button to Review. Every item names its squiggle (opens the 1:1) and links its task.
// The user's steps on waiting tasks are here too. CLI: needs, picks, asks, merges; room view review.
const RV = { blocked: [], alerts: [], watches: [], steps: [] };
const rvWho = (id) => S.sq[id]?.name || id;
// What a chat's line counts: the lead's chat counts everything, a 1:1 only what that squiggle filed.
function rvWaiting(id) {
  const lead = S.sq[id]?.lead, mine = (x) => lead || x.by === id;
  return { picks: PICK.list.filter(mine).length, asks: ASK.list.filter(mine).length, watches: RV.watches.filter(mine).length, steps: RV.steps.filter(mine).length };
}
// One bar for the 1:1 and Chat: the markup comes from here, each view only places it.
function waitBarHtml(id) {
  const { picks, asks, watches, steps } = rvWaiting(id), n = picks + asks + watches + steps;
  if (!n) return '';
  const parts = [picks && `${picks} pick${picks > 1 ? 's' : ''}`, asks && `${asks} ask${asks > 1 ? 's' : ''}`, watches && `${watches} watch${watches > 1 ? 'es' : ''}`, steps && `${steps} step${steps > 1 ? 's' : ''}`].filter(Boolean).join(', ');
  return `<span>${n} waiting for you: ${parts}</span><b>Review</b>`;
}
function setWaitBar(el, html) { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } }
function paintWaitBar(cw) {
  const html = waitBarHtml(cw.dataset.id);
  let el = cw.querySelector(':scope > .waitbar');
  if (!html) return el?.remove();
  if (!el) { el = document.createElement('button'); el.type = 'button'; el.className = 'waitbar'; cw.querySelector(':scope > .act')?.before(el); }
  setWaitBar(el, html);
}
const watchEvery = (w) => `every ${Math.round(w.every / 6e4)} min${w.timeout ? `, up to ${Math.round(w.timeout / 6e4) || 1} min a run` : ''}`;
// Ask <owner>: every Review item opens its filer's chat with the item already in the message box, so the user never
// copies an id. Same line as aboutText in needs.mjs, which `tell <squiggle> --about <item>` uses.
function aboutLine(kind, id, text) { let l = String(text || '').split('\n')[0].trim(); if (l.length > 90) l = `${l.slice(0, 89)}…`; return kind === 'blocked' ? `About your blocked status (${l}): ` : `About ${id}${l ? ` (${l})` : ''}: `; }
const askOwner = (by, kind, id, text) => (S.sq[by] ? `<button class="chip" type="button" data-about="${esc(aboutLine(kind, id, text))}" data-to="${esc(by)}">Ask ${esc(rvWho(by))}</button>` : '');
function watchCard(w) {
  const who = esc(rvWho(w.by));
  return `<div class="ask" data-id="${esc(w.id)}">
    <div class="askh"><button class="rvwho" type="button" data-one="${esc(w.by)}" title="Open ${who}'s 1:1">${who}</button> asks to run this by itself <small>${esc(w.id)}, ${esc(watchEvery(w))}${w.added ? ', wakes on new lines only' : ''}${w.task ? `, ${esc(w.task)}` : ''}</small></div>
    ${w.why ? `<p class="askwhy">${esc(w.why)}</p>` : ''}
    ${watchBody(w)}
    ${w.runsFor ? `<p class="asknote">Runs for ${esc(w.runsFor)}: output reaches a non-Claude model.</p>` : ''}
    <div class="askb">${ASK.can.run || ASK.can.local ? `<button class="chip primary" type="button" data-wa="approve" data-w="${esc(w.id)}">Approve</button>` : '<span class="asknote">Approve works only on the computer running the room.</span>'}<button class="chip" type="button" data-wa="drop" data-w="${esc(w.id)}">Drop</button>${askOwner(w.by, 'watch', w.id, w.why || w.cmd)}</div>
  </div>`;
}
// The user's step on a waiting task: what it's for, the step, More with the full steps, and Done. CLI: needs; task needs|after <id> done <n>.
const stepCard = (x, i) => `<div class="ask" data-id="${esc(x.id)}">
    <div class="askh"><button class="rvwho" type="button" data-one="${esc(x.by)}" title="Open ${esc(rvWho(x.by))}'s 1:1">${esc(rvWho(x.by))}</button> needs you to do this <small>${esc(x.id)}</small></div>
    <p class="askwhy rvfor">${esc(x.ask)}</p>
    <p class="askwhy rvdo">${stepText(x.text)}${stepMore({ t: x.text, more: x.more }, `${x.id}:${x.list === 'needs' ? 'need' : 'after'}:${x.n}`)}</p>
    <div class="askb"><button class="chip primary" type="button" data-sd="${i}">Done</button>${askOwner(x.by, 'step', `${x.id} step ${x.n}`, x.text.replace(/`/g, ''))}</div>
  </div>`;
// The step's own words go along, so a list its owner changed meanwhile never ticks the wrong one.
async function stepDid(b) {
  const x = RV.steps[b.dataset.sd]; if (!x) return;
  b.disabled = true;
  const r = await api('/tasks', { op: x.list, id: x.id, act: 'done', n: x.n, step: x.text }).catch(() => null);
  toast(r?.id ? `Done: ${x.id} step ${x.n}` : r?.error || 'Couldn’t save that step');
  if (r?.id) { RV.steps = RV.steps.filter((y) => y !== x); paintApprovals(); } else b.disabled = false;
  loadBlocked();
}
function paintReview() {
  const box = $('#rv'); if (!box) return;
  const p = PICK.list, a = ASK.list, ran = ASK.recent.slice(-5), bl = RV.blocked, al = RV.alerts, wa = RV.watches, st = RV.steps;
  const sec = (title, body) => `<section class="rvs"><h3>${title}</h3>${body}</section>`;
  const row = (by, text, kind, id) => `<div class="rvb"><p><button class="rvwho" type="button" data-one="${esc(by)}" title="Open ${esc(rvWho(by))}'s 1:1">${esc(rvWho(by))}</button>: ${esc(String(text || '').split('\n')[0])}</p>${askOwner(by, kind, id, text) || `<button class="chip" type="button" data-one="${esc(by)}">Open 1:1</button>`}</div>`;
  // Commands and watches act only on the room's computer: elsewhere they fold to one line, so branches stay in view.
  const cmds = a.length ? sec(`${a.length} command${a.length > 1 ? 's' : ''} to run`, a.map(askCard).join('')) : '';
  const watches = wa.length ? sec(`${wa.length} watch${wa.length > 1 ? 'es' : ''} to approve`, wa.map(watchCard).join('')) : '';
  const counts = [a.length && `${a.length} command${a.length > 1 ? 's' : ''}`, wa.length && `${wa.length} watch${wa.length > 1 ? 'es' : ''}`].filter(Boolean).join(', ');
  // Serious alerts its squiggle hasn't fixed in 2 hours lead the list.
  const html = (al.length ? sec(`${al.length} serious alert${al.length > 1 ? 's' : ''} open over 2 hours`, al.map((x) => row(x.by, `${x.text} (${x.id})`, 'alert', x.id)).join('')) : '')
    + (p.length ? sec(`${p.length} pick${p.length > 1 ? 's' : ''}`, `<div class="picks">${pickCard(p)}</div>`) : '')
    + (PICK.later.length ? `<details class="rvs rvlater"><summary>${PICK.later.length} pick${PICK.later.length > 1 ? 's' : ''} set for later</summary>${pickLaterList(PICK.later)}</details>` : '')
    + (st.length ? sec(`${st.length} step${st.length > 1 ? 's' : ''} for you`, st.map(stepCard).join('')) : '')
    + (!offHost() ? cmds + watches : counts ? `<details class="rvs rvhost"><summary>${counts} for the computer running the room</summary>${cmds}${watches}</details>` : '')
    + (bl.length ? sec(`${bl.length} blocked`, bl.map((s) => row(s.id, s.text, 'blocked', s.id)).join('')) : '')
    + (!al.length && !p.length && !a.length && !wa.length && !st.length && !bl.length ? '<p class="rvnone">No alerts, picks, steps, asks, watches or blocked squiggles.</p>' : '')
    + (ran.length ? `<details class="rvs rvran"><summary>Ran today (${ran.length})</summary>${ran.map(askDone).join('')}</details>` : '');
  if (box.dataset.html !== html) { const open = ['.rvran', '.rvhost', '.rvlater'].filter((s) => box.querySelector(s)?.open); box.innerHTML = html; box.dataset.html = html; open.forEach((s) => { const d = box.querySelector(s); if (d) d.open = true; }); window.linkTasks?.(box); }
  const n = al.length + p.length + a.length + wa.length + st.length;
  window.appCount?.('merge', n);
}
function paintApprovals() { paintReview(); document.querySelectorAll('.cw').forEach(paintWaitBar); window.paintChatLive?.(); }
// This page reads no merges from it, and listing them takes 20 to 50 s on a busy Mac: those waits filled the browser's connections
// and held messages back. One at a time for the same reason.
let blockedBusy = false;
async function loadBlocked() {
  if (blockedBusy) return; blockedBusy = true;
  const l = await api('/needs?merges=0').catch(() => null); blockedBusy = false; if (!Array.isArray(l)) return;
  RV.blocked = l.filter((n) => n.kind === 'blocked'); RV.alerts = l.filter((n) => n.kind === 'alert'); RV.watches = l.filter((n) => n.kind === 'watch'); RV.steps = l.filter((n) => n.kind === 'step'); paintApprovals();
}
// Same approve and drop calls as the Team card; the server re-checks the hash this card showed.
async function watchAct(b) {
  const w = RV.watches.find((x) => x.id === b.dataset.w); if (!w) return;
  const pre = `<pre class="askcmd"><code>${showCmd(w.cmd).html}</code></pre>`;
  if (b.dataset.wa === 'drop') {
    if (!await askCode(`Drop ${w.id}?`, `<p>It never runs.</p>${pre}`, 'Drop', null)) return;
    const r = await unlocked(() => api('/watches', { op: 'drop', id: w.id }), 'Unlock to drop'); if (r === null) return;
    if (!r?.error) loadBlocked();
    return toast(r?.error || `Dropped ${w.id}`);
  }
  if (!await askCode(`Approve ${w.id}?`, `<p>Runs by itself ${esc(watchEvery(w))}, as you, until dropped. ${esc(rvWho(w.by))} wakes when the output changes. Nothing else checks that it only reads: read it first.</p>${pre}`, 'Approve', null)) return;
  const r = await unlocked(() => api('/watches', { op: 'approve', id: w.id, hash: w.hash }), 'Unlock to approve'); if (r === null) return;
  if (!r?.error) loadBlocked();
  toast(r?.error || `Approved ${w.id}`);
}
document.addEventListener('click', (e) => {
  const wb = e.target.closest('#mergeView [data-wa]'); if (wb) return watchAct(wb);
  const sb = e.target.closest('#mergeView [data-sd]'); if (sb) return stepDid(sb);
  if (e.target.closest('.waitbar')) return setView('merge');
  const ab = e.target.closest('#mergeView [data-about]'); if (ab) { e.stopPropagation(); return discuss(ab.dataset.to, ab.dataset.about); }
  const o = e.target.closest('#mergeView [data-one]'); if (o) { e.stopPropagation(); oneOnOne(o.dataset.one); }
});
loadBlocked(); setInterval(loadBlocked, 20000);
paintApprovals();
