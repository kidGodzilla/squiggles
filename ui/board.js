// Goals (whiteboard) and Tasks (cork board), each in its own tab. Shares state with room.js (S, api, esc, avatarSVG, openChat).
const B = { goals: { active: [], hold: [], todo: [], done: [] }, tasks: [], fresh: new Set(), seen: false, view: 'room', rev: 'new',
  gfold: (() => { try { return new Set(JSON.parse(localStorage.agentsGoalFold || '[]')); } catch { return new Set(); } })(),
  gq: '', tq: '', tgoal: '', towner: '', tshow: 'open', tidy: (() => { try { return localStorage.agentsTidy !== '0'; } catch { return true; } })() };
const TIER_NAMES = { active: 'Active', hold: 'On hold', todo: 'Next up', done: 'Done' };
const COLS = [['todo', 'To do'], ['doing', 'Doing'], ['review', 'Review'], ['waiting', 'Waiting'], ['blocked', 'Blocked'], ['done', 'Done']];
const STALE_DAYS = 7;

// Dates are UTC days (toISOString): count from that day's UTC midnight, never below 0.
const daysSince = (d) => (d ? Math.max(0, Math.floor((Date.now() - Date.parse(d + 'T00:00:00Z')) / 864e5)) : 0);
const ago = (d) => { const n = daysSince(d); return n <= 0 ? 'today' : n < 14 ? `${n}d` : `${Math.round(n / 7)}w`; };
const allGoals = () => Object.values(B.goals).flat();
const goalById = (id) => allGoals().find((g) => g.id === id);
const colorOf = (goal) => { if (!goal) return 0; const i = allGoals().findIndex((g) => g.id === goal); return i < 0 ? (hash(goal) >>> 7) % 6 : (i % 5) + 1; };
const rot = (id) => (((hash(id) >>> 5) % 7) - 3) * 0.6;
const face = (id, uid) => (S.sq[id] ? `<span class="face" title="${esc(S.sq[id].name)}">${avatarSVG(persona(S.sq[id]), undefined, uid)}</span>` : '');
const ownerName = (id) => S.sq[id]?.name || id || 'Nobody';
const hit = (q, ...fields) => !q || fields.some((f) => String(f || '').toLowerCase().includes(q));
const hl = (text, q) => { const t = esc(text); if (!q) return t; const i = t.toLowerCase().indexOf(esc(q)); return i < 0 ? t : t.slice(0, i) + '<mark>' + t.slice(i, i + esc(q).length) + '</mark>' + t.slice(i + esc(q).length); };
const taskStale = (t) => (t.status === 'todo' || t.status === 'blocked' || t.status === 'review' || t.status === 'waiting') && daysSince(t.confirmed) >= STALE_DAYS;
const branchOf = (t) => (t.branch ? `${t.repo ? t.repo + ':' : ''}${t.branch}` : '');

// Reads landing out of order are dropped.
B.reads = 0; B.landed = { board: 0 };
// The page never holds the whole board: the open notes without their long text (cut: true), then what changes.
// The rest comes when something on screen needs it: the Tasks view (fillTasks), a link, card or editor (noteOf).
B.touched = new Map(); B.stamp = 0; B.none = new Set(); B.asking = new Map();
const held = (id) => B.tasks.find((t) => t.id === id);
const byId = (tasks) => tasks.sort((x, y) => x.id.slice(1) - y.id.slice(1));
function mergeBoard(b) {
  B.stamp++; B.total = b.total; B.last = b.last;
  const at = new Map(b.tasks ? [] : B.tasks.map((t) => [t.id, t]));
  if (b.tasks) { B.filled = false; B.found = null; B.none.clear(); } // the first reply, or the room restarted
  for (const t of b.changed || b.tasks) { at.set(t.id, t); B.touched.set(t.id, B.stamp); B.none.delete(t.id); }
  for (const id of b.gone || []) { at.delete(id); B.touched.set(id, B.stamp); }
  B.rev = b.rev; B.tasks = byId([...at.values()]);
}
// Notes asked for by name or filter. One a newer reply already changed or removed wins.
async function moreNotes(query) {
  const stamp = B.stamp, boot = String(B.rev).split('.')[0], b = await api('/board?' + query).catch(() => null);
  if (!b?.tasks || boot !== String(B.rev).split('.')[0]) return null;
  const at = new Map(B.tasks.map((t) => [t.id, t]));
  for (const t of b.tasks) { if ((B.touched.get(t.id) || 0) > stamp) continue; const o = at.get(t.id); if (!o || o.cut || !t.cut) at.set(t.id, t); }
  B.tasks = byId([...at.values()]); return b;
}
// Whole copies of these notes; each is asked for once at a time.
function wantNotes(ids) {
  const ask = ids.filter((id) => !B.none.has(id) && !B.asking.has(id) && (held(id) || { cut: true }).cut);
  if (ask.length) {
    const p = moreNotes(`ids=${ask.join(',')}`).then((b) => { if (b) for (const id of ask) if (!held(id)) B.none.add(id); return b; }).finally(() => ask.forEach((id) => B.asking.delete(id)));
    ask.forEach((id) => B.asking.set(id, p));
  }
  return Promise.all(ids.map((id) => B.asking.get(id)));
}
const noteOf = async (id) => { const t = held(id); if (t && !t.cut) return t; await wantNotes([id]); return held(id) || null; };
// What the Tasks view shows: open notes whole, then whatever All or Suggestions match.
const findKey = () => (B.tshow === 'all' || B.tshow === 'suggest' ? new URLSearchParams({ find: 1, show: B.tshow, q: B.tq, goal: B.tgoal, owner: B.towner }).toString() : '');
async function fillTasks() {
  if (B.view !== 'tasks') return;
  if (!B.filled && !B.filling) { B.filling = true; const b = await moreNotes('open'); B.filling = false; if (b) { B.filled = true; renderTasks(); } }
  const key = findKey(); if (!key || B.found?.key === key || B.finding === key) return;
  B.finding = key; if (B.tq) await new Promise((r) => setTimeout(r, 250));
  const b = key === findKey() ? await moreNotes(key) : null; if (B.finding === key) B.finding = '';
  if (b && key === findKey()) { B.found = { key, count: b.count ?? 0 }; renderTasks(); }
}
async function loadBoard() {
  const read = ++B.reads, b = await api(B.rev ? `/board?since=${B.rev}&lean` : '/board');
  if (read < B.landed.board || !(b?.tasks || b?.changed)) return;
  B.landed.board = read;
  const before = new Set(B.tasks.map((t) => t.id));
  B.goals = { active: [], hold: [], todo: [], done: [], ...b.goals }; mergeBoard(b);
  if (B.seen) for (const t of B.tasks) if (!before.has(t.id) && b.changed) B.fresh.add(t.id);
  B.seen = true;
  renderGoals(); renderTasks(); B.fresh.clear(); linkAll();
  if (B.view === 'team') { renderTeam(); loadHumans(); loadCost(); loadUsage(); loadWatches(); loadLeadq(); }
  if (B.view === 'calendar') loadCal();
  if (B.view === 'merge') loadMerges();
  if (B.view === 'tasks') loadStuck();
}
// A burst of changes is one read and one more after it, never a pile of them.
let boardBusy = false, boardAgain = false;
const boardSoon = async () => {
  if (boardBusy) { boardAgain = true; return; }
  boardBusy = true;
  try { do { boardAgain = false; await loadBoard(); } while (boardAgain); } catch (e) { console.error('board', e); } finally { boardBusy = false; }
};
window.onBoard = (ev) => { boardSoon(); if (B.view === 'merge') loadUploads(); window.onChatBoard?.(ev); };

// ---------- Goals: the whiteboard ----------
// Areas: ongoing responsibilities with no finish line sit in one strip above the columns, never in a tier.
const isArea = (g) => g.kind === 'area';
const openCount = (id) => B.tasks.filter((t) => t.goal === id && t.status !== 'done').length;
// Areas strip shows short names: 'SEO: example.com' is SEO, 'Personal site: example.com' is example.com. The tooltip keeps the full title.
const areaName = (t = '') => { const [a, b] = t.split(/:\s+/); t = (b && a.length > 4 ? b : a) || t; return !t || t.includes('.') ? t : t[0].toUpperCase() + t.slice(1); };
// Folding: a column heading or Areas folds that column, remembered per browser. CLI: room fold|unfold <column>.
const FOLDS = ['active', 'hold', 'todo', 'done', 'areas'];
function foldGoals(tier, on = !B.gfold.has(tier)) {
  tier = tier === 'next' ? 'todo' : tier; if (!FOLDS.includes(tier)) return;
  if (on) B.gfold.add(tier); else B.gfold.delete(tier);
  try { localStorage.agentsGoalFold = JSON.stringify([...B.gfold]); } catch {} renderGoals();
}
const foldHead = (tier, name, n) => `<button class="gfold" type="button" data-fold="${tier}" aria-expanded="${!B.gfold.has(tier)}" title="${B.gfold.has(tier) ? 'Show' : 'Fold'} ${name}"><span class="chev${B.gfold.has(tier) ? '' : ' on'}"><svg viewBox="0 0 12 12" width="12" height="12"><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>${name}${n == null ? '' : `<small>${n}</small>`}</button>`;
// Due: days left in words; past due says so.
function dueLine(d) {
  const n = Math.round((new Date(d + 'T00:00') - new Date(new Date().toDateString())) / 864e5), day = new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `<span class="gn gdue${n < 0 ? ' over' : ''}">${n < 0 ? `Overdue since ${day}` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `Due ${day}, in ${n} days`}</span>`;
}
// Refreshes keep each column's scroll: board events re-render often while squiggles edit notes, and an innerHTML rewrite resets scrollTop.
function setCols(el, html, list, key) {
  const tops = {}; for (const c of el.querySelectorAll(list)) { const k = c.closest(`[${key}]`)?.getAttribute(key); if (k) tops[k] = c.scrollTop; }
  el.innerHTML = html;
  for (const c of el.querySelectorAll(list)) { const k = c.closest(`[${key}]`)?.getAttribute(key); if (tops[k]) c.scrollTop = tops[k]; }
}
function renderGoals() {
  const q = B.gq.toLowerCase(), found = (g) => hit(q, g.title, g.note, ownerName(g.owner)); let shown = 0;
  const areas = allGoals().filter(isArea).sort((a, b) => openCount(b.id) - openCount(a.id)), aShown = areas.filter(found);
  $('#areas').hidden = !aShown.length;
  $('#areas').classList.toggle('folded', B.gfold.has('areas'));
  $('#areas').innerHTML = `<h3>${foldHead('areas', 'Areas', B.gfold.has('areas') ? aShown.length : null)}</h3>` + (B.gfold.has('areas') ? [] : aShown).map((g, i) => { const n = openCount(g.id);
    return `<button class="area" type="button" data-goal="${esc(g.id)}" title="${esc(g.title)}${g.owner ? `, ${esc(ownerName(g.owner))}` : ''}">${g.owner && S.sq[g.owner] ? face(g.owner, 'ar' + i + '_') : ''}<span class="an">${hl(areaName(g.title), q)}</span><span class="ac ${n ? '' : 'none'}">${n ? `${n} open` : 'Nothing open'}</span></button>`; }).join('');
  setCols($('#wbcols'), Object.entries(TIER_NAMES).map(([tier, name]) => {
    const all = B.goals[tier].filter((g) => !isArea(g)), list = all.filter(found); shown += list.length;
    return `<div class="wbcol ${tier}${B.gfold.has(tier) ? ' folded' : ''}" data-tier="${tier}"><h3>${foldHead(tier, name, all.length)}</h3><div class="glist">
      ${list.map((g) => {
        const stale = tier === 'active' && daysSince(g.last_confirmed) >= STALE_DAYS;
        const open = openCount(g.id);
        return `<div class="g ${stale ? 'stale' : ''}" draggable="true" data-goal="${esc(g.id)}">
          <span class="gt"><span class="gtt" title="${esc(g.title)}">${hl(g.title, q)}</span>${g.note ? `<span class="gn gnote" title="${esc(g.note)}">${hl(g.note, q)}</span>` : ''}${open ? `<span class="gn">${open} open note${open > 1 ? 's' : ''}</span>` : ''}${g.due && tier !== 'done' ? dueLine(g.due) : ''}</span>
          <span class="gm">${tier === 'done' ? '' : `<span class="gmerge ${g.merge}" title="${g.merge === 'open' ? 'Open: commits go to main' : 'Gated: a branch per task, merged from the Review tab'}">${g.merge === 'open' ? 'Open' : 'Gated'}</span>`}${g.owner && S.sq[g.owner] ? `<span class="nown" data-owner="${esc(g.owner)}" title="Ask ${esc(ownerName(g.owner))} about this goal">${face(g.owner, 'gf' + hash(g.id) + '_')}</span>` : ''}${ago(g.last_confirmed)}</span></div>`;
      }).join('')}
      ${tier !== 'done' ? `<button class="addg" data-addgoal="${tier}">+ add a goal</button>` : ''}</div></div>`;
  }).join(''), '.glist', 'data-tier');
  const cols = (w) => Object.keys(TIER_NAMES).map((t) => (B.gfold.has(t) ? 'max-content' : w)).join(' ');
  $('#wbcols').style.setProperty('--gcols', cols('minmax(0, 1fr)')); $('#wbcols').style.setProperty('--gcols-m', cols('220px'));
  const goals = allGoals().length - areas.length, both = `${goals} goal${goals === 1 ? '' : 's'}${areas.length ? `, ${areas.length} area${areas.length === 1 ? '' : 's'}` : ''}`;
  $('#gcount').textContent = q ? `${shown + aShown.length} of ${both}` : both;
}

// The user's load: today's actions and shipped tasks beside the 6-day average; the tooltip has each day. CLI: load [days].
async function loadLoad() {
  const d = await api('/load?days=7').catch(() => null), el = $('#gload'); if (!Array.isArray(d) || !el) return;
  const t = d.at(-1), past = d.slice(0, -1), avg = (k) => Math.round(past.reduce((n, r) => n + r[k], 0) / (past.length || 1));
  el.textContent = `Today: ${t.actions} actions by you, ${t.done} tasks shipped. Past 6 days: ${avg('actions')} and ${avg('done')} a day.`;
  el.title = d.map((r) => `${r.date}: ${r.actions} actions (${r.merges} merges, ${r.runs + r.denies} asks, ${r.messages} messages), ${r.done} shipped`).join('\n');
}

