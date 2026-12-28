// Chat view. Reads /api/chat/* (chat.mjs):
// a sidebar of channels and DMs, the selected stream, a composer that wakes only who the post routes to.
// Cached per channel so a switch paints at once and refreshes in place; drafts and scroll kept per channel.
// CLI: room view chat [channel], channels, read <channel> [n], post <channel> "<text>".
const C = { list: null, ch: '', cache: new Map(), fresh: 0, rt: 0, lt: 0, seq: 0, shown: '' };
const CK = { fold: 'agents.chat.fold', ch: 'agents.chat.ch', read: 'agents.chat.read' };
const cget = (k, d) => { try { return JSON.parse(localStorage[k] || '') ?? d; } catch { return d; } };
const cset = (k, v) => { try { localStorage[k] = JSON.stringify(v); } catch {} };
C.fold = cget(CK.fold, {});
// ---------- unread ----------
// Per browser: the time of the last line read in each channel. The list brings each channel's newest lines by
// someone else (recent, chat.mjs); the ones after the mark are unread. A channel never marked counts from the day
// this browser started keeping marks, so a first visit isn't a wall of counts.
C.read = cget(CK.read, null) || { _since: Date.now() };
if (!C.read._since) C.read._since = Date.now();
const lastOf = (id) => { const r = C.list?.recent?.[id]; return r?.length ? r[r.length - 1] : 0; };
const markOf = (id) => C.read[id] ?? C.read._since;
const unreadN = (id) => (C.list?.recent?.[id] || []).filter((t) => t > markOf(id)).length;
const countWord = (id) => { const n = unreadN(id); return n >= 50 ? '50+' : n ? String(n) : ''; };
function markRead(id, t = lastOf(id)) {
  if (!id || id === 'browse' || !t || markOf(id) >= t) return false;
  C.read[id] = t; cset(CK.read, C.read); return true;
}
// The open channel is read while you can see it. Opening one with unread lines keeps where they start (C.nl), for
// the New line; that line goes 3 seconds after it scrolls out of view above, or on Esc or Mark as read.
// On a phone the list covers the stream until a row is tapped (.open), so only then is it seen.
const CPHONE = matchMedia('(max-width: 760px)');
const seeing = () => B.view === 'chat' && document.visibilityState === 'visible' && (!CPHONE.matches || !!$('#chatView')?.classList.contains('open'));
function readOpen() {
  if (!C.ch || C.ch === 'browse' || !C.list) return false;
  if (C.nl?.ch !== C.ch) C.nl = { ch: C.ch, at: unreadN(C.ch) ? markOf(C.ch) : null };
  return seeing() && markRead(C.ch);
}
function newGone() { clearTimeout(C.nlt); C.nlt = 0; if (C.nl) C.nl.at = null; $('#cstream .cnewl')?.remove(); }
function newWatch(el) {
  const line = el.querySelector('.cnewl'); if (!line || C.nlt) return;
  if (line.getBoundingClientRect().bottom < el.getBoundingClientRect().top) C.nlt = setTimeout(newGone, 3000);
}
const othersLine = (m) => m.kind === 'msg' && !m.wake && !m.wakeRow && !m.state && (['squiggle', 'peer'].includes(m.from.kind) || (m.from.kind === 'human' && m.from.id !== me().id));
function escRead() { if (!C.ch || C.ch === 'browse') return; newGone(); if (markRead(C.ch)) paintList(); }
const MIN5 = 5 * 60e3, tsOf = (t) => (typeof t === 'number' ? t : Date.parse(t) || 0);
const dayKey = (t) => new Date(t).toDateString();
const hm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayName = (t) => {
  const d = new Date(t), n = new Date(), y = new Date(n); y.setDate(n.getDate() - 1);
  if (d.toDateString() === n.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== n.getFullYear() && { year: 'numeric' }) });
};
const fullDate = (t) => new Date(t).toLocaleString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const STATUS = { done: 'Done', idle: 'Idle', blocked: 'Blocked', waiting: 'Waiting', rethink: 'Rethink', working: 'Working' };

function whoIs(f) {
  if (f.kind === 'human') { const name = humanName(B.humans, f.id); return { name, face: humanFace(B.humans.find((x) => x.id === f.id) || { id: f.id, name }) }; }
  if (f.kind === 'harness') return { name: 'Harness', face: '<span class="hface csys" aria-hidden="true">H</span>' };
  if (f.kind === 'peer') return { name: `${f.id} room`, face: `<span class="hface csys" aria-hidden="true">${esc([...f.id][0]?.toUpperCase() || '?')}</span>` };
  if (f.kind === 'terminal') return { name: 'Terminal', face: '<span class="hface csys" aria-hidden="true">T</span>' };
  const s = S.sq[f.id]; return s ? { name: s.name, face: avatarSVG(P(f.id), undefined, `cv${f.id}_`) } : { name: f.id, face: `<span class="hface csys">${esc([...f.id][0]?.toUpperCase() || '?')}</span>` };
}
const allRows = () => (C.list ? [...C.list.needs, ...(C.list.starred || []), ...C.list.channels, ...C.list.dms, ...(C.list.more?.channels || []), ...(C.list.more?.dms || [])] : []);
const chRow = (id) => allRows().find((x) => x.id === id) || null;
// A channel you can see but haven't joined: it opens as a preview with a Join bar; posting joins.
const unjoined = (id) => !!C.list?.more?.channels?.some((x) => x.id === id);
const gone = (id) => !!C.br?.rows?.some((x) => x.id === id && x.archived); // archived: read-only, opened from Browse
const chName = (id) => (id === 'lead' ? S.sq[leadId()]?.name || 'Lead' : null) || chRow(id)?.name || C.br?.rows?.find((x) => x.id === id)?.name || (id === 'browse' ? 'Browse channels' : id === 'team' ? '#team' : id === 'lead' ? '#lead' : id.startsWith('dm:') ? S.sq[id.slice(3)]?.name || id.slice(3) : '#' + id.slice(5));
// The time stays with the note's last word, so a wrapped status row never leaves it alone on a line.
const tailKeep = (html, time) => { const i = html.lastIndexOf(' '); return i < 0 ? `<span class="nw">${html} ${time}</span>` : `${html.slice(0, i + 1)}<span class="nw">${html.slice(i + 1)} ${time}</span>`; };
const goalOf = (id) => (id.startsWith('goal:') ? (B.goals?.active || []).find((g) => g.id === id.slice(5)) : null);
function placeholder(id) {
  if (id === 'lead') return `Message ${S.sq[leadId()]?.name || 'the lead'}`;
  return `Message ${chName(id)}`; // routing hints live in the header subline, so the composer stays one line at 390
}
function emptyLine(id) {
  if (id === 'team') return 'Everything said in the room shows here.';
  if (id.startsWith('dm:') || id === 'lead') return `No messages with ${esc(chName(id))} yet.`;
  const g = goalOf(id), o = g?.owner && S.sq[g.owner]?.name;
  return `Nothing said about ${esc(g?.title || chName(id))} yet. Messages to ${esc(o || 'the lead')} and the goal's task owners show here.`;
}

