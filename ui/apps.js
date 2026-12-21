// App menu: one 9-square button replaces the tab row.
// Desktop: a popover under the button. Phone (760px or less): a bottom sheet. Same tiles, same keys.
// Lead, Team and Files also sit on one line under the grid; Lead is Chat's top DM too.
// "N to review" after the app name opens Review; it only ever means the user has something to decide.
const APPS = [
  ['chat', 'Chat', '<path d="M4 5.5h16v10H9l-5 4v-14z"/>'],
  ['room', 'Room', '<path d="M4 11l8-6.5 8 6.5"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>'],
  ['calendar', 'Calendar', '<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'],
  ['goals', 'Goals', '<path d="M6 21V4"/><path d="M6 4.5h11l-2.5 4 2.5 4H6"/>'],
  ['tasks', 'Tasks', '<rect x="4" y="5" width="4" height="4" rx="1"/><rect x="4" y="13" width="4" height="4" rx="1"/><path d="M11 7h9M11 15h9"/>'],
  ['merge', 'Review', '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/>'],
  ['settings', 'Settings', '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M6 18l1.6-1.6M16.4 7.6L18 6"/>'],
];
const ALSO = [['lead', 'Lead'], ['team', 'Team'], ['files', 'Files']];
const APP_NAMES = Object.fromEntries([...APPS, ...ALSO, ['meeting', 'Meeting']]);
// The old tab order's number keys, kept as aliases.
const OLD_KEYS = ['chat', 'room', 'lead', 'team', 'calendar', 'goals', 'tasks', 'merge'];
const appsPhone = matchMedia('(max-width: 760px)');
const appsPop = () => document.getElementById('appsPop');
const appsBtn = () => document.getElementById('appsBtn');
const appCounts = { chat: 0, merge: 0, lead: 0 };

function appName(v = B.view, who = B.who) { return SEC_OF[v] ? 'Settings' : v === 'one' ? S.sq?.[who]?.name || 'Room' : APP_NAMES[v] || 'Room'; }
function appsPaintName() {
  const el = document.getElementById('appName'); if (!el) return;
  const n = appName(); if (el.textContent !== n) el.textContent = n;
  document.title = n === 'Chat' ? 'Squiggles' : `${n} · Squiggles`;
  const r = document.getElementById('appReview'), m = appCounts.merge;
  if (r) { const t = m ? `${m >= 50 ? '50+' : m} to review` : ''; if (r.textContent !== t) r.textContent = t; r.hidden = !m || B.view === 'merge'; }
}
function appsPaint() {
  appsPaintName();
  const pop = appsPop(); if (!pop?.classList.contains('on')) return;
  pop.querySelectorAll('[data-app]').forEach((b) => {
    const on = b.dataset.app === B.view || (b.dataset.app === 'settings' && !!SEC_OF[B.view]);
    b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    const c = b.querySelector('.acount'), n = appCounts[b.dataset.app] || 0;
    if (c) { c.textContent = n ? (n >= 50 ? '50+' : String(n)) : ''; c.hidden = !n; }
    b.setAttribute('aria-label', APP_NAMES[b.dataset.app] + (n ? `, ${n} ${b.dataset.app === 'chat' ? 'unread' : b.dataset.app === 'merge' ? 'waiting' : 'new'}` : ''));
  });
}
// Counts come from their owners: review.js (items waiting), room.js (new from the lead), chat.js (unread).
window.appCount = (app, n) => { if (appCounts[app] === n) return; appCounts[app] = n; appsPaint(); };