// ---------- Tasks: the cork board ----------
// Suggestions live in their own filter until the lead accepts one; then it's a normal note.
const isSug = (t) => t.kind === 'suggestion' && t.decision !== 'accepted';
function taskVisible(t) {
  if (B.tshow === 'stuck') return false; // its own list: opening a note from it moves to All
  if (B.tshow === 'suggest') return t.kind === 'suggestion' && hit(B.tq.toLowerCase(), t.title, t.evidence, t.why, ownerName(t.by));
  if (isSug(t)) return false;
  if (B.tgoal && t.goal !== B.tgoal) return false;
  if (B.towner && (t.owner || '') !== (B.towner === '-' ? '' : B.towner)) return false;
  if (!hit(B.tq.toLowerCase(), t.title, t.note, goalById(t.goal)?.title, ownerName(t.owner))) return false;
  if (B.tshow === 'stale') return taskStale(t);
  if (B.tshow === 'open') return t.status !== 'done' || daysSince(t.finished || t.confirmed) <= 7;
  return true;
}
// Stuck: rows from /api/stuck, the same list `stuck` prints and the lead reads. Fetched at most every 30 s.
B.stuck = []; B.stuckAt = 0;
async function loadStuck(force) {
  if (!force && Date.now() - B.stuckAt < 30e3) return;
  B.stuckAt = Date.now(); const l = await api('/stuck').catch(() => null); if (!l) return;
  B.stuck = l; if (B.view === 'tasks') renderTasks();
}
const STUCK_WORD = { blocked: 'Blocked', waiting: 'Waiting', doing: 'Doing', review: 'In review', asked: 'Asked for', after: 'After merge', needs: 'Before merge', parts: 'Parts done', cleared: 'Reason gone', owner: 'Owner paused', failed: 'Turn failed' };
const stuckRow = (x) => `<button class="srow" data-stuck="${esc(x.id)}"${x.kind === 'failed' ? ' data-who' : ''}><b>${x.age === 1 ? '1 day' : `${x.age} days`}</b><span>${esc(STUCK_WORD[x.kind] || x.kind)}</span><span>${esc(x.id)}${x.n ? ` step ${x.n}` : ''}</span><span>${esc(ownerName(x.owner) || '')}</span><em>${esc(x.text)}</em></button>`;
function renderStuck(cols) {
  const q = B.tq.toLowerCase(), l = B.stuck.filter((x) => (!B.tgoal || x.goal === B.tgoal) && (!B.towner || x.owner === (B.towner === '-' ? '' : B.towner)) && hit(q, x.id, x.text, ownerName(x.owner)));
  cols.classList.remove('none'); cols.classList.add('stuckv');
  cols.innerHTML = l.length ? l.map(stuckRow).join('') : '<div class="empty">Nothing is stuck.</div>';
  $('#tcount').textContent = `${l.length} stuck`;
}
function renderTasks() {
  const goalSel = $('#tgoal'), ownSel = $('#towner');
  goalSel.innerHTML = `<option value="">All goals</option>` + ['active', 'hold', 'todo', 'done'].flatMap((t) => B.goals[t]).map((g) => `<option value="${esc(g.id)}">${esc(g.title)}</option>`).join('');
  ownSel.innerHTML = `<option value="">Everyone</option><option value="-">Nobody</option>` + S.order.map((id) => `<option value="${esc(id)}">${esc(S.sq[id].name)}</option>`).join('');
  goalSel.value = B.tgoal; ownSel.value = B.towner;
  document.querySelectorAll('#tshow button').forEach((b) => b.classList.toggle('on', b.dataset.v === B.tshow));
  const stb = $('#tshow [data-v=stuck]'); if (stb) stb.textContent = B.stuck.length ? `Stuck ${B.stuck.length}` : 'Stuck';
  if (B.tshow === 'stuck') return renderStuck($('#corkcols'));
  $('#corkcols').classList.remove('stuckv');
  const vis = B.tasks.filter(taskVisible), cols = $('#corkcols');
  fillTasks();
  if (B.view === 'tasks' && B.filled) { const up = [...new Set(vis.map((t) => t.parent).filter((id) => id && !held(id) && !B.none.has(id) && !B.asking.has(id)))]; if (up.length) wantNotes(up).then(([b]) => b && renderTasks()); }
  // Filters that match nothing get one line, not five empty columns.
  const none = !vis.length && (B.tq || B.tgoal || B.towner);
  cols.classList.toggle('none', !!none);
  if (none) cols.innerHTML = B.tq ? `<div class="empty">No notes match “${esc(B.tq)}”.<button class="chip" data-tclear="q">Clear search</button></div>`
    : '<div class="empty">No notes match these filters.<button class="chip" data-tclear="f">Clear filters</button></div>';
  else setCols(cols, COLS.map(([st, name]) => {
    const list = vis.filter((t) => t.status === st);
    let body;
    if (B.tidy && !B.towner && B.tshow !== 'suggest') {
      // Tidy: each agent's notes collapse into one pile; loose (unowned) notes stay on the board.
      const piles = {}, loose = [];
      for (const t of list) (t.owner && S.sq[t.owner] ? (piles[t.owner] = piles[t.owner] || []) : loose).push(t);
      body = Object.entries(piles).map(([o, ts]) => pileHtml(o, ts, st)).join('') + loose.map(noteHtml).join('');
    } else body = list.map(noteHtml).join('');
    return `<div class="ccol" data-status="${st}"><h3><span>${name}<small>${list.length || ''}</small></span></h3><div class="notes">${body}</div></div>`;
  }).join(''), '.notes', 'data-status');
  linkTasks($('#corkcols'));
  const sb = $('#tshow [data-v=suggest]'), open = B.tasks.filter((t) => t.kind === 'suggestion' && !t.decision).length; if (sb) sb.textContent = open ? `Suggestions ${open}` : 'Suggestions';
  const found = B.found && B.found.key === findKey() ? B.found.count : 0; // All is the newest matches: typing finds older ones
  $('#tcount').textContent = found > vis.length ? `Newest ${vis.length} of ${found} notes` : `${vis.length} of ${B.total ?? B.tasks.length} notes`;
  $('#ttidy').classList.toggle('on', B.tidy); $('#ttidy').textContent = B.tidy ? 'Tidy: piles' : 'Tidy: off';
}
const kidsOf = (t) => B.tasks.filter((x) => x.parent === t.id);
function subLine(t) { const k = kidsOf(t); if (!k.length) return ''; const d = k.filter((x) => x.status === 'done').length; return `<div class="nsub"><span style="--p:${Math.round((d / k.length) * 100)}%"></span>${d}/${k.length} subtasks done</div>`; }
function pileHtml(owner, ts, st) {
  const s = S.sq[owner];
  return `<div class="pile c${colorOf(ts[0].goal)}" data-pile="${esc(owner)}" title="Open ${esc(s.name)}'s board">
    <div class="ph">${face(owner, 'pl' + st + owner + '_')}<b>${esc(s.name)}</b><span>${ts.length} note${ts.length > 1 ? 's' : ''}</span></div>
    ${ts.slice(0, 3).map((t) => `<div class="pt">${esc(t.title)}</div>`).join('')}${ts.length > 3 ? `<div class="pt more">+${ts.length - 3} more</div>` : ''}</div>`;
}
function sugHtml(t) {
  const ev = t.evidence ? (/^https?:\/\//.test(t.evidence) ? `<a href="${esc(t.evidence)}" target="_blank" rel="noopener">${esc(t.evidence)}</a>` : esc(t.evidence)) : '';
  const d = t.decision === 'accepted' ? `Accepted for ${esc(ownerName(t.owner))}` : t.decision === 'declined' ? `Declined: ${esc(t.why || '')}` : 'Waiting for the lead';
  const big = t.size === 'big' ? `<div class="nsplit">Big idea</div>` : '', vs = (t.voices || []).map((v) => `<div class="nev">${esc(ownerName(v.by))}: ${esc(v.text)}</div>`).join('');
  return `${big}<div class="nsug">Suggested by ${esc(ownerName(t.by))}${t.also?.length ? ` and ${t.also.map((x) => esc(ownerName(x))).join(', ')}` : ''}</div>${ev ? `<div class="nev">Evidence: ${ev}</div>` : ''}${vs}<div class="ndec ${t.decision || 'open'}">${d}</div>`;
}
function noteHtml(t) {
  const stale = taskStale(t), g = t.goal && goalById(t.goal), q = B.tq.toLowerCase();
  return `<div class="note c${colorOf(t.goal)} ${stale ? 'stale' : ''} ${t.status === 'done' ? 'done' : ''} ${B.fresh.has(t.id) ? 'new' : ''}"
      draggable="true" data-task="${esc(t.id)}" style="--r:${rot(t.id)}deg">
    ${t.parent ? `<div class="np">Part of: ${esc(B.tasks.find((x) => x.id === t.parent)?.title || t.parent)}</div>` : ''}
    <div class="nt">${hl(t.title, q)}</div>${t.note ? `<div class="nn">${hl(t.note, q)}</div>` : ''}
    ${t.kind === 'suggestion' ? sugHtml(t) : ''}${t.branch ? `<div class="nb" title="Branch">${esc(branchOf(t))}</div>` : ''}${t.split ? '<div class="nsplit">Needs splitting</div>' : ''}${t.alert === 'serious' && t.status !== 'done' ? '<div class="nsplit">Serious alert</div>' : ''}${subLine(t)}
    <div class="nf">${t.owner && S.sq[t.owner] ? `<span class="nown" data-owner="${esc(t.owner)}" title="Discuss with ${esc(ownerName(t.owner))}">${face(t.owner, 'nf' + t.id + '_')}</span>` : ''}<span class="age" title="Last confirmed ${esc(t.confirmed)}">${stale ? `${ago(t.confirmed)} old` : ago(t.created)}</span>${g ? `<span class="ng">${esc(g.title)}</span>` : ''}</div></div>`;
}
document.addEventListener('click', (e) => { const f = e.target.closest('[data-fold]'); if (f) foldGoals(f.dataset.fold); });
$('#gq').oninput = (e) => { B.gq = e.target.value; renderGoals(); syncUrl(); };
$('#tq').oninput = (e) => { B.tq = e.target.value; renderTasks(); syncUrl(); };
$('#corkcols').addEventListener('click', (e) => {
  const row = e.target.closest('[data-stuck]'); if (row) return 'who' in row.dataset ? oneOnOne(row.dataset.stuck) : openTaskNote(row.dataset.stuck);
  const c = e.target.closest('[data-tclear]'); if (!c) return;
  if (c.dataset.tclear === 'q') { B.tq = ''; $('#tq').value = ''; } else { B.tgoal = ''; B.towner = ''; }
  renderTasks(); syncUrl();
});
$('#tgoal').onchange = (e) => { B.tgoal = e.target.value; renderTasks(); syncUrl(); };
$('#towner').onchange = (e) => { B.towner = e.target.value; renderTasks(); syncUrl(); };
$('#ttidy').onclick = () => { B.tidy = !B.tidy; try { localStorage.agentsTidy = B.tidy ? '1' : '0'; } catch {} renderTasks(); };
$('#tshow').onclick = (e) => { const v = e.target.dataset.v; if (v) { B.tshow = v; renderTasks(); syncUrl(); if (v === 'stuck') loadStuck(true); } };

// ---------- drag and drop ----------
let drag = null;
for (const v of ['#goalsView', '#tasksView']) {
  const el = $(v);
  el.addEventListener('dragstart', (e) => {
    const n = e.target.closest('[data-task],[data-goal]'); if (!n) return;
    drag = n.dataset.task ? { task: n.dataset.task } : { goal: n.dataset.goal };
    n.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.dataset.task || n.dataset.goal);
  });
  el.addEventListener('dragend', (e) => { e.target.classList?.remove('dragging'); document.querySelectorAll('.over').forEach((x) => x.classList.remove('over')); });
  el.addEventListener('dragover', (e) => {
    const col = drag && e.target.closest(drag.task ? '.ccol' : '.wbcol'); if (!col) return;
    e.preventDefault(); document.querySelectorAll('.over').forEach((x) => x !== col && x.classList.remove('over')); col.classList.add('over');
  });
  el.addEventListener('drop', async (e) => {
    const d = drag; drag = null; if (!d) return;
    if (d.task) {
      const col = e.target.closest('.ccol'); if (!col) return; e.preventDefault();
      // Waiting needs who or what it waits on: the sheet opens with that field instead of moving it bare.
      if (col.dataset.status === 'waiting') { const n = document.querySelector(`[data-task="${d.task}"]`); if (n) editTask(n, true); return; }
      const t = B.tasks.find((x) => x.id === d.task); const was = t?.status; if (t) t.status = col.dataset.status; renderTasks();
      const r = await api('/tasks', { op: 'move', id: d.task, status: col.dataset.status }); if (r?.error) { toast(r.error); if (t) t.status = was; renderTasks(); loadBoard(); } else AUD.click();
    } else {
      const col = e.target.closest('.wbcol'); if (!col) return; e.preventDefault();
      const items = [...col.querySelectorAll('.g')].filter((x) => x.dataset.goal !== d.goal);
      const index = items.filter((x) => x.getBoundingClientRect().top + x.offsetHeight / 2 < e.clientY).length;
      await api('/goals', { op: 'move', id: d.goal, tier: col.dataset.tier, index }); AUD.click();
    }
  });
  el.addEventListener('click', (e) => {
    const add = e.target.closest('[data-addgoal]'); if (add) return addGoal(add);
    if (e.target.closest('[data-addnote]')) return addNote();
    const pile = e.target.closest('[data-pile]'); if (pile) { B.towner = pile.dataset.pile; renderTasks(); return; }
    const o = e.target.closest('[data-owner]'); if (o) {
      const t = B.tasks.find((x) => x.id === o.closest('[data-task]')?.dataset.task), g = goalById(o.closest('[data-goal]')?.dataset.goal);
      return discuss(o.dataset.owner, t ? `About ${t.id}${t.branch ? ` (${t.branch})` : ''}: ` : g ? `About the goal "${g.title}": ` : '');
    }
    const n = e.target.closest('[data-task]'); if (n && !n.querySelector('textarea')) return editTask(n);
    const g = e.target.closest('.g[data-goal],.area[data-goal]'); if (g) return editGoal(g);
    if (!e.target.closest('input,select,.seg')) closePop();
  });
}
// A confirm (#dask) opens over the modal that asked: Escape cancels it first, and clicks in it keep the modal.
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if ($('#dask').classList.contains('on')) $('#daskForm [data-a=no]')?.click(); else closePop(); });
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#pop,#dask,[data-task],.g,.area,.tlink')) closePop(); });