// ---------- sidebar ----------
// Starred shows once you star something; rows you haven't joined or opened only come up while Jump to has a query.
const SECTIONS = [['needs', 'Needs you'], ['starred', 'Starred'], ['channels', 'Channels'], ['dms', 'Direct messages']];
// The Chat tile's count in the app menu: unread across joined, unmuted channels, the open one excepted.
function chatTotal() {
  if (!C.list) return;
  const seen = new Set(); let n = 0;
  for (const [k] of SECTIONS) for (const r of C.list[k] || []) {
    if (seen.has(r.id)) continue; seen.add(r.id);
    if (!r.muted && !(B.view === 'chat' && r.id === C.ch)) n += unreadN(r.id);
  }
  window.appCount?.('chat', n);
}
// Before Chat has been opened, the menu asks once per open for the list (at most every 30s).
window.chatUnreadPeek = async () => {
  if ($('#chatView .csb') || Date.now() - (C.peekAt || 0) < 30000) return chatTotal();
  C.peekAt = Date.now();
  const r = await api(`/chat/channels?human=${encodeURIComponent(me().id)}`); if (!r || r.error) return;
  if (!$('#chatView .csb')) C.list = r;
  chatTotal();
};
// Lead is the top DM, by name . The server keeps it a channel ('lead'); only the list moves it.
const rowName = (r) => (r.id === 'lead' ? S.sq[leadId()]?.name || 'Lead' : r.name);
function listSec(k, q) {
  const pick = (k2) => [...(C.list[k2] || []), ...(q ? C.list.more?.[k2] || [] : [])];
  const lead = pick('channels').filter((r) => r.id === 'lead');
  return k === 'channels' ? pick(k).filter((r) => r.id !== 'lead') : k === 'dms' ? [...lead, ...pick(k)] : pick(k);
}
function paintList() {
  chatTotal();
  const el = $('#clist'); if (!el || !C.list) return;
  const q = $('#cjump').value.trim().toLowerCase(), secRows = (k) => listSec(k, q), hit = (r) => !q || rowName(r).toLowerCase().replace(/^#/, '').includes(q.replace(/^[#@]/, ''));
  let any = false;
  el.innerHTML = SECTIONS.map(([k, label]) => {
    const rows = secRows(k).filter(hit); if (!rows.length && (k === 'needs' || k === 'starred' || q)) return '';
    any ||= rows.length > 0;
    const shut = !q && C.fold[k], none = k === 'channels' && !q && !C.list.channels.some((r) => r.goal) ? (C.list.more?.channels?.length ? '<button type="button" class="cmk" data-browse="1">Browse channels</button>' : '<p class="cnone">Goal channels appear when a goal is active.</p>') : '';
    const add = k === 'channels' ? '<button type="button" class="cadd" data-make="" title="Create channel" aria-label="Create channel"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg></button>' : '';
    return `<section class="csec" data-sec="${k}"><button type="button" class="csh" aria-expanded="${!shut}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>${label}</button>${add}${shut ? '' : `<ul role="list">${rows.map(rowHtml).join('')}</ul>${none}`}</section>`;
  }).join('') + (q && !any ? `<p class="cnone">No channel or person called '${esc($('#cjump').value.trim())}'.</p>` : '')
    + (q && slug(q) && !nameNo(slug(q)) ? `<button type="button" class="cmk" data-make="${esc(slug(q))}">Create #${esc(slug(q))}</button>` : ''); // Jump's last result
}
function rowHtml(r) {
  const word = r.status && r.status !== 'idle' ? r.status : r.kind === 'squiggle' ? r.status : '';
  const n = r.muted || r.id === C.ch ? '' : countWord(r.id); // muted: no count (spec section 3)
  return `<li class="cli"><button type="button" class="crow${r.id === C.ch ? ' on' : ''}${r.muted ? ' mute' : ''}${n ? ' unread' : ''}" data-ch="${esc(r.id)}"${r.id === C.ch ? ' aria-current="true"' : ''}${n ? ` aria-label="${esc(rowName(r))}, ${n} unread"` : ''}><span class="cn">${esc(rowName(r))}</span>${n ? `<span class="ccount">${n}</span>` : ''}${word ? `<span class="cw8">${esc(word)}</span>` : ''}${unjoined(r.id) ? '<span class="cw8">Not joined</span>' : ''}${r.muted ? '<span class="cw8">Muted</span>' : ''}</button><button type="button" class="cmore" data-more="${esc(r.id)}" title="More" aria-label="More for ${esc(rowName(r))}" aria-haspopup="menu" tabindex="-1">⋯</button></li>`;
}

// ---------- row menus ----------
// Right-click, Shift-F10 / the menu key on a focused row, or the row's ⋯. Items follow the row type; every one is a
// /api/chat/list op the CLI has too (channels star|mute|leave|close ...); Mark as read is this browser's.
// Channel details and View profile open the detail panel. Create channel is makeOpen.
const listOp = (op, ch) => api('/chat/list', { op, ch, human: me().id });
const chatLink = (id) => `${location.origin}${location.pathname}?view=chat&ch=${encodeURIComponent(id)}`;
function menuItems(id) {
  if (id === 'h:channels') return [{ k: 'make', label: 'Create channel…' }, { k: 'browse', label: 'Browse channels' }]; // the heading's menu (spec section 3)
  const r = chRow(id); if (!r) return [];
  const dm = id.startsWith('dm:'), inList = !(C.list.more?.channels || []).concat(C.list.more?.dms || []).some((x) => x.id === id);
  const star = (C.list.starred || []).some((x) => x.id === id);
  return [
    { k: 'read', label: 'Mark as read', ...(!unreadN(id) && { off: true }) },
    inList && { k: star ? 'unstar' : 'star', label: star ? 'Unstar' : 'Star' },
    { k: r.muted ? 'unmute' : 'mute', label: r.muted ? 'Unmute' : 'Mute' },
    id.startsWith('ch:') && inList && { k: 'add', label: 'Add people…' },
    id.startsWith('goal:') && goalOf(id) && { k: 'goal', label: 'Open goal' },
    (id.startsWith('ch:') || id.startsWith('goal:')) && { k: 'details', label: 'Channel details' },
    id === 'lead' && { k: 'leadchat', label: 'Open Lead chat' },
    dm && S.sq[id.slice(3)] && { k: 'one', label: 'Open 1:1' },
    dm && { k: 'profile', label: 'View profile' },
    { k: 'copy', label: 'Copy link' },
    inList ? { k: dm ? 'close' : 'leave', label: dm ? 'Close conversation' : 'Leave channel', sep: true } : !dm && { k: 'join', label: 'Join channel', sep: true },
  ].filter(Boolean);
}
function closeMenu(back) {
  const m = $('#cmenu'); if (!m) return; const id = m.dataset.ch; m.remove(); document.removeEventListener('pointerdown', C.mout, true);
  if (back) $(`#clist .crow[data-ch="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}
function openMenu(id, x, y) {
  closeMenu(); const items = menuItems(id); if (!items.length) return;
  const m = document.createElement('div'); m.id = 'cmenu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', id === 'h:channels' ? 'Channels' : `More for ${chName(id)}`); m.dataset.ch = id;
  m.innerHTML = items.map((it) => `${it.sep ? '<hr role="separator">' : ''}<button type="button" role="menuitem" tabindex="-1" data-k="${it.k}"${it.off ? ' aria-disabled="true"' : ''}${it.k === 'leave' || it.k === 'close' ? ' class="danger"' : ''}>${esc(it.label)}</button>`).join('');
  document.body.appendChild(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`; m.style.top = `${Math.max(8, Math.min(y, innerHeight - h - 8))}px`;
  const live = () => [...m.querySelectorAll('[role=menuitem]:not([aria-disabled])')];
  live()[0]?.focus();
  m.onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b || b.hasAttribute('aria-disabled')) return; closeMenu(!['goal', 'leadchat', 'one', 'add', 'make', 'browse', 'details', 'profile'].includes(b.dataset.k)); menuDo(b.dataset.k, id); };
  m.onkeydown = (e) => {
    e.stopPropagation(); // the room's single-key shortcuts (c, m, 1-9) stay out of an open menu
    const all = live(), i = all.indexOf(document.activeElement);
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); all[e.key === 'Home' ? 0 : all.length - 1]?.focus(); }
    else if (e.key.length === 1 && /\S/.test(e.key)) { const l = e.key.toLowerCase(), n = [...all.slice(i + 1), ...all.slice(0, i + 1)].find((b) => b.textContent.toLowerCase().startsWith(l)); n?.focus(); }
  };
  C.mout = (e) => { if (!m.contains(e.target)) closeMenu(!e.target.closest('[data-ch], input, textarea, button')); };
  document.addEventListener('pointerdown', C.mout, true);
}
const menuAt = (el, id) => { const r = el.getBoundingClientRect(); openMenu(id, el.classList.contains('cmore') ? r.left : r.left + 24, r.bottom + 4); };
async function menuDo(k, id) {
  const name = chName(id);
  if (k === 'copy') { try { await navigator.clipboard.writeText(chatLink(id)); toast('Link copied.'); } catch { toast("Couldn't copy the link."); } return; }
  if (k === 'goal') { B.gq = goalOf(id)?.title || ''; $('#gq').value = B.gq; return setView('goals'); }
  if (k === 'leadchat') return setView('lead');
  if (k === 'add') return addOpen(id);
  if (k === 'make') return makeOpen('');
  if (k === 'browse') return chatOpen('browse');
  if (k === 'details') { if (C.ch !== id) chatOpen(id); return detShow({ kind: 'channel', id }); }
  if (k === 'profile') { const w = id.slice(3); return detShow({ kind: 'profile', who: { kind: S.sq[w] ? 'squiggle' : 'human', id: w } }); }
  if (k === 'one') return setView('one', id.slice(3));
  if (k === 'read') { markRead(id); if (id === C.ch) newGone(); return paintList(); }
  const starred = (C.list.starred || []).some((x) => x.id === id), was = C.ch === id;
  const r = await listOp(k, id); if (!r || r.error) return toast(r?.error || "Couldn't reach the room.");
  await loadChannels();
  if (k !== 'leave' && k !== 'close') return;
  if (was) chatOpen('team');
  actToast(k === 'leave' ? `Left ${name}.` : 'Closed.', 'Undo', async () => {
    const u = await listOp(k === 'leave' ? 'join' : 'open', id); if (!u || u.error) return toast(u?.error || "Couldn't reach the room.");
    if (starred) await listOp('star', id);
    await loadChannels(); if (was) chatOpen(id);
  });
}
// ---------- create a channel ----------
// Two steps in one dialog: the channel, then who's in it. POST /api/chat/channel {op:'create'}, the CLI's channels create.
// The name rules are chat-rooms.mjs slugify and nameRefusal; the server re-checks (a private channel's name can be taken unseen).
const slug = (s) => String(s || '').toLowerCase().replace(/^#/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40);
const nameNo = (x) => { x = x.replace(/-+$/, ''); if (!x) return 'Give it a name'; const used = ['team', 'lead', 'new', 'browse', ...(B.goals?.active || []).map((g) => g.id), ...allRows().filter((r) => r.id.startsWith('ch:') || r.id.startsWith('goal:')).flatMap((r) => [r.id.split(':')[1], r.name.replace(/^#/, '')])]; return used.includes(x) ? `#${x} is taken` : ''; };
// People first, then squiggles, A-Z; not you.
const pickable = () => [...(B.humans || []).filter((h) => h.id !== me().id).map((h) => ({ id: h.id, name: h.name || h.id, human: 1 })), ...Object.entries(S.sq).map(([id, q]) => ({ id, name: q.name || id, human: 0, role: q.role || '' }))].sort((a, b) => (b.human - a.human) || a.name.localeCompare(b.name));
// The step-2 picker, shared with Add people: chips in one search field over people then squiggles, A-Z.
// st: { picked, q }; inCh: ids already in the channel, shown "In channel" and not pickable; invite: the owner's last row.
function pickHtml(st, inCh = [], invite = false) {
  const q = st.q.trim().toLowerCase(), all = pickable(), nm = (id) => esc(all.find((p) => p.id === id)?.name || id);
  const list = all.filter((p) => !q || p.name.toLowerCase().includes(q) || p.id.includes(q));
  const row = (p) => { const inside = inCh.includes(p.id); return `<li role="option" tabindex="-1" data-pick="${esc(p.id)}" data-kind="${p.human ? 'person' : 'squiggle'}" aria-selected="${st.picked.includes(p.id)}"${inside ? ' aria-disabled="true"' : ''}><span>${esc(p.name)}</span><span class="cmk8">${inside ? 'In channel' : p.human ? 'Person' : esc(p.role || 'Squiggle')}</span></li>`; };
  return `<div class="cmbd"><div class="cmchips">${st.picked.map((id) => `<button type="button" class="cmchip" data-un="${esc(id)}" aria-label="Remove ${nm(id)}">${nm(id)}<span aria-hidden="true">×</span></button>`).join('')}<input id="cmkQ" autocomplete="off" placeholder="${st.picked.length ? '' : 'Add people or squiggles'}" aria-label="Search people and squiggles" value="${esc(st.q)}"></div>
      <ul class="cmlist" role="listbox" aria-multiselectable="true" aria-label="People and squiggles">${list.map(row).join('') || `<li class="cmnone">No one called '${esc(st.q.trim())}'.</li>`}${invite ? '<li role="option" tabindex="-1" class="cminv" data-invite="1"><span>Invite someone new to the room…</span></li>' : ''}</ul></div>`;
}
// Arrows walk the list from the search field, Enter or Space picks, Enter in the field takes the first match, Backspace drops the last chip.
function pickKeys(e, d, st, toggle) {
  const q = d.querySelector('#cmkQ'), opts = [...d.querySelectorAll('[data-pick]:not([aria-disabled]), [data-invite]')], i = opts.indexOf(document.activeElement), pk = (o) => (o.dataset.invite ? o.click() : toggle(o.dataset.pick));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = e.key === 'ArrowDown' ? i + 1 : i - 1; (n < 0 ? q : opts[Math.min(n, opts.length - 1)])?.focus(); }
  else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); pk(opts[i]); }
  else if (e.key === 'Enter' && e.target === q && st.q.trim() && opts[0] && !opts[0].dataset.invite) { e.preventDefault(); toggle(opts[0].dataset.pick); }
  else if (e.key === 'Backspace' && e.target === q && !q.value && st.picked.length) { e.preventDefault(); toggle(st.picked.at(-1)); }
}
function makeOpen(name = '') {
  closeMenu(); $('#cmake')?.remove();
  const d = document.createElement('dialog'); d.id = 'cmake'; d.setAttribute('aria-labelledby', 'cmkT');
  const st = { name: slug(name), purpose: '', priv: false, step: 1, picked: [], q: '' };
  const paint = () => {
    const no = nameNo(st.name), shown = st.name.replace(/-+$/, '');
    if (st.step === 1) d.innerHTML = `<form method="dialog" class="cmk1"><header><h2 id="cmkT">Create a channel</h2><button type="button" class="x" data-a="x" aria-label="Close">×</button></header>
      <div class="cmbd"><label for="cmkN">Name</label><div class="cmname"><span aria-hidden="true">#</span><input id="cmkN" maxlength="40" autocomplete="off" spellcheck="false" placeholder="e.g. maps-launch" aria-describedby="cmkE" value="${esc(st.name)}"></div><p id="cmkE" class="cmerr" aria-live="polite">${st.name && no ? esc(no) : ''}</p>
      <label for="cmkP">Purpose <span class="cmopt">(optional)</span></label><input id="cmkP" maxlength="200" autocomplete="off" placeholder="What's it for?" value="${esc(st.purpose)}">
      <div class="cmpriv"><div><span id="cmkL">Private</span><p id="cmkH">${st.priv ? 'Only people added can see it.' : 'Anyone in the room can find and join it.'}</p></div><button type="button" role="switch" class="cmsw" aria-checked="${st.priv}" aria-labelledby="cmkL" aria-describedby="cmkH" data-a="priv"><span></span></button></div></div>
      <footer><button type="button" class="btn" data-a="x">Cancel</button><button type="submit" class="btn primary" data-a="next"${no ? ' disabled' : ''}>Next</button></footer></form>`;
    else {
      d.innerHTML = `<form method="dialog" class="cmk2"><header><h2 id="cmkT">Add people to #${esc(shown)}</h2><button type="button" class="x" data-a="x" aria-label="Close">×</button></header>
      ${pickHtml(st)}
      <footer><button type="button" class="btn" data-a="back">Back</button><span class="cmgap"></span><button type="button" class="cmskip" data-a="skip">Skip for now</button><button type="submit" class="btn primary" data-a="make">Create</button></footer></form>`;
    }
  };
  const focusName = () => { const i = d.querySelector('#cmkN'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  const focusQ = () => { const i = d.querySelector('#cmkQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  const make = async (withPeople) => {
    const b = d.querySelector('[data-a=make]'); if (b.disabled) return; b.disabled = true;
    const r = await api('/chat/channel', { op: 'create', name: st.name, purpose: st.purpose, private: st.priv, members: withPeople ? st.picked : [], human: me().id });
    if (!r || r.error) { b.disabled = false; if (/taken|name/i.test(r?.error || '')) { st.step = 1; paint(); focusName(); d.querySelector('#cmkE').textContent = r.error; d.querySelector('[data-a=next]').disabled = true; return; } return toast(r?.error || "Couldn't reach the room."); }
    d.close(); await loadChannels(); chatOpen(r.ch);
  };
  d.oninput = (e) => {
    if (e.target.id === 'cmkN') { const v = slug(e.target.value); if (v !== e.target.value) { const at = e.target.selectionStart - (e.target.value.length - v.length); e.target.value = v; e.target.setSelectionRange(at, at); } st.name = v; const no = nameNo(v); d.querySelector('#cmkE').textContent = v && no ? no : ''; d.querySelector('[data-a=next]').disabled = !!no; }
    else if (e.target.id === 'cmkP') st.purpose = e.target.value;
    else if (e.target.id === 'cmkQ') { st.q = e.target.value; paint(); focusQ(); }
  };
  const toggle = (id) => { st.picked = st.picked.includes(id) ? st.picked.filter((x) => x !== id) : [...st.picked, id]; st.q = ''; paint(); focusQ(); };
  d.onclick = (e) => {
    if (e.target === d) return d.close(); // the scrim
    const p = e.target.closest('[data-pick]'); if (p) return toggle(p.dataset.pick);
    const u = e.target.closest('[data-un]'); if (u) return toggle(u.dataset.un);
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'x') d.close();
    else if (a === 'priv') { st.priv = !st.priv; const sw = d.querySelector('.cmsw'); sw.setAttribute('aria-checked', st.priv); d.querySelector('#cmkH').textContent = st.priv ? 'Only people added can see it.' : 'Anyone in the room can find and join it.'; }
    else if (a === 'back') { st.step = 1; paint(); focusName(); }
    else if (a === 'skip') make(false);
  };
  d.onsubmit = (e) => { e.preventDefault(); if (st.step === 1) { if (nameNo(st.name)) return; st.name = st.name.replace(/-+$/, ''); st.step = 2; paint(); focusQ(); } else make(true); };
  d.onkeydown = (e) => {
    e.stopPropagation(); // the room's single-key shortcuts stay out of the dialog
    if (st.step === 2) pickKeys(e, d, st, toggle);
  };
  d.onclose = () => { d.remove(); $('#cjump')?.focus({ preventScroll: true }); };
  paint(); document.body.appendChild(d); d.showModal(); focusName();
}
window.chatMake = makeOpen;
// ---------- add people ----------
// From the row menu, the header's person+ and /invite. POST /api/chat/channel {op:'add'}, the CLI's channels add.
// The server adds them straight away and writes the "Sam added Tess" row. The owner's last row opens Settings > People,
// where a new person gets the passkey invite: chat doesn't grow a second invite flow.
function addOpen(ch, pre = []) {
  closeMenu(); $('#cmake')?.remove(); const r = chRow(ch); if (!r) return;
  const inCh = r.in || [], back = document.activeElement;
  const d = document.createElement('dialog'); d.id = 'cmake'; d.setAttribute('aria-labelledby', 'cmkT');
  const st = { picked: pre.filter((x) => pickable().some((p) => p.id === x) && !inCh.includes(x)), q: '' };
  const paint = () => {
    const n = st.picked.length;
    d.innerHTML = `<form method="dialog" class="cmk2"><header><h2 id="cmkT">Add people to ${esc(r.name)}</h2><button type="button" class="x" data-a="x" aria-label="Close">×</button></header>
      ${pickHtml(st, inCh, me().id === 'owner')}
      <footer><button type="button" class="btn" data-a="x">Cancel</button><span class="cmgap"></span><button type="submit" class="btn primary" data-a="add"${n ? '' : ' disabled'}>${n ? `Add ${n}` : 'Add'}</button></footer></form>`;
  };
  const focusQ = () => { const i = d.querySelector('#cmkQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  const toggle = (id) => { if (inCh.includes(id)) return; st.picked = st.picked.includes(id) ? st.picked.filter((x) => x !== id) : [...st.picked, id]; st.q = ''; paint(); focusQ(); };
  d.oninput = (e) => { if (e.target.id === 'cmkQ') { st.q = e.target.value; paint(); focusQ(); } };
  d.onclick = (e) => {
    if (e.target === d) return d.close();
    if (e.target.closest('[data-invite]')) { d.close(); B.stab = 'people'; return setView('settings'); }
    const p = e.target.closest('[data-pick]'); if (p) return toggle(p.dataset.pick);
    const u = e.target.closest('[data-un]'); if (u) return toggle(u.dataset.un);
    if (e.target.closest('[data-a=x]')) d.close();
  };
  d.onsubmit = async (e) => {
    e.preventDefault(); const b = d.querySelector('[data-a=add]'); if (b.disabled || !st.picked.length) return; b.disabled = true;
    const out = await api('/chat/channel', { op: 'add', ch, members: st.picked, human: me().id });
    if (!out || out.error) { b.disabled = false; return toast(out?.error || "Couldn't reach the room."); }
    d.close(); await loadChannels(); if (C.ch === ch) loadStream(ch); // the "added Ada" row
  };
  d.onkeydown = (e) => { e.stopPropagation(); pickKeys(e, d, st, toggle); };
  d.onclose = () => { d.remove(); (back?.isConnected ? back : $('#cta'))?.focus({ preventScroll: true }); };
  paint(); document.body.appendChild(d); d.showModal(); focusQ();
}
window.chatAdd = addOpen;
async function loadChannels() {
  const r = await api(`/chat/channels?human=${encodeURIComponent(me().id)}`); if (!r || r.error) return;
  C.list = r; const fresh = C.nl?.ch !== C.ch; readOpen(); paintList(); paintHead(); paintJoin();
  if (fresh && C.nl?.at != null) { C.shown = ''; paintStream(false); } // opened before the list came: draw its New line
  if (C.ch) $('#cta').placeholder = placeholder(C.ch); // names come with the list: '#site' becomes '#Website relaunch'
}
const listSoon = () => { clearTimeout(C.lt); C.lt = setTimeout(loadChannels, 800); };

// ---------- stream ----------
const body = (text) => mentionHtml(md(text)); // task ids: linkTasks after paint, as in the 1:1
function paintHead() {
  const id = C.ch; if (!id) return;
  $('#cname').textContent = chName(id);
  let sub = '', btn = '';
  // Two lengths: the short one shows under 760px, so a phone header never truncates.
  let short = '';
  if (id === 'browse') sub = 'Every channel you can see. Join one to keep it in your list.';
  else if (id === 'team') { sub = 'Everyone. Only people you @name wake up.'; short = 'Only @named people wake up'; }
  else if (id.startsWith('goal:')) { const g = goalOf(id), o = (g?.owner && S.sq[g.owner]?.name) || 'the lead'; sub = [`Goes to ${o} unless you @name someone`, g?.due && `due ${new Date(g.due + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'short' })}`].filter(Boolean).join(' · '); short = `Posts go to ${o}`; btn = 'Open goal'; }
  else if (id.startsWith('ch:')) { const r = chRow(id), n = r?.members || 0; sub = [r?.private && 'Private', r?.purpose, `${n} ${n === 1 ? 'member' : 'members'}`].filter(Boolean).join(' · '); short = r?.purpose && sub.length > 40 ? `${n} ${n === 1 ? 'member' : 'members'}` : ''; }
  else {
    const sid = id === 'lead' ? leadId() : id.slice(3), s = S.sq[sid];
    // The 1:1 header's words: Paused, status word or Here, then the note while not idle.
    if (s) { const st = s.status || 'idle'; sub = (s.paused ? 'Paused' : (!quietWait(s, st) && statusWord(s, st)) || 'Here') + (s.note && st !== 'idle' && !quietWait(s, st) ? ` · ${s.note}` : ''); short = sub.length > 40 ? (s.paused ? 'Paused' : statusWord(s, st) || 'Here') : ''; btn = id === 'lead' ? 'Open office' : 'Open 1:1'; }
    else sub = 'Person';
  }
  $('#csub').innerHTML = short ? `<span class="sw">${esc(sub)}</span><span class="sn">${esc(short)}</span>` : esc(sub); $('#copen').hidden = !btn; $('#copen').textContent = btn;
  $('#cadd').hidden = !(id.startsWith('ch:') && !unjoined(id)); // person+: custom channels you're in
}
// Groups: same sender within 5 minutes on the same day. Runs of 3+ Done/Idle status rows fold into one line.
// A squiggle's own stream (its DM, or #lead) reads like its 1:1: the same chatline.js rules fold "Handled."
// replies with their team reports, drop DONE/IDLE lines from replies, and hide the end rows the 1:1 hides.
function agentShape(msgs, sid) {
  const lead = !!S.sq[sid]?.lead, h = [];
  for (const m of msgs) {
    const ts = tsOf(m.ts);
    if (m.kind === 'status') { if (endShown(lead, m.status, m.text)) h.push({ ...m, word: endWord(m.status, m.proactive, STATUS) }); continue; }
    if (m.kind === 'msg' && m.from.kind === 'squiggle' && m.from.id === sid && !m.wake && !m.state) {
      const t = stripStatus(m.text);
      if (!m.imgs?.length && (HANDLED.test(t) || (!t && lead))) { foldStep(h, ts); continue; }
      if (!t && !m.imgs?.length) continue;
      if (foldFirst(h)) foldStep(h, ts); // a report answered in words joins the fold; the answer stands below
      h.push({ ...m, text: t, own: !m.imgs?.length, plain: t.split('\n')[0].slice(0, 160), ts }); continue;
    }
    const rep = m.kind === 'msg' && m.from.kind === 'harness' && reportLines(m.text);
    const peer = m.kind === 'msg' && m.from.kind === 'peer'; // a peer message wakes the lead; "Handled." folds it with its room
    if (m.kind === 'msg') h.since = m.from.kind === 'harness' || peer ? ts : null;
    h.push(m.kind === 'msg' && m.from.kind === 'harness' ? { ...m, rep, wk: wakeText(m.text), ts } : peer ? { ...m, wk: peerItem(peerMsg(`peer:${m.from.id}`, m.text)), ts } : m.wake ? { ...m, wakeRow: true } : m); // "From the lead", "Mentioned": a wake row, as in the 1:1
  }
  return h;
}
const agentOf = (ch) => (ch === 'lead' ? leadId() : ch?.startsWith('dm:') && S.sq[ch.slice(3)] ? ch.slice(3) : null);
function streamHtml(msgs) {
  const sid = agentOf(C.ch); if (sid) msgs = agentShape(msgs, sid);
  if (!msgs.length) return `<p class="cempty">${emptyLine(C.ch)}</p>`;
  const out = []; let prev = null, day = '', nl = C.nl?.ch === C.ch ? C.nl.at : null;
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i], t = tsOf(m.ts);
    if (dayKey(t) !== day) { day = dayKey(t); out.push(`<div class="cday" role="separator"><span>${dayName(t)}</span></div>`); prev = null; }
    if (nl != null && t > nl && othersLine(m)) { out.push('<div class="cnewl" role="separator" aria-label="New messages"><span>New</span></div>'); nl = null; prev = null; } // spec section 5
    if (m.fold) { out.push(foldHtml(m)); prev = null; continue; }
    if (m.kind === 'cleared') { out.push(`<p class="cempty ccleared">${esc(m.text)}</p>`); prev = null; continue; }
    if (m.kind === 'system') { out.push(`<div class="cst croom"><span class="cstn">${esc(m.text)} <time datetime="${new Date(t).toISOString()}" title="${fullDate(t)}">${hm(t)}</time></span></div>`); prev = null; continue; } // "Sam created #x"
    if (quiet(m)) {
      let j = i; while (j + 1 < msgs.length && quiet(msgs[j + 1]) && dayKey(tsOf(msgs[j + 1].ts)) === day) j++;
      if (j - i >= 2) { out.push(`<div class="cfold"><button type="button" class="cmore">Show ${j - i + 1} status lines</button><div hidden>${msgs.slice(i, j + 1).map(statusHtml).join('')}</div></div>`); i = j; prev = null; continue; }
    }
    if (m.kind === 'status' || isWake(m)) { out.push(statusHtml(m)); prev = null; continue; }
    const same = prev && prev.from.id === m.from.id && prev.from.kind === m.from.kind && t - tsOf(prev.ts) < MIN5 && prev.ch === m.ch;
    out.push(msgHtml(m, !same)); prev = m;
  }
  return out.join('');
}
// A harness wake prompt is one dim row ("Woke for t2"), not a message.
const isWake = (m) => m.kind === 'msg' && (m.from.kind === 'harness' || !!m.wakeRow);
const quiet = (m) => isWake(m) || (m.kind === 'status' && ['done', 'idle'].includes(m.status));
const timeHtml = (t) => `<time datetime="${new Date(t).toISOString()}" title="${fullDate(t)}">${hm(t)}</time>`;
// "N updates handled": opens to the reports it answered, as in the 1:1.
function foldHtml(f) {
  const li = ({ r, ts }) => { const x = reportItem(r); return `<div class="cst"><span class="cstn">${x.name ? `<b>${esc(x.name)}</b> ` : ''}${esc(x.text)} ${timeHtml(ts)}</span></div>`; };
  const title = foldTitle(f.fold.length);
  return `<div class="cfold chandled" data-t="${esc(title)}"><button type="button" class="cmore">${title}</button><div hidden>${f.fold.map(li).join('')}</div></div>`;
}
function statusHtml(m) {
  const t = tsOf(m.ts), time = `<time datetime="${new Date(t).toISOString()}" title="${fullDate(t)}">${hm(t)}</time>`;
  if (m.rep) return `<div class="cst"><span class="cstw s-idle">Reports</span><span class="cstn">${esc(m.rep.map((r) => reportItem(r).name).filter(Boolean).join(', '))} ${time}</span></div>`;
  if (m.wakeRow) return `<div class="cst"><span class="cstw s-idle">${esc(wakeLabel(m.wake))}</span><span class="cstn">${esc(String(m.text).split('\n')[0].slice(0, 80))} ${time}</span></div>`;
  if (isWake(m)) {
    const ids = [...new Set(String(m.text).match(/\bt\d{2,}\b/g) || [])].slice(0, 3);
    return `<div class="cst"><span class="cstw s-idle">Woke</span><span class="cstn">${ids.length ? `for ${ids.join(', ')}` : ''} ${time}</span></div>`;
  }
  const w = whoIs(m.from);
  return `<div class="cst"><span class="cstw s-${esc(m.status)}">${esc(m.word || STATUS[m.status] || m.status)}</span><span class="cstn"><b>${esc(w.name)}</b>${m.text ? ' ' + tailKeep(esc(m.text), time) : ' ' + time}</span></div>`;
}
function msgHtml(m, head, bar = true) {
  const w = whoIs(m.from), t = tsOf(m.ts), sys = m.from.kind === 'harness' || m.from.kind === 'terminal', peer = m.from.kind === 'peer';
  // Another room's lead: the words inside the fence; the model alone reads the untrusted framing.
  const text = peer ? body(peerMsg(`peer:${m.from.id}`, m.text).text) : sys ? `<details class="csysd"><summary>${esc(String(m.text).split('\n')[0].slice(0, 140))}</summary>${body(m.text)}</details>` : body(m.text);
  const imgs = (m.imgs || []).map((u) => /\.(png|jpe?g|gif|webp)$|^data:image\//i.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener"><img class="cimg" src="${esc(u)}" alt="Image" loading="lazy"></a>` : attHtml(u)).join('');
  const state = m.state === 'failed' ? ' failed' : m.state && m.state !== 'sent' ? ' pending' : '';
  // Reactions ride the 1:1's key (squiggle id + event time), so a reaction shows in both views.
  const sid = agentOf(C.ch), rx = sid && !m.state && !sys && (m.from.kind === 'human' || m.from.id === sid) ? ` data-ts="${t}"` : '';
  // The 1:1's words (sending.js), so a send reads the same in both views.
  const foot = m.state === 'failed' ? `<div class="cfail">${SEND_WORDS.failed} <button type="button" class="cretry" data-p="${m.pid}">Try again</button></div>` : m.state ? `<div class="cto">${SEND_WORDS[m.state]}${m.state === 'sent' && m.to ? ` to ${esc(m.to)}` : ''}</div>` : '';
  const time = timeHtml(t);
  // A message between two people that @named squiggles: they got only this line and answer in their own chats.
  const asked = (m.asked || []).filter((x) => S.sq[x]), ask = asked.length ? `<div class="casked">Only ${asked.map((x) => `<button type="button" class="clink" data-goch="${esc(x === leadId() ? 'lead' : `dm:${x}`)}">${esc(S.sq[x].name)}</button>`).join(asked.length > 2 ? ', ' : ' and ')} got this. ${asked.length > 1 ? 'Their answers are in their chats' : 'The answer is in its chat'}.</div>` : '';
  const from = m.ch && m.ch !== C.ch && C.ch?.startsWith('dm:') ? `<span class="cin">in ${esc(chName(m.ch))}</span>` : '';
  // A name or face opens the sender's profile in Detail; a settled line gets the hover bar.
  const who = sys || peer ? '' : ` data-wk="${esc(m.from.kind)}" data-who="${esc(m.from.id)}"`, name = sys || peer ? `<b>${esc(w.name)}</b>` : `<button type="button" class="cwho"${who}>${esc(w.name)}</button>`;
  return `<div class="cm${head ? ' head' : ''}${sys ? ' sys' : ''}${peer ? ' peer' : ''}${state}"${m.pid ? ` data-p="${m.pid}"` : ''}${m.state ? '' : ` data-m="${t}"`}>${head ? `<span class="cav"${who}>${w.face}</span>` : `<span class="cav">${time}</span>`}<div class="cb"${rx}>${head ? `<div class="cmeta">${name}${time}${from}</div>` : ''}<div class="ctext">${text}</div>${imgs}${ask}${foot}</div>${bar && !m.state && !sys && !peer ? barHtml(!!rx) : ''}</div>`;
}
const skeleton = () => [0, 1, 2].map((i) => `<div class="cm head cskel"><span class="cav"></span><div class="cb"><i style="width:${[22, 30, 18][i]}%"></i><i style="width:${[78, 54, 66][i]}%"></i>${i === 1 ? '<i style="width:40%"></i>' : ''}</div></div>`).join('');
const atBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 40;
// Opening a channel lands where Slack does: on the first unread line (New), or with nothing unread on the
// newest line. Late arrivals (the fresh read after a cached paint, the unread list, images) land it again until the
// reader scrolls, taps or types in the stream, or 3 seconds pass.
const landing = () => !!C.land && C.land.ch === C.ch && Date.now() < C.land.until;
function landStream(el) {
  const nl = el.querySelector('.cnewl');
  if (nl) el.scrollTop += nl.getBoundingClientRect().top - el.getBoundingClientRect().top - 40; else el.scrollTop = el.scrollHeight;
}
function paintStream(keep) {
  if (C.ch === 'browse') return; // the stream area holds Browse
  const el = $('#cstream'), id = C.ch, c = C.cache.get(id);
  const msgs = c ? [...c, ...csends.of(id).map(asMsg)] : null;
  const html = msgs ? streamHtml(msgs) : skeleton();
  if (msgs && C.placed !== id) keep = false; // the first lines after the skeleton land the view as an open does
  if (html === C.shown && keep) return; // nothing changed: no repaint, no layout shift
  const stick = !keep || atBottom(el), before = el.scrollHeight - el.scrollTop, oldN = Number(el.dataset.n || 0);
  // Folded status runs a reader opened stay open across a refresh.
  const open = new Set([...el.querySelectorAll('.cfold.open')].map((f) => f.querySelector('.cstn')?.textContent));
  el.innerHTML = html; C.shown = html; linkTasks(el); paintChatRx(el); el.dataset.n = msgs?.length || 0; el.setAttribute('aria-busy', String(!msgs));
  el.querySelectorAll('.cfold').forEach((f) => { if (open.has(f.querySelector('.cstn')?.textContent)) { f.classList.add('open'); f.querySelector('div').hidden = false; f.querySelector('.cmore').textContent = f.dataset.t || 'Hide status lines'; } });
  if (!keep) C.land = { ch: id, until: Date.now() + 3000 };
  if (landing()) landStream(el);
  else if (stick) el.scrollTop = el.scrollHeight;
  else { el.scrollTop = el.scrollHeight - before; const n = (msgs?.length || 0) - oldN; if (n > 0) newPill(n); }
  if (msgs) C.placed = id;
  // An image that loads late grows the stream: land again, or re-pin if the reader was at the bottom (the 1:1 does the same).
  C.stuck = atBottom(el);
  for (const i of el.querySelectorAll('img')) if (!i.complete) i.addEventListener('load', () => { if (landing()) landStream(el); else if (C.stuck) el.scrollTop = el.scrollHeight; }, { once: true });
}
function newPill(n) { C.fresh += n; const b = $('#cnew'); b.textContent = `${C.fresh} new message${C.fresh === 1 ? '' : 's'} ↓`; b.hidden = false; }
async function unlockThread() {
  const ch = C.ch, r = await unlocked(() => api(`/chat/read?ch=${encodeURIComponent(ch)}&n=1`), 'Unlock your messages');
  if (!r) return; // cancelled
  if (r.error) return toast(r.error);
  loadChannels(); if (C.ch === ch) loadStream();
}
async function loadStream(id = C.ch) {
  if (id === 'browse') return;
  const seq = ++C.seq, r = await api(`/chat/read?ch=${encodeURIComponent(id)}&n=200&human=${encodeURIComponent(me().id)}`);
  if (seq !== C.seq && id === C.ch) return; // a newer read for this channel is on its way
  // Messages between two people need this browser signed in, even where the room skips the passcode.
  if (r?.unlock) { C.cache.delete(id); if (id === C.ch) { $('#cstream').innerHTML = `<div class="cempty"><p>Messages with ${esc(chName(id))} need your passcode on this browser.</p><button class="chip primary" data-unlock>Unlock</button></div>`; C.shown = ''; } return; }
  if (!r || r.error) { if (id === C.ch && !C.cache.has(id)) { $('#cstream').innerHTML = `<p class="cempty">${esc(r?.error ? `Couldn't open ${chName(id)}: ${r.error}` : `Couldn't reach the room. It retries when the room is back.`)}</p>`; C.shown = ''; } return; }
  C.cache.set(id, r.messages || []);
  // A line on its way goes once the channel holds it; an older post with the same words doesn't count.
  for (const p of csends.of(id)) if ((r.messages || []).some((m) => sameWords(p.text, m.text) && m.from.kind === 'human' && tsOf(m.ts) >= p.ts - 60e3)) csends.echoed(id, p.text);
  if (id === C.ch) { paintStream(true); detRefresh(); showWanted(); }
}
// New replies land in an open thread without losing the reply being typed.
function detRefresh() {
  const d = C.det; if (!d || d.ch !== C.ch || !detOpen()) return;
  if (d.kind !== 'thread') return detPaint();
  const m = msgAt(d.ts), n = m ? repliesTo(m).length : -1; if (n === d.n) return; d.n = n;
  const had = document.activeElement?.id === 'cdta'; detPaint(); if (had) { const ta = $('#cdta'); ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
const streamSoon = () => { clearTimeout(C.rt); C.rt = setTimeout(() => loadStream(), 150); };

// ---------- browse channels ----------
// In the stream area, not a modal: search, All/Goals/Channels/Archived, rows with purpose (or owner and due), members, Join or Joined.
// GET /api/chat/browse, the CLI's channels browse. A row opens the channel: a preview with a Join bar if you're not in it.
const BR_F = [['all', 'All'], ['goal', 'Goals'], ['channel', 'Channels'], ['archived', 'Archived']];
async function loadBrowse() {
  C.br ||= { q: '', f: 'all', rows: null }; if (!C.br.rows) paintBrowse(true);
  const r = await api(`/chat/browse?human=${encodeURIComponent(me().id)}`);
  if (!r || r.error) { if (!C.br.rows) $('#cstream').innerHTML = `<p class="cempty">${esc(r?.error ? `Couldn't list channels: ${r.error}` : "Couldn't reach the room. It retries when the room is back.")}</p>`; return; }
  C.br.rows = r.channels; if (C.ch === 'browse') paintBrowse(true);
}
function browseRows() {
  const { q, f, rows } = C.br, w = q.trim().toLowerCase().replace(/^#/, '');
  return (rows || []).filter((x) => (f === 'archived' ? x.archived : !x.archived && (f === 'all' || x.kind === f)) && (!w || `${x.name} ${x.purpose || ''}`.toLowerCase().includes(w)));
}
function browseRow(x) {
  const g = x.kind === 'goal' && goalOf(x.id), o = x.owner && (S.sq[x.owner]?.name || x.owner);
  const dim = x.purpose || (x.kind === 'goal' ? [o && `${o}'s goal`, x.due && `due ${new Date(x.due + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'short' })}`].filter(Boolean).join(' · ') || g?.title || '' : x.id === 'team' ? 'Everyone in the room' : x.id === 'lead' ? `Talk to ${S.sq[leadId()]?.name || 'the lead'}` : '');
  const end = x.archived ? '<span class="cbrj">Archived</span>' : x.joined ? '<span class="cbrj"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>Joined</span>' : `<button type="button" class="btn" data-join="${esc(x.id)}" aria-label="Join ${esc(x.name)}">Join</button>`;
  return `<li class="cbrr"><button type="button" class="cbro" data-open="${esc(x.id)}"><span class="cn">${esc(x.name)}${x.private ? ' <span class="cbrp">Private</span>' : ''}</span>${dim ? `<span class="cbrd">${esc(dim)}</span>` : ''}</button>${x.members != null ? `<span class="cbrm">${x.members} ${x.members === 1 ? 'member' : 'members'}</span>` : ''}${end}</li>`;
}
function paintBrowse(all) {
  const el = $('#cstream'), { q, f, rows } = C.br;
  const list = rows ? browseRows().map(browseRow).join('') || `<li class="cnone">${q.trim() ? `No channel called '${esc(q.trim())}'.` : f === 'archived' ? 'No archived channels.' : 'No channels here.'}</li>` : '<li class="cnone">Loading…</li>';
  if (!all && el.querySelector('.cbr')) { el.querySelector('.cbrl').innerHTML = list; return; }
  el.innerHTML = `<div class="cbr"><input id="cbrQ" type="search" placeholder="Search channels" aria-label="Search channels" autocomplete="off" value="${esc(q)}">
    <div class="cbrf" role="group" aria-label="Show">${BR_F.map(([k, l]) => `<button type="button" class="btn" data-f="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div>
    <ul class="cbrl" role="list">${list}</ul></div>`;
  C.shown = ''; el.setAttribute('aria-busy', String(!rows));
  const i = $('#cbrQ'); i.oninput = () => { C.br.q = i.value; paintBrowse(false); };
}
async function browseClick(e) {
  const fb = e.target.closest('[data-f]'); if (fb) { C.br.f = fb.dataset.f; paintBrowse(true); return $(`#cstream [data-f="${fb.dataset.f}"]`)?.focus(); }
  const j = e.target.closest('[data-join]');
  if (j) { j.disabled = true; const r = await listOp('join', j.dataset.join); if (!r || r.error) { j.disabled = false; return toast(r?.error || "Couldn't reach the room."); } await Promise.all([loadChannels(), loadBrowse()]); return; }
  const o = e.target.closest('[data-open]'); if (o) chatOpen(o.dataset.open);
}

// ---------- detail panel ----------
// One panel: a thread, a task card, a profile or a channel's details. 360px beside the stream above 1100px; a sheet over
// it with a scrim from 761 to 1100px; full screen with Done on a phone. ✕, Done, the scrim or Esc close it.
// No new store: a reply is a channel post that quotes its parent's first line, and the thread is the posts that do.
const quoteOf = (m) => `> ${String(m.text || '').split('\n').find((l) => l.trim())?.replace(/^>\s*/, '').slice(0, 80) || 'Image'}`;
const repliesTo = (m) => { const q = quoteOf(m); return (C.cache.get(C.ch) || []).filter((x) => x !== m && x.kind === 'msg' && String(x.text || '').startsWith(q + '\n')); };
const msgAt = (ts) => (C.cache.get(C.ch) || []).find((m) => m.kind === 'msg' && tsOf(m.ts) === +ts);
const detOpen = () => !!$('#cdet') && !$('#cdet').hidden;
function detShow(d) {
  C.det = { ...d, ch: C.ch }; const el = $('#cdet'), back = document.activeElement;
  if (!detOpen()) C.detBack = back;
  el.hidden = false; $('#cscrim').hidden = false; $('#chatView').classList.add('det');
  detPaint(); el.querySelector('.cdx').focus({ preventScroll: true });
}
function detClose() {
  if (!detOpen()) return false;
  $('#cdet').hidden = true; $('#cscrim').hidden = true; $('#chatView').classList.remove('det'); C.det = null;
  const b = C.detBack; C.detBack = null; (b?.isConnected ? b : $('#cta'))?.focus({ preventScroll: true }); return true;
}
function detPaint() {
  const d = C.det, el = $('#cdet'); if (!d || !el) return;
  const titles = { thread: 'Thread', task: d.id, profile: 'Profile', channel: 'Details' };
  let html = '';
  if (d.kind === 'task') html = taskDet(d.id);
  else if (d.kind === 'profile') html = profileDet(d.who);
  else if (d.kind === 'channel') html = channelDet(d.id);
  else html = threadDet(d.ts);
  el.innerHTML = `<header class="cdh"><h2 id="cdetT">${esc(titles[d.kind] || '')}</h2>${d.kind === 'thread' ? `<span class="cdsub">${esc(chName(d.ch))}</span>` : ''}<button type="button" class="cdx" aria-label="Close" title="Close (Esc)"><span class="cdxx" aria-hidden="true">×</span><span class="cddone">Done</span></button></header><div class="cdb">${html}</div>`;
  linkTasks(el.querySelector('.cdb'));
  if (d.kind === 'thread') { const ta = el.querySelector('#cdta'); ta.value = C.detDraft?.[d.ts] || ''; growTa(ta)(); }
}
function taskDet(id) {
  const t = held(id);
  if (t ? t.cut : !B.none.has(id)) { const n = C.detTry === id ? null : (C.detTry = id, noteOf(id)); n?.then(() => { if (C.det?.id === id) detPaint(); C.detTry = ''; }); if (!t) return `<p class="cdnone">${B.asking.has(id) ? 'Loading…' : 'Couldn’t load that note.'}</p>`; }
  if (!t) return `<p class="cdnone">${esc(id)} isn't on the board.</p>`;
  const st = COLS.find(([s]) => s === t.status)?.[1] || t.status, g = t.goal && goalById(t.goal);
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  return `<p class="cdst s-${esc(t.status)}">${esc(st)}</p><p class="cdtt">${esc(t.title)}</p>
    <dl class="cddl">${row('Owner', t.owner && esc(ownerName(t.owner)))}${row('Goal', g ? esc(g.title) : t.goal && esc(t.goal))}${row('Done when', t.doneWhen && esc(t.doneWhen))}${row('Branch', t.branch && `<code>${esc(t.branch)}</code>`)}${row('Note', t.note && esc(t.note))}</dl>
    <div class="cdact"><button type="button" class="btn" data-d="board" data-id="${esc(t.id)}">Open on the board</button></div>`;
}
function profileDet(f) {
  const w = whoIs(f);
  if (f.kind !== 'squiggle' || !S.sq[f.id]) return `<div class="cdpf"><span class="cdav">${w.face}</span><div><p class="cdnm">${esc(w.name)}</p><p class="cddim">${f.kind === 'human' ? 'Person' : esc(w.name)}</p></div></div>`;
  const s = S.sq[f.id], st = s.status || 'idle', word = s.paused ? 'Paused' : statusWord(s, st) || 'Here';
  const care = charterLine(s.charter, 'What you care about'), goals = (B.goals?.active || []).filter((g) => g.owner === f.id);
  const open = B.tasks.filter((t) => t.owner === f.id && !['done', 'dropped'].includes(t.status)).length;
  return `<div class="cdpf"><span class="cdav">${w.face}</span><div><p class="cdnm">${esc(s.name)}</p><p class="cddim">${esc(s.role || '')}</p></div></div>
    <dl class="cddl"><dt>Status</dt><dd>${esc(word)}${s.note && st !== 'idle' ? ` · ${esc(s.note)}` : ''}</dd>${care ? `<dt>Cares about</dt><dd>${esc(care)}</dd>` : ''}${goals.length ? `<dt>Goals</dt><dd>${goals.map((g) => esc(g.title)).join('<br>')}</dd>` : ''}<dt>Open tasks</dt><dd>${open}</dd></dl>
    <div class="cdact">${C.ch !== `dm:${f.id}` ? `<button type="button" class="btn" data-d="dm" data-id="${esc(f.id)}">Message</button>` : ''}<button type="button" class="btn" data-d="one" data-id="${esc(f.id)}">Open 1:1</button></div>`;
}
function channelDet(id) {
  const r = chRow(id), g = goalOf(id), ins = r?.in || [];
  const who = (x) => esc(S.sq[x]?.name || humanName(B.humans, x) || x);
  return `<p class="cdnm">${esc(chName(id))}</p>${r?.purpose ? `<p class="cddim">${esc(r.purpose)}</p>` : g ? `<p class="cddim">${esc(g.title)}</p>` : ''}
    <h3 class="cdh3">Members${ins.length ? ` (${ins.length})` : ''}</h3>${ins.length ? `<ul class="cdmem" role="list">${ins.map((x) => `<li><button type="button" class="cdwho" data-who="${esc(x)}">${who(x)}</button></li>`).join('')}</ul>` : `<p class="cddim">${id === 'team' ? 'Everyone in the room.' : g ? `${esc(S.sq[g.owner]?.name || 'The lead')} and the goal's task owners.` : 'No member list.'}</p>`}`;
}
function threadDet(ts) {
  const m = msgAt(ts);
  if (!m) return '<p class="cdnone">That message isn\'t in this channel any more.</p>';
  const reps = repliesTo(m), q = quoteOf(m), strip = (x) => ({ ...x, text: String(x.text).slice(q.length + 1).replace(/^\n/, '') });
  return `<div class="cdth">${msgHtml(m, true, false)}</div><p class="cdcount">${reps.length ? `${reps.length} ${reps.length === 1 ? 'reply' : 'replies'}` : 'No replies yet.'}</p>${reps.map((x) => msgHtml(strip(x), true, false)).join('')}
    <form id="cdcomp" autocomplete="off"><div class="cbox"><textarea id="cdta" rows="1" aria-label="Reply"></textarea><button type="submit" class="csend" aria-label="Send reply" title="Send (Enter)"><svg viewBox="0 0 16 16"><path d="M2.5 8h10M8.5 4l4 4-4 4"/></svg></button></div></form>`;
}
function detSend() {
  const ta = $('#cdta'), m = C.det && msgAt(C.det.ts), text = ta?.value.trim(); if (!m || !text) return;
  chatSend(C.ch, `${quoteOf(m)}\n\n${text}`); ta.value = ''; delete (C.detDraft ||= {})[C.det.ts]; ta.focus();
}
// The hover bar's three actions (spec "Messages"): react (squiggle streams, the 1:1's picker), Reply, Copy link.
const barHtml = (rx) => `<div class="chov" role="toolbar" aria-label="Message actions">${rx ? '<button type="button" data-h="rx" aria-label="Add a reaction" title="Add a reaction"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M5.5 9.5c.6 1 1.5 1.5 2.5 1.5s1.9-.5 2.5-1.5"/><path d="M6 6.2v.1M10 6.2v.1"/></svg></button>' : ''}<button type="button" data-h="reply">Reply</button><button type="button" data-h="link">Copy link</button></div>`;
function barDo(b) {
  const ts = b.closest('.cm')?.dataset.m; if (!ts) return;
  if (b.dataset.h === 'rx') return rxPick(b, agentOf(C.ch), +ts);
  return barAct(b.dataset.h, ts);
}
// Reply and Copy link, from the hover bar or the phone's long-press sheet.
async function barAct(h, ts) {
  if (h === 'reply') return detShow({ kind: 'thread', ts: +ts });
  try { await navigator.clipboard.writeText(`${chatLink(C.ch)}&m=${ts}`); toast('Link copied.'); } catch { toast("Couldn't copy the link."); }
}
// A copied link (…&m=<time>) lands on its message once the stream holds it.
function showWanted() {
  if (!C.wantM) return; const cm = $(`#cstream .cm[data-m="${CSS.escape(C.wantM)}"]`); if (!cm) return;
  C.wantM = ''; cm.scrollIntoView({ block: 'center' }); cm.classList.add('hit'); setTimeout(() => cm.classList.remove('hit'), 2000);
}

function chatOpen(id, nav, list) {
  id = String(id || '');
  if (id && !id.includes(':') && !['team', 'lead', 'browse'].includes(id)) id = (B.goals?.active || []).some((g) => g.id === id.replace(/^#/, '')) ? `goal:${id.replace(/^#/, '')}` : `dm:${id.replace(/^@/, '').toLowerCase()}`;
  id ||= C.ch || cget(CK.ch, '') || 'team';
  if (!$('#chatView .csb')) chatBuild();
  const el = $('#cstream');
  if (C.ch && C.ch !== id) saveDraft();
  const changed = C.ch !== id, again = C.again; C.again = false; if (changed && C.det && ['thread', 'channel'].includes(C.det.kind)) detClose();
  if (changed) { clearTimeout(C.nlt); C.nlt = 0; C.nl = null; }
  C.ch = id; cset(CK.ch, id); C.fresh = 0; $('#cnew').hidden = true;
  const reveal = !list && !$('#chatView').classList.contains('open');
  $('#chatView').classList.toggle('open', !list);
  if (!changed && (reveal || again)) { clearTimeout(C.nlt); C.nlt = 0; C.nl = null; readOpen(); C.shown = ''; paintStream(false); } // coming back to Chat, or a phone tapping the channel it last had, opens it as a fresh open does (New line, read)
  if (changed) { readOpen(); const ta = $('#cta'); ta.value = draftGet(dkey(id)); ta.placeholder = placeholder(id); C.size(); hideAsk(); C.shown = ''; paintStream(false); }
  // Jump to is a way in, not a filter that sticks: opening a conversation (and coming back to Chat) empties it.
  $('#cjump').value = '';
  paintList(); paintHead(); paintJoin(); paintChatLive(); if (id === 'browse') loadBrowse(); else loadStream(id);
  if (nav === 'push' && B.view === 'chat') history.pushState({ cpush: 1 }, '', location.pathname + viewUrl() + location.hash);
  else if (nav !== 'none' && B.view === 'chat') syncUrl();
  if (matchMedia('(pointer: fine)').matches && changed) $('#cta').focus({ preventScroll: true });
}
// A phone lands on the list (spec "Phone": screen 1 is the sidebar) unless the URL names a conversation.
function chatShow() { if (!$('#chatView .csb')) chatBuild(); C.again = true; loadChannels(); chatOpen(C.want || C.ch, undefined, CPHONE.matches && !C.want); C.want = ''; }

// ---------- composer ----------
// The box is the 1:1's (room.js): growTa sizing, keepDraft's store, wireAttach images, wireMic dictation.
// A squiggle's DM keeps its draft under the squiggle's id, the 1:1's key, so the two share it.
const dkey = (ch) => agentOf(ch) || ch;
function saveDraft() { if (C.ch) draftSet(dkey(C.ch), $('#cta').value); }
function paintJoin() {
  const b = $('#cjoin'); if (!b) return; const old = gone(C.ch), show = !!C.ch && (unjoined(C.ch) || old);
  $('#ccomp').classList.toggle('cbrowse', C.ch === 'browse'); $('#ccomp .cbox').hidden = old; b.querySelector('button').hidden = old;
  b.hidden = !show; if (show) b.querySelector('span').textContent = old ? `${chName(C.ch)} is archived. It's read-only.` : `You're not in ${chName(C.ch)}.`;
}
async function joinCh() {
  const id = C.ch, r = await api('/chat/list', { op: 'join', ch: id, human: me().id });
  if (!r || r.error) return toast(r?.error || "Couldn't reach the room.");
  await loadChannels(); if (C.ch === id) $('#cta').focus();
}
function hideAsk() { const a = $('#cask'); a.hidden = true; a.innerHTML = ''; }
// Sends ride the 1:1's tracker (sending.js): Sending, Still sending, Sent, Not sent and Try again.
const csends = sendTracker({
  post: async (p) => {
    const r = await unlocked(() => api('/chat/post', { ch: p.id, text: p.text, human: me().id, ...(p.toLead && { toLead: true }), ...(p.images?.length && { images: p.images }) }), 'Unlock your messages');
    if (r?.ask) { csends.drop(p); askLead(p); return r; }
    if (r?.error) toast(r.error);
    else if (r) { p.to = (r.to || []).map((x) => S.sq[x]?.name || x).join(', '); streamSoon(); if (unjoined(p.id)) loadChannels(); }
    return r || { error: 'unreachable' };
  },
  show: (p) => { if (p.id !== C.ch) return; paintStream(true); if (p.state === 'sending') $('#cstream').scrollTop = 1e9; },
  gone: (p) => { if (p.id === C.ch) paintStream(true); },
});
const asMsg = (p) => ({ pid: p.pid, ch: p.id, text: p.text, ts: p.ts, kind: 'msg', from: { kind: 'human', id: p.human }, state: p.state, to: p.to, ...(p.images?.length && { imgs: p.images }) });
const chatSend = (ch, text, images, toLead) => csends.add(ch, text, images, { pid: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`, ts: Date.now(), human: me().id, ...(toLead && { toLead }) });
function askLead(p) {
  const a = $('#cask'); a.hidden = false;
  a.innerHTML = '<span>No one named. Send to Lead?</span><button type="button" class="btn primary" data-a="lead">Send to Lead</button><button type="button" class="btn" data-a="cancel">Cancel</button>';
  a.onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; hideAsk(); if (b.dataset.a === 'lead') chatSend(p.id, p.text, p.images, true); else { const ta = $('#cta'); ta.value = p.text; C.size(); saveDraft(); ta.focus(); } };
  a.querySelector('[data-a=lead]').focus();
}
function send0() {
  const ta = $('#cta'), text = ta.value.trim(), f = $('#ccomp'); if ((!text && !f._imgs.length) || !C.ch) return;
  const inv = text.match(/^\/invite(?:\s+(.*))?$/i);
  if (inv && !f._imgs.length) { // /invite [@a @b]: the Add people picker with those picked
    if (document.body.classList.contains('invited')) return toast('Only the owner adds people to channels.');
    if (!C.ch.startsWith('ch:') || unjoined(C.ch)) return toast(C.ch.startsWith('ch:') ? 'Join the channel to add people.' : 'Only channels people made take /invite.');
    ta.value = ''; C.size(); draftSet(dkey(C.ch), ''); paintMirror(ta);
    return addOpen(C.ch, (inv[1] || '').split(/[\s,]+/).map((x) => x.replace(/^@/, '').toLowerCase()).filter(Boolean));
  }
  const images = takeImages(f);
  ta.value = ''; C.size(); draftSet(dkey(C.ch), ''); paintMirror(ta); hideAsk(); chatSend(C.ch, text, images);
}

// ---------- phone ----------
// A row tap from the list is a history step, so the system back (and Safari's edge swipe) returns to the list.
const chatPush = () => (CPHONE.matches && !$('#chatView').classList.contains('open') ? 'push' : undefined);
// The URL names the conversation only while it's on screen: a phone on the list has no ch.
const chatUrlOpen = () => !CPHONE.matches || !!$('#chatView')?.classList.contains('open');
function chatBack() {
  const v = $('#chatView');
  if (history.state?.cpush) return history.back(); // popstate lands on ?view=chat with no ch: chatShow paints the list
  v.classList.remove('open'); syncUrl(); if (!CPHONE.matches) $('#cjump').focus({ preventScroll: true });
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function phoneWire(v, st) {
  const main = v.querySelector('.cmain');
  // Swipe right from the left edge goes back, as on iOS. The stream follows the finger; past 80px (or a flick) it leaves.
  let sw = null;
  main.addEventListener('touchstart', (e) => { const t = e.touches[0]; sw = CPHONE.matches && v.classList.contains('open') && e.touches.length === 1 && t.clientX < 24 ? { x: t.clientX, y: t.clientY, t: e.timeStamp, dx: 0, on: false } : null; }, { passive: true });
  main.addEventListener('touchmove', (e) => {
    if (!sw) return; const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
    if (!sw.on) { if (Math.abs(dy) > 10 && Math.abs(dy) > dx) { sw = null; return; } if (dx < 10) return; sw.on = true; main.style.transition = 'none'; }
    sw.dx = Math.max(0, dx); main.style.transform = `translateX(${sw.dx}px)`; e.preventDefault();
  }, { passive: false });
  const swEnd = (e) => {
    if (!sw?.on) { sw = null; return; } const go = sw.dx > 80 || sw.dx / Math.max(1, e.timeStamp - sw.t) > 0.5; sw = null;
    main.style.transition = ''; main.style.transform = ''; if (go) chatBack();
  };
  main.addEventListener('touchend', swEnd); main.addEventListener('touchcancel', swEnd);
  // Long-press a message: the hover bar's actions as a sheet (emoji row, Reply, Copy link).
  let lp = null;
  const lpOff = () => { if (lp) clearTimeout(lp.timer); lp = null; };
  st.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return; const cm = e.target.closest('.cm[data-m]'); if (!cm || e.target.closest('a,button,input,textarea')) return;
    lp = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { lp = null; C.lpAt = Date.now(); navigator.vibrate?.(10); sheetOpen(cm); }, 450) };
  });
  st.addEventListener('pointermove', (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) lpOff(); });
  st.addEventListener('pointerup', lpOff); st.addEventListener('pointercancel', lpOff);
  st.addEventListener('contextmenu', (e) => { if (e.target.closest('.cm[data-m]') && matchMedia('(pointer: coarse)').matches) e.preventDefault(); });
  st.addEventListener('click', (e) => { if (Date.now() - (C.lpAt || 0) < 700) { e.preventDefault(); e.stopImmediatePropagation(); } }, true); // the lift after a long-press isn't a tap
}
function sheetClose() { $('#csheet')?.remove(); $('#cshscrim')?.remove(); document.removeEventListener('keydown', sheetKey, true); }
const sheetKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); sheetClose(); } };
function sheetOpen(cm) {
  sheetClose(); const ts = +cm.dataset.m, sid = agentOf(C.ch), rx = sid && S.rxOn !== false && cm.querySelector('.cb[data-ts]');
  const s = document.createElement('div'); s.id = 'csheet'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-label', 'Message actions');
  s.innerHTML = `${rx ? `<div class="csrx">${RX_PALETTE.slice(0, 6).map(rxBtn).join('')}<button type="button" data-more aria-label="More reactions" title="More reactions">+</button></div>` : ''}<button type="button" data-h="reply">Reply</button><button type="button" data-h="link">Copy link</button>`;
  const scrim = document.createElement('div'); scrim.id = 'cshscrim'; scrim.onclick = sheetClose;
  s.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.e) { sheetClose(); return rxSend(sid, ts, b.dataset.e); }
    if (b.hasAttribute('data-more')) { const at = cm.querySelector('.cb') || cm; sheetClose(); return rxPick(at, sid, ts); }
    sheetClose(); barAct(b.dataset.h, ts);
  };
  document.body.append(scrim, s); s.querySelector('button').focus({ preventScroll: true });
  document.addEventListener('keydown', sheetKey, true);
}

function chatBuild() {
  $('#chatView').innerHTML = `<aside class="csb" aria-label="Channels"><div class="cphead"><h1>Chat</h1><button type="button" id="csearch" aria-label="Search channels and people" title="Search" aria-expanded="false"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg></button></div><div class="cjw"><input id="cjump" type="search" placeholder="Jump to…" aria-label="Jump to a channel or person" autocomplete="off"><kbd aria-hidden="true">⌘K</kbd></div><nav id="clist"></nav></aside>
  <section class="cmain" aria-labelledby="cname"><header class="cvhead"><button type="button" class="cvback" aria-label="All channels" title="All channels"><svg viewBox="0 0 16 16"><path d="M10 3L5 8l5 5"/></svg></button><div class="cht"><h2 id="cname"></h2><div id="csub"></div></div><button type="button" id="cadd" class="btn" hidden aria-label="Add people" title="Add people"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5" r="2.5"/><path d="M1.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4M12.5 5v5M10 7.5h5"/></svg></button><button type="button" id="copen" class="btn" hidden></button></header>
  <div id="cstream" role="log" aria-live="polite" aria-labelledby="cname" tabindex="-1"></div><button type="button" id="cnew" hidden></button>
  <button type="button" class="waitbar" id="cwait" hidden></button><div class="act" id="cact" aria-live="polite"></div>
  <form id="ccomp" autocomplete="off"><div id="cjoin" hidden><span></span><button type="button" class="btn primary">Join</button></div><div id="cask" role="alert" hidden></div><div class="cbox"><textarea id="cta" rows="1" aria-label="Message"></textarea><button type="button" class="mic" title="Dictate">Dictate</button><button type="submit" class="csend" aria-label="Send" title="Send (Enter)"><svg viewBox="0 0 16 16"><path d="M2.5 8h10M8.5 4l4 4-4 4"/></svg></button></div></form></section>
  <div id="cscrim" hidden></div><aside id="cdet" role="complementary" aria-labelledby="cdetT" hidden></aside>`;
  const v = $('#chatView'), ta = $('#cta'), st = $('#cstream');
  $('#clist').oncontextmenu = (e) => { if (e.target.closest('[data-sec=channels] > .csh, [data-sec=channels] > .cadd')) { e.preventDefault(); return openMenu('h:channels', e.clientX, e.clientY); } const r = e.target.closest('.cli'); if (!r) return; e.preventDefault(); openMenu(r.querySelector('[data-ch]').dataset.ch, e.clientX, e.clientY); };
  $('#clist').onkeydown = (e) => { if (e.target.matches('[data-sec=channels] > .csh') && ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu')) { e.preventDefault(); return menuAt(e.target, 'h:channels'); } const r = e.target.closest('.crow'); if (r && ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu')) { e.preventDefault(); menuAt(r, r.dataset.ch); } };
  $('#clist').onclick = (e) => { const mk = e.target.closest('[data-make]'); if (mk) return makeOpen(mk.dataset.make); if (e.target.closest('[data-browse]')) return chatOpen('browse'); const mo = e.target.closest('[data-more]'); if (mo) return menuAt(mo, mo.dataset.more); const r = e.target.closest('[data-ch]'); if (r) return chatOpen(r.dataset.ch, chatPush()); const h = e.target.closest('.csh'); if (h) { const k = h.parentNode.dataset.sec; C.fold[k] = !C.fold[k]; cset(CK.fold, C.fold); paintList(); } };
  $('#cjump').oninput = paintList;
  $('#cjump').onkeydown = (e) => {
    if (e.key === 'Enter') { const r = $('#clist [data-ch]'), mk = $('#clist .cmk'); if (r) { e.preventDefault(); chatOpen(r.dataset.ch, chatPush()); } else if (mk) { e.preventDefault(); makeOpen(mk.dataset.make); } }
    else if (e.key === 'Escape') { $('#cjump').value = ''; paintList(); ta.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); $('#clist [data-ch]')?.focus(); }
  };
  $('#cadd').onclick = () => addOpen(C.ch);
  $('#copen').onclick = () => { const id = C.ch; if (id.startsWith('goal:')) { B.gq = goalOf(id)?.title || ''; $('#gq').value = B.gq; setView('goals'); } else if (id === 'lead') setView('lead'); else if (S.sq[id.slice(3)]) setView('one', id.slice(3)); };
  v.querySelector('.cvback').onclick = chatBack;
  $('#csearch').onclick = () => { const on = !v.classList.contains('searching'); v.classList.toggle('searching', on); $('#csearch').setAttribute('aria-expanded', String(on)); if (on) $('#cjump').focus(); else { $('#cjump').value = ''; $('#cjump').blur(); paintList(); } };
  phoneWire(v, st);
  for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) st.addEventListener(e, () => { C.land = null; }, { passive: true }); // the reader moved: stop landing
  st.onscroll = () => { C.stuck = atBottom(st); if (C.stuck) { C.fresh = 0; $('#cnew').hidden = true; } newWatch(st); };
  st.onclick = (e) => {
    if (C.ch === 'browse') return browseClick(e);
    const hb = e.target.closest('.chov [data-h]'); if (hb) return barDo(hb);
    const wh = e.target.closest('[data-who]'); if (wh) return detShow({ kind: 'profile', who: { kind: wh.dataset.wk, id: wh.dataset.who } });
    const f = e.target.closest('.cmore'); if (f) { const box = f.nextElementSibling, open = box.hidden; box.hidden = !open; f.parentNode.classList.toggle('open', open); f.textContent = open ? (f.parentNode.dataset.t ? f.parentNode.dataset.t : 'Hide status lines') : f.parentNode.dataset.t || `Show ${box.children.length} status lines`; return; }
    const go = e.target.closest('[data-goch]'); if (go) return chatOpen(go.dataset.goch);
    if (e.target.closest('[data-unlock]')) return unlockThread();
    const r = e.target.closest('.cretry'); if (r) { const p = csends.of(C.ch).find((x) => x.pid === r.dataset.p); if (p) csends.go(p); }
  };
  $('#cjoin button').onclick = joinCh;
  $('#cscrim').onclick = detClose;
  const det = $('#cdet');
  det.onclick = (e) => {
    if (e.target.closest('.cdx')) return detClose();
    const a = e.target.closest('[data-d]'); if (a) { const id = a.dataset.id, k = a.dataset.d; detClose(); return k === 'board' ? openTaskNote(id) : k === 'dm' ? chatOpen(`dm:${id}`) : setView('one', id); }
    const wh = e.target.closest('[data-who]'); if (wh) detShow({ kind: 'profile', who: { kind: S.sq[wh.dataset.who] ? 'squiggle' : wh.dataset.wk || 'human', id: wh.dataset.who } });
  };
  det.oninput = (e) => { if (e.target.id === 'cdta' && C.det) { (C.detDraft ||= {})[C.det.ts] = e.target.value; e.target.style.height = 'auto'; e.target.style.height = Math.min(140, e.target.scrollHeight) + 'px'; } };
  det.onsubmit = (e) => { e.preventDefault(); detSend(); };
  det.onkeydown = (e) => { if (e.target.id === 'cdta' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); detSend(); } };
  $('#cnew').onclick = () => { st.scrollTo({ top: st.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); C.fresh = 0; $('#cnew').hidden = true; };
  C.size = growTa(ta); wireAttach($('#ccomp'), ta, v.querySelector('.cmain')); wireMic(v.querySelector('#ccomp .mic'), ta, () => { C.size(); saveDraft(); });
  ta.oninput = () => { C.size(); saveDraft(); };
  ta.onkeydown = (e) => {
    if (MN.ta === ta && MN.el?.classList.contains('on')) return; // the @ list takes Enter, Tab and arrows
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send0(); }
    else if (e.key === 'Escape') { if (!$('#cask').hidden) hideAsk(); else if (!detClose()) { ta.blur(); escRead(); } } // Esc leaves the box, as it leaves the 1:1, and marks the channel read
  };
  $('#ccomp').onsubmit = (e) => { e.preventDefault(); send0(); ta.focus(); };
}
// Discuss from a review item while Chat is open (room.js discuss): the text waits in that squiggle's DM; an unsent draft wins.
window.chatDiscuss = (id, text) => {
  chatOpen(`dm:${id}`); const ta = $('#cta');
  if (text && !ta.value.trim()) { ta.value = text; C.size(); saveDraft(); }
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
};
// ⌘K in Chat focuses Jump to (the room's own jump elsewhere).
window.addEventListener('keydown', (e) => {
  if (B.view !== 'chat' || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
  e.preventDefault(); e.stopImmediatePropagation(); $('#chatView').classList.remove('open'); $('#cjump').focus(); $('#cjump').select();
}, true);
// Esc closes Detail from anywhere in Chat, unless a menu, picker or dialog has it first (they stop it).
// With Detail shut, Esc marks the open channel read (spec section 5).
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || B.view !== 'chat' || document.querySelector('dialog[open], #rxpick, #cmenu')) return;
  if (['cta', 'cjump'].includes(e.target.id) || e.defaultPrevented) return; // the composer's and Jump to's own Esc (ta.onkeydown, jump.onkeydown)
  e.preventDefault(); if (!detOpen() || !detClose()) escRead();
});
// ⌥↑/⌥↓ previous or next channel in the sidebar; with ⇧, previous or next unread (spec section 5).
window.addEventListener('keydown', (e) => {
  if (B.view !== 'chat' || !e.altKey || e.metaKey || e.ctrlKey || !['ArrowUp', 'ArrowDown'].includes(e.key) || document.querySelector('dialog[open], #rxpick, #cmenu')) return;
  const rows = [...document.querySelectorAll('#clist .crow')].filter((b) => b.classList.contains('on') || !e.shiftKey || b.classList.contains('unread'));
  const i = rows.findIndex((b) => b.dataset.ch === C.ch), next = rows[e.key === 'ArrowDown' ? i + 1 : i < 0 ? rows.length - 1 : i - 1];
  e.preventDefault(); e.stopImmediatePropagation();
  if (next && next.dataset.ch !== C.ch) chatOpen(next.dataset.ch); else if (e.shiftKey) toast(`No unread ${e.key === 'ArrowDown' ? 'below' : 'above'}.`);
}, true);
document.addEventListener('visibilitychange', () => { if (readOpen()) paintList(); });
// Task ids in Chat open their card in Detail instead of the board's popover (polish bar 13). board.js asks first.
window.chatTask = (a) => { if (B.view !== 'chat' || !a.closest('#chatView')) return false; detShow({ kind: 'task', id: a.dataset.tid }); return true; };
// Live: a line in any history may belong to the open channel; status changes repaint the sidebar.
window.onChatEv = (id, ev) => {
  if (B.view !== 'chat' || !C.ch) return;
  if (['user', 'say', 'end'].includes(ev.k)) { streamSoon(); listSoon(); } // other channels refresh when opened; their counts now
  if (ev.k === 'end' || ev.k === 'status' || ev.k === 'state') { listSoon(); paintHead(); }
  if (agentOf(C.ch) !== id) return;
  // The 1:1's activity line (room.js setAct): what the squiggle is doing right now, cleared when it stops.
  if (ev.k === 'tool') $('#cact').textContent = `${S.sq[id].name} is ${ACT[ev.kind](ev)}…`;
  else if (ev.k === 'state' && ev.status !== 'working') $('#cact').textContent = '';
};
// Waiting bar and activity line for a squiggle's channel, the same as its 1:1.
function paintChatLive() {
  const bar = $('#cwait'), act = $('#cact'); if (!bar || typeof waitBarHtml !== 'function') return; // review.js loads later; its first paintApprovals repaints this
  const sid = agentOf(C.ch), html = sid ? waitBarHtml(sid) : '';
  bar.hidden = !html; setWaitBar(bar, html);
  if (!sid) act.textContent = ''; else if (act.dataset.ch !== sid) act.textContent = document.querySelector(`#cw-${CSS.escape(sid)} .act`)?.textContent || '';
  act.dataset.ch = sid || '';
}
window.paintChatLive = paintChatLive;
// The 1:1's reaction row (room.js paintRx) under each reactable line; rxUpdate calls chatRx when one changes.
function paintChatRx(el) { const sid = agentOf(C.ch); if (sid) for (const d of el.querySelectorAll('.cb[data-ts]')) paintRx(d, sid); }
window.chatRx = (chat, ts) => { if (B.view !== 'chat' || agentOf(C.ch) !== chat) return; const d = $(`#cstream .cb[data-ts="${+ts}"]`); if (d) paintRx(d, chat); };
// chatlists: someone posted in a channel people made or a DM between two people, which no squiggle's history tells the page.
const ownLog = (id) => /^ch:/.test(id || '') || (/^dm:/.test(id || '') && !S.sq[id.slice(3)]);
window.onChatBoard = (ev) => { if (B.view === 'chat') { listSoon(); if (ev?.k === 'chatlists' && ownLog(C.ch)) streamSoon(); linkTasks($('#cstream')); if (C.det?.kind === 'task') detPaint(); } };