function appsBuild() {
  const tile = ([k, label, icon]) => `<button type="button" role="menuitem" class="atile" data-app="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${label}</span><b class="acount" hidden></b></button>`;
  const pop = document.createElement('div');
  pop.id = 'appsPop'; pop.setAttribute('role', 'menu'); pop.setAttribute('aria-label', 'Apps');
  pop.innerHTML = '<div class="agrab" aria-hidden="true"></div>'
    + `<div class="agrid">${APPS.map(tile).join('')}</div>`
    + `<div class="aalso">${ALSO.map(([k, l]) => `<button type="button" role="menuitem" data-app="${k}">${l}<b class="acount" hidden></b></button>`).join('')}</div>`
    + `<p class="akeys">${((m) => `<span class="aall">${m}1 to ${m}7</span><span class="ashut">${m}1 to ${m}5, ${m}7</span>`)(navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl ')} to switch apps.</p>`; // invited people have no Review (room.css)
  const scrim = document.createElement('div'); scrim.id = 'appsScrim';
  document.body.append(scrim, pop);
  scrim.onclick = () => appsClose(true);
  pop.onclick = (e) => { const b = e.target.closest('[data-app]'); if (b) appsGo(b.dataset.app); };
  pop.onkeydown = appsKeys;
  // Drag the sheet down to close it (phone).
  let y0 = null;
  pop.addEventListener('pointerdown', (e) => { if (appsPhone.matches && !e.target.closest('[data-app]')) { y0 = e.clientY; pop.setPointerCapture(e.pointerId); } });
  pop.addEventListener('pointermove', (e) => { if (y0 != null) pop.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; });
  const drop = (e) => { if (y0 == null) return; const dy = e.clientY - y0; y0 = null; pop.style.transform = ''; if (dy > 60) appsClose(true); };
  pop.addEventListener('pointerup', drop); pop.addEventListener('pointercancel', drop);
  return pop;
}
function appsOpen() {
  const pop = appsPop() || appsBuild();
  pop.classList.toggle('sheet', appsPhone.matches); document.getElementById('appsScrim').classList.toggle('on', appsPhone.matches);
  if (!appsPhone.matches) { const r = appsBtn().getBoundingClientRect(); pop.style.left = `${r.left}px`; pop.style.top = `${r.bottom + 8}px`; } else { pop.style.left = ''; pop.style.top = ''; }
  pop.classList.add('on'); appsBtn().setAttribute('aria-expanded', 'true'); appsPaint();
  window.chatUnreadPeek?.(); // the Chat tile's count, also before Chat has been opened
  (pop.querySelector('.atile.on') || pop.querySelector('.atile')).focus({ preventScroll: true });
  document.addEventListener('pointerdown', appsOut, true);
}
function appsClose(back) {
  const pop = appsPop(); if (!pop?.classList.contains('on')) return;
  pop.classList.remove('on'); document.getElementById('appsScrim').classList.remove('on'); appsBtn().setAttribute('aria-expanded', 'false');
  document.removeEventListener('pointerdown', appsOut, true);
  if (back) appsBtn().focus({ preventScroll: true });
}
function appsOut(e) { if (!e.target.closest('#appsPop, #appsBtn, #appsScrim')) appsClose(false); }
function appsGo(v) {
  appsClose(true);
  if (appShut(v)) return;
  if (v === 'settings') { if (!SEC_OF[B.view] || SET_PHONE.matches) openSettingsApp(); return; } // the list on phone, the last section on desktop
  if (v !== B.view) setView(v);
}
// Arrows move through the grid (4 across), then the line under it; Enter opens; a letter jumps, again for the next one (C, C: Chat, Calendar).
function appsKeys(e) {
  const items = [...appsPop().querySelectorAll('[data-app]')].filter((b) => b.checkVisibility()), i = items.indexOf(document.activeElement), k = e.key;
  const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[k];
  let to = -1;
  if (k === 'Escape' || (k === 'Tab' && !e.shiftKey && i === items.length - 1) || (k === 'Tab' && e.shiftKey && i === 0)) { e.preventDefault(); e.stopPropagation(); return appsClose(true); }
  if (move) { const g = APPS.length; to = i < 0 ? 0 : i >= g ? (move === -4 ? g - 4 : i + Math.sign(move)) : i + move; if (i < g && to >= g) to = g; to = Math.max(0, Math.min(items.length - 1, to)); }
  else if (k === 'Home') to = 0; else if (k === 'End') to = items.length - 1;
  else if (/^[a-z]$/i.test(k) && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const l = k.toLowerCase(), hits = items.map((b, j) => [b, j]).filter(([b]) => b.textContent.trim().toLowerCase().startsWith(l)).map(([, j]) => j);
    if (hits.length) to = hits.find((j) => j > i) ?? hits[0];
  }
  if (to < 0) return;
  e.preventDefault(); e.stopPropagation(); items[to].focus({ preventScroll: true });
}
function appsToggle() { appsPop()?.classList.contains('on') ? appsClose(true) : appsOpen(); }
appsBtn().onclick = appsToggle;
document.getElementById('appName').onclick = appsToggle;
document.getElementById('appReview').onclick = () => appsGo('merge');
appsPhone.addEventListener('change', () => appsClose(false));
window.addEventListener('resize', () => { if (!appsPhone.matches) appsClose(false); });
// ⌘1 to ⌘7 (app order) and ⌘/ to open, wherever focus is. Browsers keep ⌘1 to ⌘8 for their own tabs in a normal window;
// they reach the page in an installed app window.
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.isComposing || !S.joined || document.body.classList.contains('locked')) return;
  if (/^[1-7]$/.test(e.key)) { e.preventDefault(); appsGo(APPS[e.key - 1][0]); }
  else if (e.key === '/') { e.preventDefault(); appsToggle(); }
});
window.APPS = APPS; window.OLD_KEYS = OLD_KEYS; window.appsPaint = appsPaint; window.appsOpen = appsOpen; window.appsClose = appsClose; // room view apps
appsPaintName();