// Tab goes round inside the open dialog, the confirm first, and never to the page behind it.
document.addEventListener('keydown', (e) => {
  const box = $('#dask').classList.contains('on') ? $('#daskForm') : $('#pop').matches('.modal.on') ? $('#pop') : null;
  if (e.key !== 'Tab' || !box) return;
  const stops = [...box.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')].filter((x) => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length);
  const cur = document.activeElement, end = e.shiftKey ? stops[0] : stops.at(-1);
  if (box.contains(cur) && cur !== end && !(e.shiftKey && cur === box)) return;
  e.preventDefault(); (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
});

function addGoal(btn) {
  const tier = btn.dataset.addgoal, input = document.createElement('input');
  input.className = 'inline'; input.placeholder = 'New goal'; btn.replaceWith(input); input.focus();
  const done = async (save) => { const title = input.value.trim(); input.onblur = null; if (save && title) await api('/goals', { op: 'add', title, tier }); else renderGoals(); };
  input.onkeydown = (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
  input.onblur = () => done(true);
}
function addNote() {
  if (B.tshow === 'stale') { B.tshow = 'open'; renderTasks(); }
  const notes = document.querySelector('.ccol[data-status="todo"] .notes'), n = document.createElement('div');
  n.className = `note c${colorOf(B.tgoal)} new`; n.style.setProperty('--r', '-1deg');
  n.innerHTML = '<textarea placeholder="What needs doing?"></textarea>'; notes.prepend(n); notes.scrollTop = 0;
  const ta = n.querySelector('textarea'); ta.focus();
  const done = async (save) => { const title = ta.value.trim(); ta.onblur = null; if (save && title) await api('/tasks', { op: 'add', title, goal: B.tgoal || undefined, owner: B.towner && B.towner !== '-' ? B.towner : undefined, by: me().id }); else renderTasks(); };
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); } if (e.key === 'Escape') done(false); };
  ta.onblur = () => done(true);
}

// ---------- popover editors ----------
const ownerOptions = (cur) => `<option value="">Nobody</option>` + S.order.map((id) => `<option value="${esc(id)}" ${cur === id ? 'selected' : ''}>${esc(S.sq[id].name)}</option>`).join('');
const goalOptions = (cur) => `<option value="">No goal</option>` + ['active', 'hold', 'todo'].flatMap((t) => B.goals[t]).map((g) => `<option value="${esc(g.id)}" ${cur === g.id ? 'selected' : ''}>${esc(g.title)}</option>`).join('');
// Shared editor: a centred dialog with a title and ×, a phone bottom sheet; only the body scrolls.
// Callers mark the footer row class="mft" (destructive left, primary right). o.peek keeps the anchored glance (task links).
let popFrom = null;   // what opened the dialog: closing puts the keyboard back there
function showPop(anchor, html, wire, o = {}) {
  const pop = $('#pop');
  if (o.peek) popFrom = null; else if (!pop.contains(anchor)) popFrom = anchor;
  pop.removeAttribute('style'); pop.className = 'pop'; pop.scrollTop = 0;
  if (o.peek) {
    $('#popScrim').classList.remove('on'); pop.innerHTML = html; pop.classList.add('on');
    const r = anchor.getBoundingClientRect(), w = pop.offsetWidth; let x = r.right + 12, y = r.top;
    if (x + w > innerWidth - 8) x = r.left - w - 12;
    if (x < 8) { x = Math.min(Math.max(8, r.left), innerWidth - w - 8); y = r.bottom + 8; }
    pop.style.left = Math.max(8, x) + 'px'; pop.style.top = Math.max(60, Math.min(innerHeight - pop.offsetHeight - 10, y)) + 'px';
    return wire(pop);
  }
  pop.innerHTML = `<div class="mhd"><h2>${esc(o.title || '')}</h2><button type="button" class="x" aria-label="Close" data-x>×</button></div><div class="mbd">${html}</div>`;
  const foot = pop.querySelector('.mbd > .mft'); if (foot) pop.append(foot);
  pop.classList.add('modal', 'on'); pop.classList.toggle('sm', !!o.sm);
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-modal', 'true'); $('#popScrim').classList.add('on');
  for (const ta of pop.querySelectorAll('textarea.grow')) { const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; }; fit(); ta.oninput = fit; }
  wire(pop);
  const x = pop.querySelector('[data-x]'); x.addEventListener('click', (e) => { e.stopPropagation(); closePop(); });
  if (!matchMedia('(pointer: coarse)').matches) pop.querySelector('.mbd :is(input,textarea)')?.focus();
}
function closePop() {
  const was = $('#pop').matches('.modal.on'), from = popFrom, k = ['more', 'askopen'].find((x) => from?.dataset?.[x]);
  $('#pop').classList.remove('on', 'tpop-on'); $('#popScrim').classList.remove('on'); popFrom = null;
  if (was && from) (from.isConnected || !k ? from : document.querySelector(`[data-${k}="${CSS.escape(from.dataset[k])}"]`))?.focus?.({ preventScroll: true });   // a repaint may have replaced the row
}
$('#popScrim').onclick = closePop;
function editGoal(el) {
  const g = goalById(el.dataset.goal); if (!g) return;
  const open = openCount(g.id), area = isArea(g);
  showPop(el, `<label>${area ? 'Area' : 'Goal'}</label><input id="pgT" value="${esc(g.title)}">
    <label>Kind</label><div class="seg" id="pgK"><button type="button" data-k="goal" class="${area ? '' : 'on'}">Goal</button><button type="button" data-k="area" class="${area ? 'on' : ''}">Area</button></div>
    <div class="khint">${area ? 'Areas have no finish line, so they never go to Done or get a "still on?".' : 'Goals finish. Make it an area if it never will.'}</div>
    <label>Owner</label><select id="pgO">${ownerOptions(g.owner)}</select>
    <label>Note</label><textarea id="pgN" class="grow" rows="6" placeholder="Optional">${esc(g.note || '')}</textarea>
    <label>Repos (space separated)</label><input id="pgR" value="${esc((g.repos || []).join(' '))}" placeholder="~/project">
    ${area ? '' : `<label>Due</label><input id="pgD" type="date" value="${esc(g.due || '')}">`}
    <label>Merge policy</label><select id="pgM"><option value="gated" ${g.merge !== 'open' ? 'selected' : ''}>Gated: branch per task, you merge</option><option value="open" ${g.merge === 'open' ? 'selected' : ''}>Open: commits go to main</option></select>
    <div class="row">${area ? '' : '<button data-a="confirm">Still on</button><button data-a="done">Mark done</button>'}<button data-a="notes">Its notes (${open})</button><button data-a="chat">${g.owner ? 'Chat with owner' : 'Ask the lead'}</button></div>
    <div class="mft"><button class="bad" data-a="drop">Erase</button><button class="go" data-a="save">Save</button></div>`, (pop) => {
    pop.onclick = async (e) => {
      const k = e.target.closest('[data-k]'); if (k) { pop.querySelectorAll('[data-k]').forEach((b) => b.classList.toggle('on', b === k)); return; }
      const a = e.target.dataset.a; if (!a) return;
      if (a === 'save') await api('/goals', { op: 'edit', id: g.id, title: pop.querySelector('#pgT').value.trim() || g.title, owner: pop.querySelector('#pgO').value, note: pop.querySelector('#pgN').value.trim(), repos: pop.querySelector('#pgR').value.trim(), merge: pop.querySelector('#pgM').value, kind: pop.querySelector('#pgK .on').dataset.k, ...(pop.querySelector('#pgD') ? { due: pop.querySelector('#pgD').value } : {}) });
      if (a === 'confirm') { await api('/goals', { op: 'confirm', id: g.id }); toast(`Confirmed: ${g.title}`); }
      if (a === 'done') { await api('/goals', { op: 'move', id: g.id, tier: 'done' }); AUD.ding(); }
      if (a === 'drop') await api('/goals', { op: 'drop', id: g.id });
      if (a === 'notes') { B.tgoal = g.id; B.tq = ''; $('#tq').value = ''; B.tshow = 'open'; setView('tasks'); }
      if (a === 'chat') { const who = g.owner && S.sq[g.owner] ? g.owner : leadId(); if (who) openChat(who); }
      closePop();
    };
    pop.querySelector('#pgT').onkeydown = (e) => { if (e.key === 'Enter') pop.querySelector('[data-a=save]').click(); };
  }, { title: area ? 'Edit area' : 'Edit goal' });
}
function editTask(el, wait = false) {
  const t = held(el.dataset.task); if (!t) return;
  // Save sends every field, so the whole note has to be here first.
  if (t.cut) return void noteOf(t.id).then((w) => { const n = el.isConnected ? el : document.querySelector(`#corkcols [data-task="${t.id}"]`); if (w && !w.cut && n) editTask(n, wait); else toast('Couldn’t open that note. Try again'); });
  showPop(el, `<label>Note</label><textarea id="ptT" class="grow">${esc(t.title)}</textarea>
    <label>Goal</label><select id="ptG">${goalOptions(t.goal)}</select>
    <label>Claimed by</label><select id="ptO">${ownerOptions(t.owner)}</select>
    <label>Branch (repo:branch when the goal has several repos)</label><input id="ptB" value="${esc(branchOf(t))}" placeholder="feature/thing">
    <div class="row sts">${COLS.map(([st, n]) => `<button data-st="${st}" class="${t.status === st ? 'cur' : ''}">${n}</button>`).join('')}</div>
    <div id="ptWr"${t.status === 'waiting' || wait ? '' : ' hidden'}><label for="ptWn">Waiting on (customer, vendor)</label><input id="ptWn" value="${t.status === 'waiting' ? esc(t.note || '') : ''}" placeholder="Who or what, then press Waiting"></div>
    ${kidsOf(t).length ? `<label>Subtasks</label><div class="subs">${kidsOf(t).map((k) => `<div class="sub ${k.status}" data-sub="${esc(k.id)}">${k.status === 'done' ? '<s>' + esc(k.title) + '</s>' : esc(k.title)} <em>${esc(COLS.find(([s]) => s === k.status)[1])}</em></div>`).join('')}</div>` : ''}
    ${t.kind === 'suggestion' && !t.decision ? `<label>Suggestion from ${esc(ownerName(t.by))}: accept with the goal and owner above, or decline with a reason</label><textarea id="ptW" placeholder="Why not (sent to ${esc(ownerName(t.by))}), or a comment"></textarea>
    <div class="row"><button class="go" data-a="accept">Accept</button><button class="bad" data-a="decline">Decline</button><button data-a="back">Comment</button></div>` : ''}
    <label>Split into subtasks (one per line)</label><textarea id="ptS" placeholder="First small piece&#10;Second small piece"></textarea>
    <div class="row"><button data-a="split">Split now</button><button data-a="mark" class="${t.split ? 'cur' : ''}">${t.split ? 'Marked: needs splitting' : 'Split later'}</button></div>
    <div class="row"><button data-a="confirm">Still needed</button>${t.owner ? '<button data-a="release">Release</button><button data-a="chat">Chat with owner</button>' : ''}</div>
    <div class="mft"><button class="bad" data-a="drop">Tear off</button><button class="go" data-a="save">Save</button></div>
    <div class="mmeta">Added ${esc(t.created)}${t.by ? ` by ${esc(ownerName(t.by))}` : ''} · confirmed ${esc(t.confirmed)}</div>`, (pop) => {
    if (wait) setTimeout(() => pop.querySelector('#ptWn').focus());
    pop.onclick = async (e) => {
      const sub = e.target.closest('[data-sub]'); if (sub) { closePop(); const n = document.querySelector(`[data-task="${sub.dataset.sub}"]`); if (n) { n.scrollIntoView({ block: 'center', behavior: 'smooth' }); editTask(n); } return; }
      const st = e.target.dataset.st, a = e.target.dataset.a; if (!st && !a) return;
      const branch = pop.querySelector('#ptB').value.trim();
      const wr = pop.querySelector('#ptWr'), wn = pop.querySelector('#ptWn'), why = wn.value.trim();
      if (st === 'waiting' && (wr.hidden || !why)) { if (!wr.hidden) toast('Say who or what it waits on'); wr.hidden = false; wn.focus(); return; }
      if (st) { const r = await api('/tasks', { op: 'move', id: t.id, status: st, ...(st === 'review' ? { branch } : {}), ...(st === 'waiting' ? { note: why } : {}) }); if (r?.error) { toast(r.error); pop.querySelector('#ptB').focus(); return; } }
      if (a === 'save') { const r = await api('/tasks', { op: 'edit', id: t.id, title: pop.querySelector('#ptT').value.trim() || t.title, goal: pop.querySelector('#ptG').value, owner: pop.querySelector('#ptO').value, ...(branch !== branchOf(t) ? { branch } : {}) }); if (r?.error) { toast(r.error); return; } }
      if (a === 'accept' || a === 'decline') {
        const w = pop.querySelector('#ptW'), body = a === 'accept' ? { goal: pop.querySelector('#ptG').value, owner: pop.querySelector('#ptO').value } : { why: w.value.trim() };
        const r = await api('/tasks', { op: a, id: t.id, by: me().id, ...body }); if (r?.error) { toast(r.error); (a === 'decline' ? w : pop.querySelector(body.goal ? '#ptO' : '#ptG')).focus(); return; }
      }
      if (a === 'back') { const w = pop.querySelector('#ptW'), r = await api('/tasks', { op: 'back', id: t.id, by: me().id, text: w.value.trim() }); if (r?.error) { toast(r.error); w.focus(); return; } } // a voice on a suggestion, CLI suggestion back
      if (a === 'confirm') await api('/tasks', { op: 'confirm', id: t.id });
      if (a === 'release') await api('/tasks', { op: 'edit', id: t.id, owner: '' });
      if (a === 'split') { const titles = pop.querySelector('#ptS').value.split('\n').map((x) => x.trim()).filter(Boolean); if (!titles.length) { pop.querySelector('#ptS').focus(); return; } await api('/tasks', { op: 'split', id: t.id, titles, by: me().id }); }
      if (a === 'mark') await api('/tasks', { op: 'edit', id: t.id, split: !t.split });
      if (a === 'drop') await api('/tasks', { op: 'drop', id: t.id });
      if (a === 'chat') openChat(t.owner);
      closePop();
    };
  }, { title: 'Edit note' });
}

// ---------- Merge: branches in review across gated goals ----------
B.merges = [];
// The listing can take ~40s: say so until the first answer lands.
async function loadMerges() {
  if (!B.mloaded) $('#mcount').textContent = 'Loading branches…';
  const wp = api('/worktrees').catch(() => []), m = await api('/merges').catch(() => null); if (!Array.isArray(m)) { if (!B.mloaded) $('#mcount').textContent = 'Couldn’t load branches'; toast(m?.error || 'merge queue unavailable'); return; }
  const w = await wp; B.mloaded = true; B.merges = m; B.worktrees = Array.isArray(w) ? w : []; renderMerges();
}
// Merges that haven't reached GitHub: with `uploads on` each merge uploads its repo's main; one that can't says why, with Retry. CLI: merges, merge upload <repo>.
B.uploads = []; B.upread = 0;
async function loadUploads() {
  const n = ++B.upread, l = await api('/uploads').catch(() => null); if (n !== B.upread || !Array.isArray(l)) return;
  B.uploads = l; renderUploads();
}
function renderUploads() {
  const bad = B.uploads.filter((u) => u.status === 'failed').length;
  $('#mup').innerHTML = B.uploads.length ? `<h3 class="wth">Uploads to GitHub <span>${bad ? `${bad} didn’t go through` : 'running'}</span></h3>${B.uploads.map((u) => u.status === 'failed'
    ? `<div class="mupl bad"><b>${esc(repoName(u.repo))}</b><span>Merged here, not on GitHub: ${esc(u.why)}</span><button class="chip" data-upload="${esc(u.repo)}">Retry</button></div>`
    : `<div class="mupl"><b>${esc(repoName(u.repo))}</b><span>Uploading</span></div>`).join('')}` : '';
}
$('#mup').onclick = async (e) => {
  const b = e.target.closest('[data-upload]'); if (!b) return; e.stopPropagation();
  const repo = b.dataset.upload; b.disabled = true; b.textContent = 'Uploading';
  const r = await unlocked(() => api('/merges', { op: 'upload', repo, by: me().id }), 'Unlock uploads').catch(() => ({ error: 'Upload request failed' }));
  if (r) toast(r.ok ? `${repoName(repo)} is on GitHub` : r.error || `${repoName(repo)} not uploaded: ${r.why}`);
  loadUploads();
};
const repoName = (p) => String(p || '').replace(/\/+$/, '').split('/').pop();
B.mopen = new Set(); B.aopen = new Set(); B.smore = new Map();
function renderMerges() {
  const list = B.merges, g = (id) => goalById(id)?.title || id || '', stale = list.filter((m) => m.stale).length;
  $('#mcount').textContent = list.length ? `${list.length} branch${list.length > 1 ? 'es' : ''} waiting${stale ? `, ${stale} stale` : ''}` : 'Nothing waiting';
  if (!list.length) { $('#mq').innerHTML = '<div class="empty">Nothing in review. Squiggles put branches here with task move &lt;id&gt; review &lt;branch&gt; "&lt;test result&gt;".</div>' + afterHtml() + worktreesHtml(); return; }
  const row = (m) => {
    const nc = m.conflicts?.length || 0, open = B.mopen.has(m.id), why = m.error || (nc ? `Conflicts with ${m.base}: send it back` : m.head === m.branch ? `${repoName(m.repo)} has ${m.branch} checked out: switch it away first` : '');
    const ab = m.error ? '' : `${m.ahead} ahead${m.behind ? `, ${m.behind} behind` : ''}${m.into ? ` of ${m.into}` : ''}`, left = (m.needs || []).filter((x) => !x.done).length;
    const acts = `<button data-a="diff" ${m.error ? 'disabled' : ''}>Diff</button><button data-a="back">Send back</button><button class="go" data-a="merge" ${why ? 'disabled' : ''} title="${esc(why || `Merge into ${m.base}, delete the branch, mark done`)}">Merge</button>`;
    return `<tr class="mrow ${open ? 'open' : ''} ${m.error ? 'err' : ''}" data-merge="${esc(m.id)}">
      <td class="mid">${esc(m.id)}${m.stale ? ` <span class="mtag" title="In review ${m.age} days">Stale</span>` : ''}</td>
      <td class="mtt" title="${esc(m.ask || m.title)}">${nc ? `<span class="mtag mneed mconf" title="${esc(m.conflicts.join('\n'))}">Conflicts</span>` : ''}${left ? `<span class="mtag mneed" title="${esc(m.needs.filter((x) => !x.done).map((x) => x.rewrite ? 'A step being rewritten' : x.t).join('\n'))}">Needs ${left}</span>` : ''}<span>${esc(m.ask || m.title)}</span></td>
      <td class="mrepo" title="${esc([m.repo, ...(m.others || []).map((o) => o.repo)].join('\n'))}">${esc([m.repo, ...(m.others || []).map((o) => o.repo)].map(repoName).join(' + '))}</td>
      <td class="mab">${ab}</td>
      <td class="mres ${m.error ? 'bad' : m.result ? '' : 'none'}" title="${esc(m.error || m.result)}">${m.error ? esc(m.error) : m.result ? esc(m.result) : 'No test result'}</td>
      <td class="mown">${m.owner ? `<button class="mowner" data-a="owner" title="Ask ${esc(ownerName(m.owner))}">${face(m.owner, 'mg' + m.id + '_')}</button>` : ''}</td>
      <td class="macts">${acts}</td>
    </tr>${open ? `<tr class="mdet"><td colspan="7"><div class="mdbox">
      ${askLine(m)}
      <p class="mdt">${esc(m.title)}</p>
      ${stepsHtml(m.needs, 'need', 'Before merging', m.id)}${stepsHtml(m.after, 'after', 'After merging', m.id)}
      <dl><dt>Goal</dt><dd>${esc(g(m.goal))}</dd><dt>Branch</dt><dd><code>${esc(m.repo)}:${esc(m.branch)}</code></dd>
      ${m.others?.length ? `<dt>Also merges</dt><dd>${m.others.map((o) => `<code>${esc(o.repo)}:${esc(o.branch)}</code>${o.error ? ` ${esc(o.error)}` : `, ${o.ahead} ahead of ${esc(o.base)}`}`).join('<br>')}</dd>` : ''}
      ${nc ? `<dt>Conflicts</dt><dd>${m.conflicts.map((f) => `<code>${esc(f)}</code>`).join(', ')}</dd>` : ''}
      ${m.error ? '' : `<dt>Base</dt><dd>${esc(m.base)}${m.into ? ' (the branch it was cut from)' : ''} <button class="quiet mbase" data-a="base" title="Merge into another branch">Change</button>, ${ab}${m.dirty ? `, ${m.dirty} uncommitted file${m.dirty > 1 ? 's' : ''} in the repo` : ''}</dd>`}
      <dt>Test result</dt><dd>${esc(m.error || m.result || 'None on the note')}</dd><dt>In review</dt><dd>since ${esc(m.reviewed || '')} (${m.age <= 0 ? 'today' : `${m.age}d`})${m.owner ? `, by ${esc(ownerName(m.owner))}` : ''}</dd>
      ${m.sha ? `<dt>Reviewed commit</dt><dd><code>${esc(m.sha)}</code>${m.shipped?.length ? `, shipped by ${m.shipped.map((x) => `${esc(ownerName(x.by))} ${esc(x.date)}`).join(', ')}` : ''}</dd>` : ''}
      ${m.log?.length ? `<dt>Commits</dt><dd><code class="mlog">${esc(m.log.join('\n'))}</code></dd>` : ''}</dl>
      ${m.desktop || m.compare ? `<p class="mlinks">${m.desktop ? `<a href="${esc(m.desktop)}">Open in GitHub Desktop</a>` : ''}${m.compare ? `<a href="${esc(m.compare)}" target="_blank" rel="noopener">View on GitHub</a>` : m.desktop ? '<span title="The branch is not on GitHub">Not on GitHub yet</span><button class="quiet" data-a="push" title="Push this branch to GitHub: fast-forward only, never main on a gated repo">Push</button>' : ''}</p>` : ''}
      <div class="macts mdacts">${m.owner ? `<button data-a="owner">Ask ${esc(ownerName(m.owner))}</button>` : ''}${acts}</div></div></td></tr>` : ''}`;
  };
  $('#mq').innerHTML = `<table class="mtab"><thead><tr><th class="mid">Task</th><th>Title</th><th class="mrepo">Repo</th><th class="mab">Commits</th><th class="mres">Test result</th><th class="mown">Owner</th><th></th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>` + afterHtml() + worktreesHtml();
  fitDetail(); linkTasks($('#mq')); linkTasks($('#rv'));
}
// The ask: what it is, why, and what the user decides, in the owner's words; the name opens their 1:1. The row shows it in
// place of the title; the open row leads with it, the title below.
function askLine(m) {
  const who = m.owner ? `<button class="rvwho" type="button" data-one="${esc(m.owner)}" title="Open ${esc(ownerName(m.owner))}'s 1:1">${esc(ownerName(m.owner))}</button>` : '';
  return `<p class="mask${m.ask ? '' : ' none'}">${m.ask ? `${who}${who ? ': ' : ''}${esc(m.ask)}` : `No ask yet${who ? `: ${who} writes one with task edit ${esc(m.id)} ask` : ''}`}</p>`;
}
// An open row spans only the visible columns: spanning hidden ones adds columns that squeeze Title.
function fitDetail() {
  const n = [...document.querySelectorAll('#mq .mtab:not(.wtab) thead th')].filter((th) => getComputedStyle(th).display !== 'none').length;
  document.querySelectorAll('#mq .mdet > td').forEach((td) => { td.colSpan = n || 7; });
}
addEventListener('resize', fitDetail);
// The user's steps around the button, ticked here or with task needs|after <id> done <n>.
// Only the checkbox ticks: clicking the text is reading it. The rows and their modal: steps.js.
// Merged tasks with after-merge steps left. CLI: merges lists them too.
function afterHtml() {
  const t = B.tasks.filter((x) => x.status === 'done' && x.after?.some((n) => !n.done)); if (!t.length) return '';
  const his = t.reduce((n, x) => n + x.after.filter((y) => stepOpen(y) && stepHis(y)).length, 0);
  return `<h3 class="wth">After merging <span>${his ? `${his} yours` : 'none yours'}</span></h3><div class="mafter">${t.map((x) => `<div class="mabox ${B.aopen.has(x.id) ? 'open' : ''}" data-merge="${esc(x.id)}">${stepsHtml(x.after, 'after', `${esc(x.id)} ${esc(x.title)}`, x.id)}</div>`).join('')}</div>`;
}
// Worktrees: every extra worktree in the goals' repos and the task that owns it. CLI: worktrees.
function worktreesHtml() {
  const w = B.worktrees || [], orphans = w.filter((x) => x.orphan).length; if (!w.length) return '';
  const home = (p) => p.replace(/^\/Users\/[^/]+/, '~');
  return `<h3 class="wth">Worktrees <span>${w.length}${orphans ? `, ${orphans} without a task` : ''}</span></h3><table class="mtab wtab"><thead><tr><th>Task</th><th>Folder</th><th>Branch</th><th>State</th><th>Owner</th></tr></thead><tbody>${w.map((x) => `<tr>
    <td class="mid">${x.orphan ? '<span class="mtag">Orphan</span>' : esc(x.task)}</td>
    <td title="${esc(x.path)}"><code>${esc(home(x.path))}</code></td>
    <td title="${esc(x.branch)}">${x.plain ? 'None' : `<code>${esc(x.branch || 'detached')}</code>`}</td>
    <td class="wst">${[x.task ? esc(x.status) : '', x.dirty ? `${x.dirty} uncommitted` : '', x.missing ? 'folder gone' : '', x.plain ? 'not a working worktree' : '', x.home ? '' : 'not in ~/wt'].filter(Boolean).join(', ')}</td>
    <td class="mown">${x.owner ? face(x.owner, 'wt' + hash(x.path) + '_') : ''}</td></tr>`).join('')}</tbody></table>`;
}
function diffHtml(text) {
  return text.split('\n').map((l) => { const c = l.startsWith('+++') || l.startsWith('---') ? 'f' : l.startsWith('diff ') ? 'f' : l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : l.startsWith('@@') ? 'h' : ''; return c ? `<span class="${c}">${esc(l)}</span>` : esc(l); }).join('\n');
}
// Diff view: Merge beside the title, commits and files fold to 5 lines, the diff gets the rest of the height.
const fold = (lines, cls) => `<div class="dfold ${cls}">${lines.length > 5 ? `<pre class="dl">${esc(lines.slice(0, 5).join('\n'))}</pre><pre class="dl dall">${esc(lines.join('\n'))}</pre><button data-a="more" data-n="${lines.length}">Show all ${lines.length}</button>` : `<pre class="dl">${esc(lines.join('\n'))}</pre>`}</div>`;
async function openDiff(id) {
  const d = await api(`/merges/${encodeURIComponent(id)}/diff`); if (d?.error) return toast(d.error);
  const m = B.merges.find((x) => x.id === id), why = m && (m.error || (m.head === m.branch ? `${repoName(m.repo)} has ${m.branch} checked out: switch it away first` : ''));
  const stat = String(d.stat || '').split('\n').filter(Boolean), sum = stat.pop() || '';
  const box = $('#diffBody');
  box.innerHTML = `<div class="dh"><h2>${esc(d.title)}</h2>${m ? `<button class="go" data-a="dmerge" ${why ? 'disabled' : ''} title="${esc(why || `Merge into ${m.base}, delete the branch, mark done`)}">Merge</button>` : ''}<span class="sp"></span><button data-a="close">Close</button></div>
    <details class="dmeta" open><summary>${esc(repoName(d.repo))}:${esc(d.branch)} → ${esc(d.base)}, ${d.log.length} commit${d.log.length === 1 ? '' : 's'}${sum ? `, ${esc(sum.trim())}` : ''}</summary>
      ${d.log.length ? fold(d.log, 'dcommits') : ''}${stat.length ? fold(stat, 'dstat') : ''}</details><pre class="dpatch">${diffHtml(d.diff) || '(no changes)'}</pre>`;
  box.onclick = (e) => {
    const a = e.target.dataset.a;
    if (a === 'close') closeDiff();
    if (a === 'more') { const f = e.target.closest('.dfold'), on = f.classList.toggle('all'); e.target.textContent = on ? 'Show less' : `Show all ${e.target.dataset.n}`; }
    if (a === 'dmerge' && m) mergeBranch(m, e.target).then((ok) => ok && closeDiff());
  };
  $('#diffBox').classList.add('on'); B.diff = id; syncUrl();
}
// The open diff is in the URL (?view=merge&diff=<task>).
function closeDiff(sync = true) { $('#diffBox').classList.remove('on'); B.diff = ''; if (sync) syncUrl(); }
async function mergeBranch(m, btn) {
  if (!confirm(`Merge ${repoName(m.repo)}:${m.branch} into ${m.base}? The branch is deleted and the task marked done.`)) return false;
  btn.disabled = true; btn.textContent = 'Merging';
  const r = await unlocked(() => api('/merges', { op: 'merge', id: m.id, by: me().id }), 'Unlock merges').catch(() => ({ error: 'Merge request failed' })); if (r === null) { btn.disabled = false; btn.textContent = 'Merge'; return false; } if (r?.error) { toast(r.error); btn.disabled = false; btn.textContent = 'Merge'; loadMerges(); return false; }
  AUD.ding(); toast(!r.merged?.length ? `Already on ${r.base}; task done` : `Merged ${m.branch} ${r.merged?.length > 1 ? `into ${r.merged.length} repos` : `at ${r.sha}`}${r.uploading?.length ? ', uploading to GitHub' : ''}`); loadMerges(); loadUploads(); return true;
}
$('#diffBox').onclick = (e) => { if (e.target.id === 'diffBox') closeDiff(); };
// Merge review now: a meeting where the squiggles with branches in review present them. CLI: meet merges.
$('#mmeet').onclick = async () => {
  const r = await api('/meetings', { op: 'merges', by: me().id });
  if (r?.error) return toast(r.error);
  toast(`Merge review on: ${r.presenters.map((id) => S.sq[id]?.name || id).join(', ')}`);
};
$('#mrefresh').onclick = async () => {
  const r = await api('/merges', { op: 'refresh' });
  if (r?.closed?.length) toast(`Closed ${r.closed.map((c) => `${c.id} (${c.why})`).join(', ')}`);
  return loadMerges();
};
// box: the row's checkbox, or Done in the step's modal, which sends the step's words along (step).
async function tickMergeStep(a, id, box) {
  const r = await api('/tasks', { op: a === 'need' ? 'needs' : 'after', id, act: box.checked ? 'done' : 'undo', n: Number(box.dataset.n), ...(box.step ? { step: box.step } : {}) }).catch(() => null);
  if (!r?.id) toast(r?.error || 'Couldn’t save that step');
  else if (a === 'after') { const t = B.tasks.find((x) => x.id === id); if (t) { t.after = r.after; renderMerges(); } }
  return a === 'after' ? loadBoard() : loadMerges();
}
$('#mergeView').onclick = async (e) => {
  // Buttons in the expanded row (the only ones on phone) belong to the row above it.
  const a = e.target.closest('[data-a]')?.dataset.a, det = e.target.closest('.mdet'), row = e.target.closest('[data-merge]') || (a && det?.previousElementSibling);
  const more = e.target.closest('[data-more]'); if (more) return openStep(more, more.dataset.more);
  if (e.target.closest('[data-about]')) return; // review.js opens the owner's chat
  if (!row) return;
  // An After merging box opens to its full title; selecting text to read it doesn't toggle.
  if (!a && e.target.closest('.mabox')) { if (e.target.closest('label') || getSelection().toString()) return; const id = row.dataset.merge; B.aopen.has(id) ? B.aopen.delete(id) : B.aopen.add(id); return renderMerges(); }
  if (!a) { if (e.target.closest('button,a,label')) return; const id = row.dataset.merge; B.mopen.has(id) ? B.mopen.delete(id) : B.mopen.add(id); return renderMerges(); }
  const id = row.dataset.merge, m = B.merges.find((x) => x.id === id);
  if (a === 'diff') return openDiff(id);
  // The owner opens a 1:1 with the item in the message box. CLI: room chat <id> "<text>".
  if (a === 'owner') return discuss(m.owner, `About ${m.id} (${repoName(m.repo)}:${m.branch}): `);
  if (a === 'back') {
    const pre = m.conflicts?.length ? `Conflicts with ${m.base} in ${m.conflicts.join(', ')}: rebase or merge ${m.base} in and resolve.` : '';
    const note = prompt(`Send "${m.title}" back to ${ownerName(m.owner)}. What should change?`, pre); if (!note || !note.trim()) return;
    const r = await api('/merges', { op: 'back', id, note: note.trim(), by: me().id }); if (r?.error) return toast(r.error);
    toast(`Sent back to ${ownerName(m.owner)}`); return loadMerges();
  }
  // CLI: task base <id> <branch>|auto.
  if (a === 'base') {
    const b = prompt(`Merge ${m.branch} into which branch? "auto" picks the one it was cut from.`, m.base); if (!b || !b.trim() || b.trim() === m.base) return;
    const r = await api('/tasks', { op: 'base', id, branch: b.trim() }); if (r?.error) return toast(r.error);
    toast(`${id} merges into ${r.base || 'the default branch'}`); return loadMerges();
  }
  // Push: the branch to its GitHub origin through the server's checks (push.mjs). CLI: push <repo> <branch>.
  if (a === 'push') {
    e.target.disabled = true; e.target.textContent = 'Pushing';
    const r = await unlocked(() => api('/push', { repo: m.repo, branch: m.branch }), 'Unlock pushes').catch(() => ({ error: 'Push request failed' }));
    if (r?.error) toast(r.error); else if (r) toast(r.ok ? `${m.branch}: ${r.result}` : `${m.branch} not pushed: ${r.result}`);
    return loadMerges();
  }
  if (a === 'merge') return mergeBranch(m, e.target);
  if (a === 'need' || a === 'after') return tickMergeStep(a, id, e.target);
};

// ---------- Team: every squiggle, what it cares about and guards, how it runs ----------
const charterLine = (c, label) => (String(c || '').match(new RegExp(label + ':\\s*([^\\n]+)', 'i')) || [])[1] || '';
const cadence = (m) => (!m ? 'Only when asked' : m % 1440 === 0 ? (m === 1440 ? 'Daily' : `Every ${m / 1440} days`) : m % 60 === 0 ? `Every ${m / 60}h` : `Every ${m}m`);
const modelName = (m) => ({ opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', 'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'gpt-6.1-sol': 'Codex 6.1 Sol' })[m] || S.modelNames?.[m] || m || 'Opus 5.5';
// Spend per squiggle: cost ledger over 7 days, refreshed when Team shows (at most once a minute). CLI: cost [days].
B.cost = {}; B.costAt = 0;
async function loadCost() { if (Date.now() - B.costAt < 6e4) return; B.costAt = Date.now(); const r = await api('/cost?days=7'); if (Array.isArray(r)) { B.cost = Object.fromEntries(r.map((x) => [x.id, x])); renderTeam(); } }
// Usage: the weekly limit from the provider's own readings, and shares of Claude use. The limit in the summary; past weeks and per-squiggle use when opened. Information only. CLI: usage [days].
B.usageAt = 0;
const weekPct = (v) => { if (v == null) return 'None'; const p = v * 100; return !p ? '0%' : p < 0.05 ? 'Under 0.1%' : p >= 10 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`; };
function renderUsage() { // again on each Team render: on a cold load the numbers can land before the squiggle names
  const u = B.usage, el = $('#usage'); if (!u?.weeks?.length || !el) return;
  const now = Date.now(), l = u.limits?.seven_day, live = l && !l.stale, weeks = u.weeks, w = weeks.at(-1), prev = weeks.at(-2);
  const wk = weekPct, used = (x) => (x?.limit != null ? `${Math.round(x.limit * 100)}%` : 'No reading');
  const n = (v) => v.toLocaleString('en-US'), pc = (v) => `${Math.round(v * 100)}%`, day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const resets = live && new Date(l.resetsAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  const through = live ? Math.min(1, Math.max(0, 1 - (l.resetsAt - now) / (7 * 864e5))) : 0;
  const pace = live && through > 0.05 ? l.used / through : null; // straight line from the week so far
  const meter = (v, tick) => `<span class="ugbar"${tick == null ? '' : ` title="${pc(v)} of the limit used, ${pc(tick)} of the week gone"`}><i style="width:${Math.min(100, v * 100)}%"></i>${tick == null ? '' : `<u style="left:${tick * 100}%"></u>`}</span>`;
  const sum = live ? `<span class="ugk">Claude weekly limit</span><b>${pc(l.used)}</b>${meter(l.used, through)}<span class="ugr">Resets ${esc(resets)}</span>` : `<span class="ugk">Claude weekly limit</span><span class="ugr">No current reading</span>`;
  const head = `${sum}<span class="ugs">${n(w.merged)} merged${w.perMerged == null ? '' : `, ${wk(w.perMerged)} each`}</span>`;
  const tile = (k, v, was) => `<div class="ugt"><span>${k}</span><b>${v}</b><small>${esc(was)}</small></div>`;
  const row = (x) => `<tr><td>${day(x.from)} to ${day(x.to)}${x.soFar ? ' <small>so far</small>' : ''}</td><td class="ugl">${x.limit == null ? 'No reading' : `${meter(x.limit)}${pc(x.limit)}`}</td><td class="ugh">${n(x.finished)}</td><td>${n(x.merged)}</td><td>${wk(x.perMerged)}</td></tr>`;
  const paid = u.squiggles.filter((s) => s.share > 0), top = paid[0]?.share || 1, free = u.squiggles.filter((s) => !s.share);
  const sq = (s) => { const made = s.share - s.nothingShare, some = s.nothingShare >= 5e-4, tip = `${ownerName(s.id)}: ${wk(s.share)} of Claude use over ${s.turns} turns, ${wk(s.nothingShare)} produced nothing, ${s.reread ?? 0} read per 1 written`;
    return `<div class="ugq" title="${esc(tip)}"><span>${esc(ownerName(s.id))}</span><span class="ugst"><i style="width:${made / top * 100}%"></i>${some ? `<em style="width:${s.nothingShare / top * 100}%"></em>` : ''}</span><b>${wk(s.share)}</b><small>${some ? `${wk(s.nothingShare)} nothing` : ''}</small></div>`; };
  const t = u.turns, html = `${(B.usageProviders || []).map((p) => `<p class="ugp">${esc(p.text)}</p>`).join('')}<p class="ugp">${!live ? 'No limit reading this week yet.' : `The week is ${pc(through)} through.${pace == null ? '' : pace >= 1 ? ' At this pace the limit runs out before it resets.' : ` At this pace it ends near ${pc(pace)}.`}`}</p>
    <div class="ugts">${tile('Used so far', used(w), `${used(prev)} last week`)}${tile('Finished', n(w.finished), `${n(prev?.finished ?? 0)} last week`)}${tile('Merged', n(w.merged), `${n(prev?.merged ?? 0)} last week`)}${tile('Per merged task', wk(w.perMerged), `${wk(prev?.perMerged)} last week`)}</div>
    <h4>Last ${weeks.length} limit weeks</h4>
    <div class="ugw"><table><thead><tr><th>Week</th><th class="ugl">Limit used</th><th class="ugh">Finished</th><th>Merged</th><th>Per merged</th></tr></thead><tbody>${weeks.slice().reverse().map(row).join('')}</tbody></table></div>
    <h4>Use by squiggle, last ${u.days} days</h4>
    <p class="ugp">${wk(t.nothing.share)} of Claude use produced nothing. <span class="ugkey"><i></i>Produced something</span> <span class="ugkey"><em></em>Produced nothing</span></p>
    <div class="ugqs">${paid.map(sq).join('')}</div>
    ${free.length ? `<p class="ugn">Not on the Claude limit: ${esc(free.map((s) => ownerName(s.id)).join(', '))}.</p>` : ''}
    <p class="ugn">${esc(u.text?.definition || '')} Rereading: ${u.tokens?.reread ?? 0} tokens read per 1 written.</p>`;
  if (head !== B.usageHead) $('#usageSum').innerHTML = B.usageHead = head;
  if (html !== B.usageHtml) $('#usageBody').innerHTML = B.usageHtml = html;
  el.hidden = false;
}
async function loadUsage() {
  renderUsage();
  if (Date.now() - B.usageAt < 6e4) return; B.usageAt = Date.now();
  await Promise.all([
    api('/usage?days=7&providers=0').then((usage) => {
      if (usage?.weeks) { B.usage = usage; renderUsage(); }
    }).catch(() => {}),
    api('/usage/providers').then((providers) => {
      if (Array.isArray(providers)) { B.usageProviders = providers; renderUsage(); }
    }).catch(() => {}),
  ]);
}
const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`);
const spend = (c) => (c.cost ? `$${c.today.toFixed(2)} today, $${c.cost.toFixed(2)} in 7 days` : `${tokens(c.in + c.out)} tokens in 7 days`);
// Team card detail row: data-k lets the phone hide charter lines; title keeps the full text of a clamped field.
const dd = (k, label, text) => `<dt data-k="${k}">${label}</dt><dd data-k="${k}" title="${esc(text)}">${esc(text)}</dd>`;
function renderTeam() {
  renderUsage();
  const q = ($('#teamq').value || '').trim().toLowerCase();
  const all = S.order.map((id) => S.sq[id]).filter(Boolean);
  const rank = (s) => (s.paused ? 2 : { blocked: 0, rethink: 1 }[s.status] ?? 2);
  const list = all.filter((s) => hit(q, s.id, s.name, s.role, s.charter, s.cwd)).sort((a, b) => rank(a) - rank(b));
  $('#teamcount').textContent = `${all.length} on the team${q ? `, ${list.length} shown` : ''}`;
  $('#teamList').innerHTML = list.map((s) => {
    const owns = allGoals().filter((g) => g.owner === s.id && g.tier !== 'done').map((g) => g.title);
    const care = charterLine(s.charter, 'What you care about'), guard = charterLine(s.charter, 'What you guard');
    const st = s.paused ? 'Paused' : statusWord(s) || 'Idle';
    return `<div class="tm ${s.paused ? 'paused' : rank(s) < 2 ? 'stuck' : ''}" data-sq="${esc(s.id)}" tabindex="0" title="Open a 1:1 with ${esc(s.name)}">
      <div class="tmh">${face(s.id, 'tm' + s.id + '_')}<div><b>${esc(s.name)}${s.lead && !/lead/i.test(s.name) ? ' (lead)' : ''}</b><small title="${esc(s.role)}">${esc(s.role)}</small></div><span class="tmst ${s.paused ? '' : esc(s.status || '')}">${esc(st)}</span></div>
      ${s.note ? `<div class="tmnote" title="${esc(s.note)}">${esc(s.note)}</div>` : ''}
      <dl>${care ? dd('care', 'Cares about', care) : ''}${guard ? dd('guard', 'Guards', guard) : ''}
        ${dd('goals', 'Goals', owns.length ? owns.join(', ') : 'None')}
        ${dd('runs', 'Runs', `${s.wakes ? `Wakes ${s.wakes}` : cadence(s.every)}, ${modelName(s.model)}${s.permissionMode && s.permissionMode !== 'auto' ? `, ${s.permissionMode}` : ''}`)}
        ${B.cost[s.id] ? dd('spend', 'Spend', spend(B.cost[s.id])) : ''}
        <dt data-k="cwd">Works in</dt><dd data-k="cwd" title="${esc(s.cwd || '~')}"><code>${esc(s.cwd || '~')}</code></dd></dl>
      ${leadRows(s.id)}${watchRows(s.id)}
      <div class="acts"><button data-a="one">1:1</button><button data-a="chat">Chat</button><button data-a="wake">Wake</button><button data-a="meet">Meet</button><button data-a="edit">Settings</button></div>
    </div>`;
  }).join('') || '<div class="empty">Nobody matches.</div>';
}
// Watches: each squiggle's model-free checks, with Approve and Drop. CLI: watches, watch add|drop.
B.watches = {};
async function loadWatches() { const r = await api('/watches'); if (Array.isArray(r)) { B.watches = {}; for (const w of r) (B.watches[w.owner] ||= []).push(w); if (B.view === 'team') renderTeam(); } }
const WATCH_STATE = { pending: 'Waiting for your approval', on: 'On', failing: 'Failing', paused: 'Paused' };
function watchRows(id) {
  const l = B.watches[id]; if (!l?.length) return '';
  return `<div class="tmw"><h5>Watches</h5>${l.map((w) => `<div class="tmwr${w.state === 'pending' ? ' pend' : ''}"><div>${w.state === 'pending' ? watchBody(w) : `<code title="${esc(w.cmd)}">${esc(w.cmd)}</code>`}<small>${esc(WATCH_STATE[w.state] || w.state)}, every ${Math.round(w.every / 6e4)} min${w.timeout ? `, up to ${Math.round(w.timeout / 6e4) || 1} min a run` : ''}${w.added ? ', wakes on new lines only' : ''}${w.lastRun ? `, ran ${esc(when(w.lastRun))}` : ''}${w.why ? `. ${esc(w.why)}` : ''}</small>${w.ignore && w.state !== 'pending' ? `<small>Ignoring <code>/${esc(w.ignore)}/</code></small>` : ''}${w.runsFor ? `<small>Runs for ${esc(w.runsFor)}: output reaches a non-Claude model</small>` : ''}</div>${w.state !== 'pending' ? '' : canRun() ? `<button data-a="wapprove" data-w="${esc(w.id)}" data-h="${esc(w.hash || '')}" title="Run this exact command on its schedule. Nothing else checks that it only reads: read it first.">Approve</button>` : `<small>${offHere('Approve')}</small>`}<button data-a="wdrop" data-w="${esc(w.id)}" title="Drop this watch">Drop</button></div>`).join('')}</div>`;
}
// What the lead checks before the owner sees it: asks to run and their steps. CLI: needs lead; ask pass|back; task needs|after <id> pass|back <n>.
B.leadq = [];
async function loadLeadq() { const r = await api('/needs?lead=1').catch(() => null); if (Array.isArray(r)) { const was = JSON.stringify(B.leadq); B.leadq = r; if (B.view === 'team' && was !== JSON.stringify(r)) renderTeam(); } }
function leadRows(id) {
  if (!B.leadq.length || !S.sq[id]?.lead) return '';
  return `<div class="tmw"><h5>Waiting for ${esc(S.sq[id].name)}'s check</h5>${B.leadq.map((x, i) => `<div class="tmwr pend"><div><p>${esc(x.text)}</p>${x.cmd ? `<code class="full">${esc(x.cmd)}</code><small>in ${esc(x.cwd)}</small>` : ''}${x.more ? `<p class="full">${esc(x.more)}</p>` : ''}<small>${x.kind === 'ask' ? 'Command' : 'Step'} from ${esc(S.sq[x.by]?.name || x.by || 'someone')}${x.for ? ` for ${esc(x.for)}` : ''}</small><small>Tried: ${esc(x.tried || 'not said')}</small><small>Asked: ${esc(x.asked || 'not said')}</small></div><button class="chip" type="button" data-a="lpass" data-i="${i}">Pass to me</button><button class="chip" type="button" data-a="lback" data-i="${i}">Send back</button></div>`).join('')}</div>`;
}
async function leadCheck(x, act) {
  const note = act === 'back' ? prompt('Who should do it, and what? Like "Remy: run it on the server"') : undefined; if (act === 'back' && !note) return;
  const r = await unlocked(() => (x.kind === 'ask' ? api('/asks', { op: act, id: x.id, note }) : api('/tasks', { op: x.list, id: x.id, act, n: x.n, step: x.text, text: note })), 'Unlock to check it'); if (r === null) return;
  if (!r?.error) loadLeadq(); toast(r?.error || (act === 'pass' ? `Passed ${x.id}` : `Sent back ${x.id}`));
}
// People: the humans who use the room (humans.json). The owner first; click one to edit. CLI: humans, human add|edit|remove.
B.humans = [];
async function loadHumans() { const r = await api('/humans'); if (r?.humans) { B.humans = r.humans; renderPeople(); paintMe(); if (typeof paintCodes === 'function') paintCodes(); } }
function humanFace(h) {
  const a = h.avatar || '', hue = [...h.id].reduce((n, c) => n + c.charCodeAt(0), 0) * 47 % 360;
  return /^(https:|data:image\/)/.test(a) ? `<span class="hface"><img src="${esc(a)}" alt=""></span>`
    : `<span class="hface" style="background:hsl(${hue} 45% 32%)">${esc(a || [...h.name][0]?.toUpperCase() || '?')}</span>`;
}
function renderPeople() {
  const list = B.humans.map((h) => `<button class="hm" data-human="${esc(h.id)}" title="Edit ${esc(h.name)}">${humanFace(h)}<b>${esc(h.name)}</b></button>`).join('');
  $('#peopleList').innerHTML = `<h4>People</h4>` + list;
  $('#setPeople').innerHTML = list + `<button class="chip" data-human-add>+ Person</button>`;
}
function editHuman(anchor, id) {
  const h = id && B.humans.find((x) => x.id === id);
  showPop(anchor, `<label>Name</label><input id="hmN" value="${esc(h?.name || '')}" placeholder="Their name">
    <label>Avatar (emoji, up to 4 letters, or an image link)</label><input id="hmA" value="${esc(h?.avatar || '')}" placeholder="Empty: their initial">
    <div class="mft">${h && h.id !== 'owner' ? '<button class="bad" data-a="remove">Remove</button>' : ''}<button class="go" data-a="save">${h ? 'Save' : 'Add'}</button></div>`, (pop) => {
    pop.onclick = async (e) => {
      const a = e.target.dataset.a; if (!a) return;
      let r;
      if (a === 'save') { const f = { name: pop.querySelector('#hmN').value.trim(), avatar: pop.querySelector('#hmA').value.trim() }; r = await unlocked(() => api('/humans', h ? { op: 'edit', id: h.id, ...f } : { op: 'add', ...f }), 'Unlock this browser'); if (r === null) return; if (!r?.error) toast(h ? `Saved ${r.name}` : `Added ${r.name}`); }
      if (a === 'remove') { if (!confirm(`Remove ${h.name}?`)) return; r = await unlocked(() => api('/humans', { op: 'remove', id: h.id }), 'Unlock this browser'); if (r === null) return; if (!r?.error) toast(`Removed ${h.name}`); }
      if (r?.error) return toast(r.error);
      closePop(); loadHumans();
    };
  }, { title: h ? 'Edit person' : 'Add person', sm: true });
}
// Who's at this browser: asked on joining when there's more than one human, switched from the top bar. Messages carry it.
S.me = localStorage.getItem('agents.me') || '';
const me = () => B.humans.find((h) => h.id === S.me) || B.humans[0] || { id: 'owner', name: 'You', avatar: '' };
const whoButtons = () => B.humans.map((h) => `<button class="hm" data-me="${esc(h.id)}">${humanFace(h)}<b>${esc(h.name)}</b></button>`).join('');
function paintMe() {
  const several = B.humans.length > 1 && !PASS.person, m = me(), ask = several && !B.humans.some((h) => h.id === S.me);
  $('#meBtn').hidden = !several; $('#meBtn').innerHTML = `${humanFace(m)}<span class="nm">${esc(m.name)}</span>`; $('#meBtn').title = `You're ${m.name}. Switch`;
  $('#joinWho').hidden = !ask; $('#joinBtn').hidden = ask;
  if (ask) $('#joinWho .who').innerHTML = whoButtons();
}
function setMe(id) { S.me = id; localStorage.setItem('agents.me', id); paintMe(); }
$('#joinWho').onclick = (e) => { const b = e.target.closest('[data-me]'); if (b) { setMe(b.dataset.me); listen(); load(); $('#joinBtn').click(); } };
$('#meBtn').onclick = (e) => showPop(e.currentTarget, `<div class="who">${whoButtons()}</div>`, (pop) => {
  pop.onclick = (ev) => { const b = ev.target.closest('[data-me]'); if (b) { setMe(b.dataset.me); location.reload(); } };
}, { title: 'Who is using this browser?', sm: true });
loadHumans();
$('#teamPerson').onclick = (e) => editHuman(e.currentTarget);
$('#peopleList').onclick = $('#setPeople').onclick = (e) => { const b = e.target.closest('[data-human],[data-human-add]'); if (b) editHuman(b, b.dataset.human); };
// The page holds two lines of each charter; the first search fetches the rest.
let wholeTeam = null;
$('#teamq').oninput = () => {
  renderTeam(); if (!$('#teamq').value.trim() || !Object.values(S.sq).some((s) => s.cut)) return;
  wholeTeam ??= api(`/squiggles?${asMe()}`).then((l) => { for (const s of Array.isArray(l) ? l : []) if (S.sq[s.id]) Object.assign(S.sq[s.id], { charter: s.charter, cut: false }); renderTeam(); }).catch(() => toast('Search covers names and roles only: charters didn’t load.')).finally(() => { wholeTeam = null; });
};
$('#teamHire').onclick = () => openNew();
$('#teamList').onclick = async (e) => {
  const card = e.target.closest('[data-sq]'); if (!card) return;
  const id = card.dataset.sq, a = e.target.dataset.a;
  if (a === 'chat') return openChat(id);
  if (a === 'edit') return openSheet(id);
  if (a === 'meet') return meetNowPop(e.target, id);
  if (a === 'lpass' || a === 'lback') return leadCheck(B.leadq[e.target.dataset.i], a.slice(1));
  if (a === 'wapprove') { const { w, h } = e.target.dataset; const r = await unlocked(() => api('/watches', { op: 'approve', id: w, hash: h }), 'Unlock to approve'); if (r === null) return; if (!r?.error) loadWatches(); return toast(r?.error || `Approved ${w}`); }
  if (a === 'wdrop') { const w = e.target.dataset.w; if (!confirm(`Drop watch ${w}?`)) return; const r = await unlocked(() => api('/watches', { op: 'drop', id: w }), 'Unlock to drop'); if (r === null) return; if (!r?.error) loadWatches(); return toast(r?.error || `Dropped ${w}`); }
  if (a === 'wake') { const r = await api(`/squiggles/${id}/wake`, { why: 'Asked from the room' }); return toast(r?.error || `Woke ${S.sq[id].name}`); }
  oneOnOne(id);
};
$('#teamList').onkeydown = (e) => { const c = e.target.closest?.('[data-sq]'); if (e.key === 'Enter' && c === e.target) oneOnOne(c.dataset.sq); };

// ---------- calendar: meetings with squiggles, plus goal due dates ----------
// Desktop: a week as an hour grid that fills the window (hours scroll inside), or a month; phones keep the day list.
// CLI: room view calendar week|month.
const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const mondayOf = (d) => { const m = new Date(d); m.setHours(0, 0, 0, 0); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
const monthOf = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
B.week = mondayOf(new Date()); B.month = monthOf(new Date()); B.cal = { meetings: [], upcoming: [] };
B.calMode = (() => { try { return localStorage.agentsCalMode === 'month' ? 'month' : 'week'; } catch { return 'week'; } })();
const CAL_PHONE = matchMedia('(max-width: 760px)'), calMonth = () => B.calMode === 'month' && !CAL_PHONE.matches;
const REPEAT_WORD = { once: '', daily: 'Every day', weekdays: 'Weekdays', weekly: 'Every week' };
// First day shown and how many: a month shows the whole weeks it touches (5 or 6).
function calSpan() {
  if (!calMonth()) return [B.week, 7];
  const first = mondayOf(B.month), last = new Date(B.month.getFullYear(), B.month.getMonth() + 1, 0);
  return [first, Math.round((mondayOf(last) - first) / 864e5) + 7];
}
async function loadCal() {
  const [from, n] = calSpan(), r = await api(`/meetings?from=${ymd(from)}T00:00&days=${n}`);
  if (r?.error || !r?.upcoming) { $('#calWeek').innerHTML = `<p class="calempty">${esc(r?.error || 'Calendar unavailable: restart the server to load it.')}</p>`; return; }
  B.cal = r; renderCal();
}
function setCalMode(m) {
  if (!['week', 'month'].includes(m)) return;
  if (m === 'month' && B.calMode !== 'month') { const mid = new Date(B.week); mid.setDate(mid.getDate() + 3); B.month = monthOf(mid); }
  if (m === 'week' && B.calMode !== 'week') { const t = new Date(); B.week = mondayOf(monthOf(t).getTime() === B.month.getTime() ? t : B.month); }
  B.calMode = m; try { localStorage.agentsCalMode = m; } catch {}
  B.calScrolled = false; loadCal(); syncUrl();
}
const calMeetBtn = (m, key, cls = '', style = '') => { const on = S.meeting?.key === `${m.id}@${m.start}`; return `<button class="calm ${cls} ${on ? 'on' : m.past || ''}" data-meeting="${esc(m.id)}" data-date="${key}" data-start="${esc(m.start)}"${cls ? ` title="${esc(`${m.start.slice(11)} to ${m.end.slice(11)}: ${m.title}`)}"` : ''}${style ? ` style="${style}"` : ''}>`; };
const calState = (m) => S.meeting?.key === `${m.id}@${m.start}` ? '<em>On now</em> ' : m.past ? `<em>${m.past === 'done' ? 'Done' : 'Missed'}</em> ` : '';
const calDue = (g) => `<button class="caldue c${colorOf(g.id)}" data-goal="${esc(g.id)}">Due: ${esc(g.title)}</button>`;
function renderCal() {
  const [from, n] = calSpan(), days = [...Array(n)].map((_, i) => { const d = new Date(from); d.setDate(d.getDate() + i); return d; }), today = ymd(new Date());
  const fmt = (d, o) => d.toLocaleDateString([], o), month = calMonth(), grid = !month && !CAL_PHONE.matches;
  $('#calRange').textContent = month ? fmt(B.month, { month: 'long', year: 'numeric' }) : `${fmt(days[0], { month: 'short', day: 'numeric' })} to ${fmt(days[6], { month: 'short', day: 'numeric', year: 'numeric' })}`;
  $('#calToday').textContent = month ? 'This month' : 'This week';
  $('#calPrev').ariaLabel = month ? 'Previous month' : 'Previous week'; $('#calNext').ariaLabel = month ? 'Next month' : 'Next week';
  for (const b of $('#calMode').children) b.classList.toggle('on', b.dataset.m === (month ? 'month' : 'week'));
  const due = allGoals().filter((g) => g.due), box = $('#calWeek');
  const on = (key) => ({ ms: B.cal.upcoming.filter((m) => m.start.startsWith(key)), gs: due.filter((g) => g.due === key) });
  box.className = `cal ${month ? 'mo' : grid ? 'wk' : ''}`;
  if (month) return renderMonth(box, days, today, on, fmt);
  if (grid) return renderWeekGrid(box, days, today, on, fmt);
  box.innerHTML = days.map((d) => {
    const key = ymd(d), { ms, gs } = on(key);
    return `<div class="calday ${key === today ? 'today' : ''} ${key < today ? 'past' : ''}">
      <h3>${fmt(d, { weekday: 'short' })} <span>${fmt(d, { month: 'short', day: 'numeric' })}</span>${key === today ? '<em>Today</em>' : ''}</h3>
      ${gs.map(calDue).join('')}
      ${ms.map((m) => `${calMeetBtn(m, key)}
        <span class="calt">${calState(m)}${m.start.slice(11)} to ${m.end.slice(11)}${REPEAT_WORD[m.repeat] ? ` · ${REPEAT_WORD[m.repeat]}` : ''}</span>
        <b>${esc(m.title)}</b><span class="calppl">${m.attendees.map((id) => face(id, `cal${m.id}${key}${id}_`)).join('')}</span>
        ${m.agenda ? `<span class="calag">${esc(m.agenda)}</span>` : ''}</button>`).join('')}
      ${!ms.length && !gs.length ? '<p class="calempty">Nothing</p>' : ''}</div>`;
  }).join('');
}
// Minutes since midnight of "YYYY-MM-DDTHH:MM"; an end on a later day runs to midnight.
const calMin = (s, key) => s.slice(0, 10) > key ? 1440 : +s.slice(11, 13) * 60 + +s.slice(14, 16);
// Overlapping meetings share the column side by side: each gets a lane, and every meeting in a cluster the cluster's lane count.
function calLanes(ms, key) {
  const items = ms.map((m) => ({ m, a: calMin(m.start, key), b: Math.max(calMin(m.start, key) + 20, calMin(m.end, key)) })).sort((x, y) => x.a - y.a);
  let cluster = [], end = -1; const lanes = [];
  const close = () => { const n = Math.max(...cluster.map((x) => x.lane)) + 1; cluster.forEach((x) => { x.n = n; }); cluster = []; };
  for (const it of items) {
    if (it.a >= end && cluster.length) { close(); lanes.length = 0; }
    let l = lanes.findIndex((e) => e <= it.a); if (l < 0) l = lanes.length; lanes[l] = it.b; it.lane = l;
    cluster.push(it); end = Math.max(end, it.b);
  }
  if (cluster.length) close();
  return items;
}
function renderWeekGrid(box, days, today, on, fmt) {
  const H = 48, now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
  const cols = days.map((d) => ({ d, key: ymd(d), ...on(ymd(d)) }));
  box.innerHTML = `<div class="wkhead"><span></span>${cols.map(({ d, key, gs }) => `<div class="wkday ${key === today ? 'today' : ''} ${key < today ? 'past' : ''}">
      <h3>${fmt(d, { weekday: 'short' })} <span>${fmt(d, { day: 'numeric' })}</span>${key === today ? '<em>Today</em>' : ''}</h3>${gs.map(calDue).join('')}</div>`).join('')}</div>
    <div class="wkbody"><div class="wkgrid" style="height:${24 * H}px">
      <div class="wkhours">${[...Array(23)].map((_, i) => `<span style="top:${(i + 1) * H}px">${pad2(i + 1)}:00</span>`).join('')}</div>
      ${cols.map(({ key, ms }) => `<div class="wkcol ${key === today ? 'today' : ''} ${key < today ? 'past' : ''}">
        ${key === today ? `<i class="wknow" style="top:${nowMin / 60 * H}px"></i>` : ''}
        ${calLanes(ms, key).map(({ m, a, b, lane, n }) => `${calMeetBtn(m, key, 'wkm', `top:${a / 60 * H}px;height:${(b - a) / 60 * H - 2}px;left:calc(${lane / n * 100}% + 2px);width:calc(${100 / n}% - 4px)`)}
          <span class="calt">${calState(m)}${m.start.slice(11)}</span> <b>${esc(m.title)}</b></button>`).join('')}</div>`).join('')}
    </div></div>`;
  // Opens at 8:00, or an hour before now if that's later, then keeps the user's scroll. Re-applied whenever the grid comes back on screen: hiding it resets the scroll.
  const body = box.querySelector('.wkbody');
  const place = () => { if (!body.clientHeight) return; if (B.calScrolled) body.scrollTop = B.calTop || 0; else { body.scrollTop = Math.max(8, now.getHours() - 1) * H - 12; B.calScrolled = true; B.calTop = body.scrollTop; } };
  const ro = new ResizeObserver(place); ro.observe(body); place();
  body.onscroll = () => { if (B.calScrolled) B.calTop = body.scrollTop; };
}
function renderMonth(box, days, today, on, fmt) {
  const mon = B.month.getMonth();
  box.innerHTML = `<div class="mohead">${days.slice(0, 7).map((d) => `<span>${fmt(d, { weekday: 'short' })}</span>`).join('')}</div>
    <div class="mogrid" style="grid-template-rows:repeat(${days.length / 7},minmax(0,1fr))">${days.map((d) => {
      const key = ymd(d), { ms, gs } = on(key), more = ms.length > 3 ? ms.length - 3 : 0;
      return `<div class="moday ${key === today ? 'today' : ''} ${d.getMonth() !== mon ? 'out' : ''} ${key < today ? 'past' : ''}">
        <button class="mod" data-day="${key}" aria-label="Week of ${fmt(d, { month: 'long', day: 'numeric' })}">${d.getDate()}</button>
        ${gs.map(calDue).join('')}
        ${ms.slice(0, 3).map((m) => `${calMeetBtn(m, key, 'mom')}<span class="calt">${calState(m)}${m.start.slice(11)}</span> <b>${esc(m.title)}</b></button>`).join('')}
        ${more ? `<button class="momore" data-day="${key}">${more} more</button>` : ''}</div>`;
    }).join('')}</div>`;
}
function meetingForm(m, date, occ) {
  const at = m ? m.at : (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return `${ymd(d)}T09:00`; })();
  const who = new Set(m?.attendees || [leadId()].filter(Boolean));
  return `<label>Meeting</label><input id="cmT" value="${esc(m?.title || '')}" placeholder="Weekly status">
    <label>When</label><input id="cmW" type="datetime-local" value="${esc(at)}">
    <div class="row2"><div><label>Minutes</label><input id="cmM" type="number" min="5" step="5" value="${m?.minutes || 30}"></div>
      <div><label>Repeats</label><select id="cmR">${Object.keys(REPEAT_WORD).map((r) => `<option value="${r}" ${(m?.repeat || 'once') === r ? 'selected' : ''}>${REPEAT_WORD[r] || 'Once'}</option>`).join('')}</select></div></div>
    <label>Who</label><div class="calwho">${S.order.map((id) => `<label><input type="checkbox" value="${esc(id)}" ${who.has(id) ? 'checked' : ''}>${esc(S.sq[id].name)}</label>`).join('')}</div>
    <label>Presenters, in order (empty: all at once)</label><input id="cmP" value="${esc((m?.presenters || []).map((id) => S.sq[id]?.name || id).join(', '))}" placeholder="e.g. Sam, Alex">
    <div class="calwho"><label><input type="checkbox" id="cmS" ${m?.showtell ? 'checked' : ''}>Show and tell: each presenter's agenda is their work since the last one</label></div>
    <label>Agenda</label><textarea id="cmA" class="grow" rows="4" placeholder="What to cover; attendees get this when they wake">${esc(m?.agenda || '')}</textarea>
    ${occ?.past && S.meeting?.id !== m.id ? `<label>Notes</label>${occ.notes ? `<pre class="calnotes">${esc(occ.notes)}</pre>` : `<p class="calempty">${occ.past === 'done' ? 'No notes in runs/meetings.log.' : 'It never started.'}</p>`}`
      : m ? `<div class="row">${S.meeting?.id === m.id ? '<button data-a="join">Join</button>' : '<button data-a="start">Meet now</button>'}</div>` : ''}
    <div class="mft"><button class="go" data-a="save">${m ? 'Save' : 'Schedule'}</button>${m ? `${m.repeat !== 'once' ? `<button data-a="skip">Cancel ${esc(new Date(date + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }))}</button>` : ''}<button class="bad" data-a="cancel">${m.repeat !== 'once' ? 'Cancel series' : 'Cancel meeting'}</button>` : ''}</div>`;
}
function editMeeting(anchor, id, date, start) {
  const m = id && B.cal.meetings.find((x) => x.id === id), occ = start && B.cal.upcoming.find((o) => o.id === id && o.start === start);
  showPop(anchor, meetingForm(m, date, occ), (pop) => {
    pop.onclick = async (e) => {
      const a = e.target.dataset.a; if (!a) return;
      let r;
      if (a === 'save') {
        const v = (s) => pop.querySelector(s).value, attendees = [...pop.querySelectorAll('.calwho input:checked:not(#cmS)')].map((x) => x.value);
        // Presenters by name or id, in the order typed.
        const byName = (x) => S.order.find((id) => id === x || S.sq[id].name.toLowerCase() === x.toLowerCase()) || x;
        const presenters = v('#cmP').split(',').map((x) => x.trim()).filter(Boolean).map(byName);
        const f = { title: v('#cmT').trim(), at: v('#cmW'), minutes: Number(v('#cmM')) || 30, repeat: v('#cmR'), agenda: v('#cmA').trim(), attendees, presenters, showtell: pop.querySelector('#cmS').checked };
        r = await api('/meetings', m ? { op: 'edit', id: m.id, ...f } : { op: 'add', by: me().id, ...f });
        if (!r?.error) toast(m ? `Saved ${r.title}` : `Scheduled ${r.title}`);
      }
      // Join a meeting that's on; Meet now starts this event at once (CLI: meeting start <id>, room view meeting).
      if (a === 'join') { closePop(); return setView('meeting'); }
      if (a === 'start') { r = await api('/meetings', { op: 'start', id: m.id }); if (!r?.error) toast(`Meeting on: ${m.title}`); }
      if (a === 'skip') { r = await api('/meetings', { op: 'cancel', id: m.id, date }); if (!r?.error) toast(`${m.title} cancelled on ${date}`); }
      if (a === 'cancel') { if (!confirm(`Cancel "${m.title}"${m.repeat !== 'once' ? ' and every repeat' : ''}?`)) return; r = await api('/meetings', { op: 'cancel', id: m.id }); if (!r?.error) toast(`Cancelled ${m.title}`); }
      if (r?.error) return toast(r.error);
      closePop(); loadCal();
    };
  }, { title: m ? 'Edit meeting' : 'Schedule meeting' });
}
const calStep = (n) => { if (calMonth()) B.month = new Date(B.month.getFullYear(), B.month.getMonth() + n, 1); else B.week.setDate(B.week.getDate() + 7 * n); loadCal(); syncUrl(); };
$('#calPrev').onclick = () => calStep(-1);
$('#calNext').onclick = () => calStep(1);
$('#calToday').onclick = () => { B.week = mondayOf(new Date()); B.month = monthOf(new Date()); B.calScrolled = false; loadCal(); syncUrl(); };
$('#calMode').onclick = (e) => setCalMode(e.target.dataset.m);
CAL_PHONE.addEventListener('change', () => { if (B.view === 'calendar') loadCal(); });
$('#calAdd').onclick = (e) => editMeeting(e.currentTarget);
// New meeting (was Meet now): pick who, an optional topic and presenters (default: the attendees); a 30-minute meeting starts at once. CLI: meet now <id,id> ["topic"] [--presenters <id,id>].
function meetNowPop(anchor, id) {
  const who = new Set([id || leadId()].filter(Boolean));
  showPop(anchor, `<label>Who</label><div class="calwho">${S.order.map((x) => `<label><input type="checkbox" value="${esc(x)}" ${who.has(x) ? 'checked' : ''}>${esc(S.sq[x].name)}</label>`).join('')}</div>
    <label>Topic (optional)</label><input id="mnT" placeholder="What it's about">
    <label>Presenters, in order (empty: all at once)</label><input id="mnP" placeholder="Empty: everyone ticked, in this order">
    <div class="mft"><button class="go" data-a="start">Start, 30 minutes</button></div>`, (pop) => {
    pop.querySelector('#mnT').onkeydown = (e) => { if (e.key === 'Enter') pop.querySelector('[data-a=start]').click(); };
    pop.onclick = async (e) => {
      if (e.target.dataset.a !== 'start') return;
      const attendees = [...pop.querySelectorAll('.calwho input:checked')].map((x) => x.value);
      const byName = (n) => S.order.find((x) => x === n.toLowerCase() || S.sq[x].name.toLowerCase() === n.toLowerCase()) || n;
      const presenters = pop.querySelector('#mnP').value.split(',').map((x) => x.trim()).filter(Boolean).map(byName);
      const r = await api('/meetings', { op: 'now', attendees, presenters, topic: pop.querySelector('#mnT').value.trim(), by: me().id });
      if (r?.error) return toast(r.error);
      closePop(); toast(`Meeting on: ${r.title}`);
    };
  }, { title: 'Start now', sm: true });
}
$('#calNow').onclick = (e) => meetNowPop(e.currentTarget);
$('#teamMeet').onclick = (e) => meetNowPop(e.currentTarget);
$('#calWeek').onclick = (e) => {
  const m = e.target.closest('[data-meeting]'); if (m) return editMeeting(m, m.dataset.meeting, m.dataset.date, m.dataset.start);
  const g = e.target.closest('[data-goal]'); if (g) return editGoal(g);
  // A day number or "3 more" in the month opens that week.
  const d = e.target.closest('[data-day]'); if (d) { B.week = mondayOf(new Date(d.dataset.day + 'T12:00')); B.calMode = 'week'; try { localStorage.agentsCalMode = 'week'; } catch {} B.calScrolled = false; loadCal(); syncUrl(); }
};

// ---------- views: the Apps menu (apps.js) and every view behind it ----------
// Settings app : Team, Files and Preferences (the 'settings' view) behind one list.
// URL ?view=settings&s=team|files|prefs; old ?view=team and ?view=files land there. Phone: the list first (B.slist), a section slides in.
const SET_SECS = { team: 'team', files: 'files', prefs: 'settings' }, SEC_OF = { team: 'team', files: 'files', settings: 'prefs' };
const SET_PHONE = matchMedia('(max-width: 760px)');
function openSettingsApp(nav) {
  if (SET_PHONE.matches) { B.slist = true; return setView('settings', '', nav); }
  let s = ''; try { s = localStorage.agentsSet || ''; } catch {}
  setView(SET_SECS[s] || 'team', '', nav);
}
$('#setNav').onclick = (e) => { const b = e.target.closest('[data-sec]'); if (b) setView(SET_SECS[b.dataset.sec]); };
$('#setBack').onclick = () => openSettingsApp();
function setView(v, who, nav) {
  // lead and one are the office: one squiggle alone with the user (lead = the lead's office, one = anyone else's).
  // meeting is the office for a meeting's attendees together.
  if (v === 'meeting' && !S.meeting) v = 'room';
  const office = v === 'lead' || v === 'one' || v === 'meeting';
  if (v === 'lead') who = leadId() || who; if (v === 'one' && !who) v = 'room'; if (v === 'meeting') who = meetOrder();
  B.view = v; B.who = who; closePop(); paintMeetOn(); if (v !== 'merge' && B.diff) closeDiff(false);
  document.body.classList.toggle('v-goals', v === 'goals'); document.body.classList.toggle('v-tasks', v === 'tasks'); document.body.classList.toggle('v-merge', v === 'merge'); document.body.classList.toggle('v-files', v === 'files'); document.body.classList.toggle('v-team', v === 'team'); document.body.classList.toggle('v-settings', v === 'settings'); document.body.classList.toggle('v-cal', v === 'calendar'); document.body.classList.toggle('v-chat', v === 'chat');
  document.body.classList.toggle('v-one', office); document.body.classList.toggle('v-meet', v === 'meeting'); if (v !== 'meeting') document.body.classList.remove('sharing'); document.body.classList.toggle('v-lead', v === 'lead'); if (v === 'lead') loadCall(); setOffice(office ? who : '');
  const sec = SEC_OF[v]; B.slistNow = v === 'settings' && !!B.slist; B.slist = false;
  document.body.classList.toggle('v-sgrp', !!sec); document.body.classList.toggle('slist', B.slistNow);
  if (sec) { document.querySelectorAll('#setNav [data-sec]').forEach((b) => b.dataset.sec === sec && !B.slistNow ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')); if (!B.slistNow) try { localStorage.agentsSet = sec; } catch {} }
  window.appsPaint?.(); // the app name beside the Apps button
  try { localStorage.agentsView = v === 'one' ? 'one:' + who : v; } catch {}
  // The view lives in the URL (?view=tasks, ?view=one&with=<id>): back, forward, new tabs and copied links.
  const q = viewUrl(v, who);
  if (nav !== 'none' && location.search !== q) history[nav === 'replace' ? 'replaceState' : 'pushState'](null, '', location.pathname + q);
  if (v === 'room' || office) layout(); else boardSoon();
  if (v === 'merge') { loadMerges(); loadUploads(); }
  if (v === 'team') { renderTeam(); loadHumans(); loadCost(); loadUsage(); loadWatches(); loadLeadq(); }
  if (v === 'calendar') loadCal();
  if (v === 'chat') chatShow();
  if (v === 'goals') loadLoad();
  if (v === 'files' && typeof loadFiles === 'function') loadFiles();
  if (v === 'settings') { if (typeof renderSettings === 'function') renderSettings(); loadHumans(); }
  focusOffice();
}
// Entering an office puts the cursor in its chat, also after Join on a page opened on one; the Team tab, in its search
// unless the user is typing somewhere. Not on touch screens: it would pop the keyboard.
// force: after Join, where the lead chat's own autofocus isn't the user typing.
function focusOffice(force) {
  if (!matchMedia('(pointer: fine)').matches) return;
  if (B.view === 'lead' || B.view === 'one') requestAnimationFrame(() => document.querySelector(`#cw-${S.officeIds[0]} textarea`)?.focus());
  if (B.view === 'team') requestAnimationFrame(() => {
    const a = document.activeElement, typing = a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable) && a.offsetParent;
    if ((force || !typing) && !document.body.classList.contains('locked')) $('#teamq').focus();
  });
}
function viewUrl(v = B.view, who = B.who) {
  const p = new URLSearchParams(); if (v) p.set('view', v); // room too: Chat is the default
  if (v === 'chat' && C.ch && chatUrlOpen()) p.set('ch', C.ch); if (v === 'one') p.set('with', who);
  // Board filters: goals search; tasks search, goal, owner and show (open is the default).
  if (v === 'goals' && B.gq) p.set('q', B.gq);
  if (v === 'tasks') { if (B.tq) p.set('q', B.tq); if (B.tgoal) p.set('goal', B.tgoal); if (B.towner) p.set('owner', B.towner); if (B.tshow !== 'open') p.set('show', B.tshow); }
  // Merge diff and calendar week: week only when it isn't this week.
  if (v === 'merge' && B.diff) p.set('diff', B.diff);
  if (SEC_OF[v] && !(v === 'settings' && B.slistNow)) { p.set('view', 'settings'); p.set('s', SEC_OF[v]); }
  if (v === 'settings' && B.stab && B.stab !== 'room') p.set('tab', B.stab);
  if (v === 'calendar' && calMonth()) { p.set('cal', 'month'); if (ymd(B.month) !== ymd(monthOf(new Date()))) p.set('month', ymd(B.month).slice(0, 7)); }
  else if (v === 'calendar' && ymd(B.week) !== ymd(mondayOf(new Date()))) p.set('week', ymd(B.week));
  const c = chatParam(v || 'room'); if (c) p.set('chat', c);
  const s = p.toString(); return s ? '?' + s : '';
}
// Opening, raising or closing a floating chat updates the URL in place, without a history step.
function syncUrl() { const q = viewUrl(); if (location.search !== q) history.replaceState(null, '', location.pathname + q); }
const SET_TABS = ['room', 'characters', 'squiggles', 'people', 'sharing', 'defaults', 'security'], setTab = (t) => (SET_TABS.includes(t) ? t : 'room');
const VIEWS = ['chat', 'room', 'lead', 'meeting', 'one', 'team', 'calendar', 'goals', 'tasks', 'merge', 'files', 'settings'];
function viewFromUrl(search, nav) {
  const q = new URLSearchParams(search), v = q.get('view');
  if (!VIEWS.includes(v)) return false;
  if (v === 'goals') $('#gq').value = B.gq = q.get('q') || '';
  if (v === 'tasks') { $('#tq').value = B.tq = q.get('q') || ''; B.tgoal = q.get('goal') || ''; B.towner = q.get('owner') || ''; B.tshow = ['open', 'all', 'stale', 'stuck', 'suggest'].includes(q.get('show')) ? q.get('show') : 'open'; }
  if (v === 'settings') {
    const s = q.get('s'); if (s === 'team' || s === 'files') { setView(s, '', nav); return true; }
    B.stab = setTab(q.get('tab')); if (!s && !q.get('tab') && SET_PHONE.matches) B.slist = true;
  }
  if (v === 'chat') { C.want = q.get('ch') || ''; C.wantM = q.get('m') || ''; }
  if (v === 'calendar') {
    const w = /^(\d{4})-(\d\d)-(\d\d)$/.exec(q.get('week') || ''), mo = /^(\d{4})-(\d\d)$/.exec(q.get('month') || '');
    B.week = mondayOf(w ? new Date(+w[1], w[2] - 1, +w[3]) : new Date()); B.month = mo ? new Date(+mo[1], mo[2] - 1, 1) : monthOf(new Date());
    if (q.get('cal') === 'month' || w) B.calMode = w ? 'week' : 'month';
  }
  const d = v === 'merge' && q.get('diff'); if (!d) closeDiff(false);
  setView(v, q.get('with') || '', nav); if (d) openDiff(d); return true;
}
window.addEventListener('popstate', () => {
  if (!viewFromUrl(location.search, 'none')) setView('chat', '', 'none');
  const c = new URLSearchParams(location.search).get('chat'); if (S.joined && S.sq[c]) openChat(c);
});
// The URL wins; without one, the last view; never used here, Chat.
setTimeout(() => {
  if (viewFromUrl(URL0, 'replace')) return;
  let v = ''; try { v = localStorage.agentsView || ''; } catch {}
  if (['room', 'goals', 'tasks', 'lead', 'merge', 'files', 'team', 'calendar', 'settings'].includes(v)) setView(v, '', 'replace'); else if (v.startsWith('one:')) setView('one', v.slice(4), 'replace'); else setView('chat', '', 'replace');
}, 0);
boardSoon();

// ---------- the lead in a call (Lead tab); CLI: call <url> | call status | call leave ----------
async function loadCall() {
  const c = await api('/call'); if (!c || c.error) return;
  $('#callState').textContent = c.live ? `${c.name} is in the call${c.ends ? ` until ${c.ends.slice(11)}` : ''}` : 'Not in a call';
  $('#callState').title = c.live ? c.url : (c.log || []).slice(-3).join('\n');
  $('#callUrl').hidden = $('#callUntil').hidden = $('#callJoin').hidden = !!c.live; $('#callLeave').hidden = !c.live;
}
$('#callBar').onsubmit = async (e) => {
  e.preventDefault(); const url = $('#callUrl').value.trim(); if (!url) return;
  const until = $('#callUntil').value, r = await api('/call', { op: 'join', url, ...(until ? { until } : {}) }); if (r?.error) return toast(r.error);
  $('#callUrl').value = $('#callUntil').value = ''; toast(`${r.name} is joining the call`); loadCall();
};
$('#callLeave').onclick = async () => { const r = await api('/call', { op: 'leave' }); toast(r?.error || r); loadCall(); };
window.onCall = loadCall;

// ---------- task ids as links ----------
// Any rendered text naming a task that exists gets a link: a popover with its title, status, owner and branch,
// and a button that opens it on the board. Skips code, links and form fields. Idempotent, so re-run after the board loads.
const TID = /\bt\d{1,5}\b/g;
function linkTasks(root) {
  if (!root || !B.tasks.length) return;
  const here = new Set(B.tasks.map((t) => t.id)), ids = { has: (id) => here.has(id) || (+id.slice(1) > 0 && +id.slice(1) <= (B.last || 0) && !B.none.has(id)) }, walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => n.parentElement.closest('code,pre,a,.pline,.tlink,textarea,input,select,script,style,.mmirror') || !/\bt\d/.test(n.data) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  }), hits = [];
  while (walk.nextNode()) hits.push(walk.currentNode);
  for (const n of hits) {
    const parts = n.data.split(/(\bt\d{1,5}\b)/); if (!parts.some((p, i) => i % 2 && ids.has(p))) continue;
    const f = document.createDocumentFragment();
    parts.forEach((p, i) => { if (i % 2 && ids.has(p)) { const a = document.createElement('a'); a.className = 'tlink'; a.dataset.tid = p; a.href = '#'; a.textContent = p; f.append(a); } else if (p) f.append(p); });
    n.replaceWith(f);
  }
}
const linkAll = () => ['#chats', '#meetThread', '#corkcols', '#stage'].forEach((s) => linkTasks(document.querySelector(s)));
function taskPop(a) {
  const t = held(a.dataset.tid);
  if (!t?.created) return void noteOf(a.dataset.tid).then((w) => { if (!a.isConnected) return; if (w?.created) taskPop(a); else toast(`${a.dataset.tid} isn't on the board`); }); // not here, or only its title
  const st = COLS.find(([s]) => s === t.status)?.[1] || t.status;
  showPop(a, `<div class="tpop"><div class="tph"><b>${esc(t.id)}</b><span>${esc(st)}</span></div><div class="tpt">${esc(t.title)}</div>
    <dl>${t.owner ? `<dt>Owner</dt><dd>${esc(ownerName(t.owner))}</dd>` : ''}${t.goal ? `<dt>Goal</dt><dd>${esc(goalById(t.goal)?.title || t.goal)}</dd>` : ''}${t.branch ? `<dt>Branch</dt><dd><code>${esc(t.branch)}</code></dd>` : ''}</dl>
    <div class="row"><button class="go" data-a="open">Open on the board</button></div></div>`, (pop) => {
    pop.classList.add('tpop-on');
    pop.onclick = (e) => { if (e.target.dataset.a === 'open') { closePop(); openTaskNote(t.id); } };
  }, { peek: true });
}
// Shows one note on the Tasks board with filters cleared enough to include it, then opens it.
async function openTaskNote(id) {
  const t = await noteOf(id); if (!t) return toast(`${id} isn't on the board`);
  B.tgoal = ''; B.tq = ''; B.towner = t.owner && S.sq[t.owner] ? t.owner : ''; if (!taskVisible(t)) B.tshow = 'all';
  $('#tq').value = ''; setView('tasks'); renderTasks();
  const n = document.querySelector(`#corkcols [data-task="${id}"]`); if (!n) return;
  n.scrollIntoView({ block: 'center' }); n.classList.add('new'); editTask(n);
}
document.addEventListener('click', (e) => { const a = e.target.closest('a.tlink'); if (!a) return; e.preventDefault(); e.stopPropagation(); if (!window.chatTask?.(a)) taskPop(a); }, true);

// Gated merges need this browser unlocked with the passcode: once per device, then the 30-day session covers them.
// Raw fetch for unlock: api() reloads the page on 401, which a wrong code is.
async function unlocked(go, title) {
  const r = await go();
  if (r?.stepUp) return await stepUp() ? go() : null;
  if (!r?.unlock) return r;
  const code = await askCode(title, '<p>Once on this device. It stays unlocked for 30 days.</p>', 'Unlock'); if (code == null) return null;
  const u = await fetch('/api/passcode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'unlock', code }) }).then((x) => x.json()).catch(() => ({ error: 'Unlock failed' }));
  return u.error ? u : go();
}
// Away from the room's computer, Run wants the passcode typed in the last 5 minutes.
async function stepUp() {
  const code = await askCode("Confirm it's you", '<p>Running a command from here needs the room passcode every 5 minutes.</p>', 'Confirm'); if (code == null) return false;
  const r = await fetch('/api/passcode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'confirm', code }) }).then((x) => x.json()).catch(() => ({ error: 'Request failed' }));
  if (r.error) toast(r.error);
  return !r.error;
}
// A confirm, or with a label a passcode prompt (passcode changes, unlocking merges): the server checks it, the page never keeps
// it. Resolves the code (true for a plain confirm), or null on cancel.
function askCode(title, html, go, label = 'Room passcode') {
  const f = $('#daskForm');
  f.innerHTML = `<h2>${esc(title)}</h2>${html}${label ? `<label for="daskCode">${esc(label)}</label><input id="daskCode" type="password" autocomplete="off" required>` : ''}<div class="daskb"><button type="button" class="chip" data-a="no">Cancel</button><button class="chip primary">${esc(go)}</button></div>`;
  $('#dask').classList.add('on'); requestAnimationFrame(() => ($('#daskCode') || f.querySelector('.primary'))?.focus());
  return new Promise((done) => {
    const end = (v) => { $('#dask').classList.remove('on'); f.innerHTML = ''; f.onsubmit = f.onclick = $('#dask').onclick = null; done(v); };
    f.onsubmit = (e) => { e.preventDefault(); end(label ? $('#daskCode').value : true); };
    f.onclick = (e) => { if (e.target.dataset.a === 'no') end(null); };
    $('#dask').onclick = (e) => { if (e.target.id === 'dask') end(null); };
  });
}
