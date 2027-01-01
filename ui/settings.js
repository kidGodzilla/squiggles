// Settings view. CLI: room view settings. Characters: try a pack on everyone at tile and mini size, then use it for the room or one squiggle.
const SET = { gen: '', talk: 0 };
// Settings tabs: one card group per tab; ?view=settings&tab=<x>, CLI room view settings <tab>.
function paintSetTab() {
  if (!SET_TABS.includes(B.stab)) B.stab = 'room';
  document.querySelectorAll('.settabs [data-stab]').forEach((b) => { const on = b.dataset.stab === B.stab; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  document.querySelectorAll('.setcard[data-stab]').forEach((c) => { c.hidden = c.dataset.stab !== B.stab; });
  $(`.settabs [data-stab="${B.stab}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
$('.settabs').onclick = (e) => { const t = e.target.closest('[data-stab]'); if (!t || t.dataset.stab === B.stab) return; B.stab = t.dataset.stab; paintSetTab(); syncUrl(); };
$('.settabs').onkeydown = (e) => {
  const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
  B.stab = SET_TABS[(SET_TABS.indexOf(B.stab) + d + SET_TABS.length) % SET_TABS.length]; paintSetTab(); syncUrl(); $(`.settabs [data-stab="${B.stab}"]`).focus();
};
function renderSettings() {
  paintSetTab();
  if (!SET.all) { SET.all = true; allGens().then((ok) => { SET.all = ok.every(Boolean); if (!SET.all) return toast('Some avatar packs didn’t load. Open Settings again to retry.'); roomGen(S.gen); S.order.forEach(reskin); if (B.view === 'settings') renderSettings(); }); } // their art loads on the first visit
  const room = roomGen(), sel = $('#setGen');
  if (!hasGen(SET.gen)) SET.gen = room;
  sel.innerHTML = Object.values(GENS).map((g) => `<option value="${esc(g.id)}"${g.id === SET.gen ? ' selected' : ''}>${esc(g.name)}</option>`).join('');
  $('#setNow').textContent = `The room uses ${GENS[room].name}.`;
  $('#setRoom').disabled = SET.gen === room; $('#setRoom').textContent = SET.gen === room ? `${GENS[room].name} is the room's pack` : `Use ${GENS[SET.gen].name} for the room`;
  // A squiggle keeps its own options when it already uses this pack; otherwise it gets the pack's seeded look.
  $('#setGrid').innerHTML = S.order.map((id) => {
    const s = S.sq[id], own = s.look && parseLook(s.look).gen === SET.gen, p = persona({ ...s, look: own ? s.look : SET.gen }), mine = P(id).gen === SET.gen;
    return `<div class="setsq"><div class="tile">${avatarSVG(p, undefined, 'st' + p.gid + '_')}</div>
      <div class="who"><div class="tile mini">${avatarSVG(p, undefined, 'sm' + p.gid + '_')}</div><div><b>${esc(s.name)}</b><small>${mine ? `Uses ${esc(GENS[SET.gen].name)}` : `Uses ${esc(GENS[P(id).gen].name)}`}</small></div></div>
      <button class="chip" data-use="${id}"${mine && own ? ' disabled' : ''}>Use for ${esc(s.name)}</button></div>`;
  }).join('');
  setTalk(); renderSetSqs(); renderDefaults(); renderClis(); renderSlots(); renderPass();
}
// Squiggles card: model, effort, cadence, paused and pack per squiggle; each change posts to /update, like the CLI's set and look.
// Option lists shared by the Squiggles and Team defaults cards. A value outside the list (set from the CLI) is kept and shown.
const withCur = (l, cur) => (cur != null && cur !== '' && !l.includes(cur) ? [...l, cur] : l), opt = (v, cur, label) => `<option value="${esc(v)}"${String(cur ?? '') === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
const cap = (m) => ({ xhigh: 'Extra high' })[m] || m[0].toUpperCase() + m.slice(1);
const every = (m) => (!m ? 'Only when asked' : m % 1440 === 0 ? (m === 1440 ? 'Daily' : `Every ${m / 1440} days`) : m % 60 === 0 ? (m === 60 ? 'Hourly' : `Every ${m / 60} hours`) : `Every ${m} min`);
const modelOpts = (cur) => modelOptions(cur); // room.js: grouped by CLI
const effortOpts = (cur, lead) => withCur(['', 'low', 'medium', 'high', 'xhigh', 'max'], cur).map((m) => opt(m, cur, m ? cap(m) : lead ? 'Default' : 'Medium (default)')).join('');
const everyOpts = (cur) => withCur([0, 15, 30, 60, 180, 360, 720, 1440], cur || 0).sort((x, y) => x - y).map((m) => opt(m, cur || 0, every(m))).join('');
// Passcode card. CLI: room passcode.
async function renderPass() {
  const r = await api('/passcode'); if (!r || r.error) return;
  delete PASS.codes; Object.assign(PASS, r);
  $('#passNow').textContent = r.set ? `On.${r.localSkips ? " This Mac's browser skips it." : ''}` : 'Off. Only this computer can open the room.';
  $('#passSet').textContent = r.set ? 'Change' : 'Set'; $('#passClear').hidden = !r.set;
  $('#passLocal').checked = !!r.localSkips; $('#passLocal').disabled = !r.set;
  paintCodes();
}
// Each person's own passcode. Set here only: the CLI would leave it in a transcript.
function paintCodes() {
  const box = $('#passPeople'), list = $('#passPeople .setform'), has = PASS.codes || [];
  const others = PASS.person && PASS.person !== 'owner' ? [] : B.humans.filter((h) => h.id !== 'owner');
  box.hidden = !PASS.set || !others.length;
  const html = others.map((h) => {
    const id = esc(h.id), name = esc(h.name), on = has.includes(h.id), verb = on ? 'Change' : 'Set';
    return `<label for="code-${id}">${name}</label><span><input type="password" id="code-${id}" data-code="${id}" autocomplete="new-password" placeholder="${on ? 'Has a passcode' : '8 or more characters'}"> <button class="chip" data-codeset="${id}" aria-label="${verb} ${name}'s passcode">${verb}</button>${on ? ` <button class="chip" data-codeoff="${id}" aria-label="Remove ${name}'s passcode">Remove</button>` : ''}</span>`;
  }).join('');
  if (list.dataset.was !== html) { list.innerHTML = html; list.dataset.was = html; } // a repaint keeps what's half typed
}
$('#passPeople').onclick = (e) => {
  const { codeset, codeoff } = e.target.dataset, human = codeset || codeoff; if (!human) return;
  const name = B.humans.find((h) => h.id === human)?.name || human;
  if (codeoff) return passOp({ op: 'person-remove', human }, `${name}'s passcode removed`, `Remove ${name}'s passcode`);
  const inp = $(`#code-${CSS.escape(human)}`), code = inp.value;
  if (code.length < 8) { toast('8 to 64 characters'); return inp.focus(); }
  inp.value = ''; passOp({ op: 'person-set', human, code }, `${name}'s passcode set`, `Set ${name}'s passcode`);
};
$('#passPeople').onkeydown = (e) => { if (e.key === 'Enter' && e.target.dataset.code) $(`[data-codeset="${CSS.escape(e.target.dataset.code)}"]`).click(); };
// Changing, clearing or loosening a set passcode asks for the current one.
const passOp = async (b, done, title) => {
  if (PASS.set) { b.old = await askCode(title, '', 'Save', b.human ? 'Room passcode' : 'Current passcode'); if (b.old == null) return renderPass(); }
  const r = await api('/passcode', b); if (!r || r.error) { toast(r?.error || 'Not saved'); return renderPass(); } toast(r.sharingOff ? `${done}. Sharing is off too.` : done); renderPass();
};
$('#passSet').onclick = () => { const code = $('#passNew').value; $('#passNew').value = ''; passOp({ op: 'set', code }, 'Passcode set', 'Change the passcode'); };
$('#passNew').onkeydown = (e) => { if (e.key === 'Enter') $('#passSet').click(); };
$('#passClear').onclick = () => passOp({ op: 'clear' }, 'Passcode off', 'Turn the passcode off');
$('#passLocal').onchange = (e) => passOp({ op: 'local', on: e.target.checked }, e.target.checked ? "This Mac's browser skips the passcode" : "This Mac's browser asks too", "This Mac's browser and the passcode");
// Team defaults card: what a new squiggle starts with. CLI: defaults.
async function renderDefaults() {
  const d = await api('/defaults'); if (!d || d.error) return;
  $('#defModel').innerHTML = modelOpts(d.model); $('#defEffort').innerHTML = effortOpts(d.effort); $('#defEvery').innerHTML = everyOpts(d.every);
}
$('#setDefaults').onchange = async (e) => {
  const f = e.target.dataset.f; if (!f) return;
  const r = await api('/defaults', { [f]: f === 'every' ? Number(e.target.value) : e.target.value });
  if (!r || r.error) { renderDefaults(); return toast(r?.error || 'Not saved'); } // put the select back
  toast('Saved team defaults');
};
// AI CLIs: what's installed, signed in and offered. CLI: providers [look].
function renderClis() {
  $('#setClis').innerHTML = (S.found?.list || []).filter((p) => p.installed).map((p) => `<p><b>${esc(p.label)}</b> ${esc(p.why ? p.why[0].toUpperCase() + p.why.slice(1) : p.runs ? 'Ready' : 'Installed. Squiggles can’t run on it yet')}${p.models.length && p.id !== 'claude' ? `, ${p.models.length} models${p.stale ? ' when last seen' : ''}` : ''}${p.why === 'signed out' ? `. Run <code>${esc(p.login)}</code>` : ''}${p.setup ? `. Once: <code>${esc(p.setup)}</code>` : ''}</p>`).join('') || '<p>None found yet.</p>';
}
$('#cliLook').onclick = async (e) => {
  e.target.disabled = true; const r = await api('/providers', {}).finally(() => { e.target.disabled = false; });
  if (!r || r.error) return toast(r?.error || 'Could not look');
  setModels(await api('/room')); renderSettings(); toast('Looked again');
};
// Turns at once: room.json slots per provider. CLI: slots.
const SLOT_NAMES = { claude: 'Claude', codex: 'Codex', pi: 'Pi', cursor: 'Cursor', muse: 'Muse' };
async function renderSlots() {
  const d = await api('/slots'); if (!d || d.error) return;
  $('#setSlots').innerHTML = d.keys.map((k) => { const n = esc(SLOT_NAMES[k] || k); const w = d.waiting.filter((x) => x.key === k).length;
    return `<label for="slot_${k}">${n}</label><span><input id="slot_${k}" data-f="${k}" type="number" min="0" step="1" placeholder="${d.defaults[k] ? `${d.defaults[k]} (default)` : 'No cap'}" value="${Object.hasOwn(d.limits, k) ? d.limits[k] : ''}"> ${d.busy[k] || 0} running${w ? `, ${w} waiting` : ''}</span>`; }).join('');
}
$('#setSlots').onchange = async (e) => {
  const f = e.target.dataset.f; if (!f) return;
  const r = await unlocked(() => api('/slots', { [f]: e.target.value === '' ? 'default' : e.target.value }), 'Unlock settings');
  if (r === null) return renderSlots();
  if (!r || r.error) { renderSlots(); return toast(r?.error || 'Not saved'); }
  renderSlots(); toast('Saved turns at once');
};
// Trust: how far a squiggle acts on its own ideas; rules in trust.mjs. CLI: set <id> trust <level>.
const TRUST_OPTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['veryhigh', 'Very high']];
const TRUST_HINT = 'Low: suggests only. Medium: files its own tasks, writes wait. High: also ships small tested fixes for the lead to merge after its guardian signs off. Very high: also merges and deploys in open goals without asking.';
const trustOpts = (v) => TRUST_OPTS.map(([k, n]) => `<option value="${k}"${(v || 'medium') === k ? ' selected' : ''}>${n}</option>`).join('');
function renderSetSqs() {
  const cell = (label, html) => `<td><label class="sqf"><span class="sqlab">${label}</span>${html}</label></td>`;
  $('#setSqs').innerHTML = `<table class="sqtable"><thead><tr><th scope="col">Squiggle</th><th scope="col">Model</th><th scope="col">Effort</th><th scope="col">Wakes</th><th scope="col">Trust</th><th scope="col">Pack</th><th scope="col">Paused</th><th scope="col" title="Closes this squiggle's transcript and journal to other squiggles. The lead and you still read them.">Private</th></tr></thead><tbody>` + S.order.map((id) => {
    const s = S.sq[id], own = s.look ? parseLook(s.look).gen : '';
    return `<tr data-sq="${id}"><th scope="row"><span class="sqname"><span class="tile mini">${avatarSVG(P(id), undefined, 'sq' + P(id).gid + '_')}</span><b>${esc(s.name)}</b></span></th>
      ${cell('Model', `<select data-f="model">${modelOpts(s.model)}</select>`)}
      ${cell('Effort', `<select data-f="effort">${effortOpts(s.effort, s.lead)}</select>`)}
      ${cell('Wakes', `<select data-f="every">${everyOpts(s.every)}</select>`)}
      ${s.lead ? '<td></td>' : cell('Trust', `<select data-f="trust" title="${esc(TRUST_HINT)}">${trustOpts(s.trust)}</select>`)}
      ${cell('Pack', `<select data-f="look">${opt('', own, 'Room pack')}${Object.values(GENS).map((g) => opt(g.id, own, g.name)).join('')}</select>`)}
      <td><label class="sqpause"><input data-f="paused" type="checkbox"${s.paused ? ' checked' : ''}><span class="sqlab">Paused</span></label></td>
      <td>${s.lead ? '' : `<label class="sqpause"><input data-f="private" type="checkbox"${s.private ? ' checked' : ''}><span class="sqlab">Private</span></label>`}</td></tr>`;
  }).join('') + '</tbody></table>';
}
$('#setSqs').onchange = async (e) => {
  const f = e.target.dataset.f, id = e.target.closest('[data-sq]')?.dataset.sq, s = S.sq[id]; if (!f || !s) return;
  const v = e.target.value, val = f === 'paused' || f === 'private' ? e.target.checked : f === 'every' ? Math.max(0, Number(v) || 0)
    : f === 'look' ? (!v ? '' : s.look && parseLook(s.look).gen === v ? s.look : v) : v || null;
  const r = await unlocked(() => api(`/squiggles/${id}/update`, { [f]: val }), 'Unlock settings');
  if (!r || r.error) return toast(r?.error || 'Not saved');
  Object.assign(s, r); if (f === 'look') reskin(id);
  renderSettings(); toast(`Saved ${s.name}`);
};
// Talking: every preview speaks with a moving mouth, as in the room.
function setTalk() {
  const on = $('#setTalk').checked && B.view === 'settings';
  document.querySelectorAll('#setGrid .tile').forEach((t) => t.classList.toggle('speaking', on));
  clearInterval(SET.talk); SET.talk = 0;
  if (on) SET.talk = setInterval(() => { if (B.view !== 'settings') return setTalk(); document.querySelectorAll('#setGrid .tile').forEach((t) => setMouth(t, (1 + Math.random() * 3.6).toFixed(1), (3.6 + Math.random()).toFixed(1))); }, 120);
}
$('#setGen').onchange = (e) => { SET.gen = e.target.value; renderSettings(); };
$('#setTalk').onchange = setTalk;
// Burn mode and Upload merges, room settings. CLI: burn on|off, uploads on|off.
const SWITCHES = [['burn', '#burnOn', 'Burn'], ['uploads', '#uploadsOn', 'Uploads'], ['autowake', '#autowakeOn', 'Automatic wakes']];
api('/room').then((r) => { for (const [k, box] of SWITCHES) $(box).checked = r?.[k] === 'on'; }).catch(() => {});
for (const [action, box, label] of SWITCHES) $(box).onchange = async (e) => {
  const r = await unlocked(() => api('/room', { action, value: e.target.checked ? 'on' : 'off' }), 'Unlock settings');
  if (r === null || r.error) { if (r) toast(r.error); e.target.checked = !e.target.checked; } else toast(`${label} ${e.target.checked ? 'on' : 'off'}`);
};
$('#reactOn').onchange = async (e) => { const r = await unlocked(() => api('/room', { action: 'reactions', value: e.target.checked ? 'on' : 'off' }), 'Unlock this browser'); if (r === null || r.error) { if (r) toast(r.error); e.target.checked = S.rxOn; } };
$('#setRoom').onclick = async () => { const r = await unlocked(() => api('/room', { action: 'characters', value: SET.gen }), 'Unlock this browser'); if (r === null) return; if (r && r.error) return toast(r.error); S.gen = SET.gen; roomGen(SET.gen); S.order.forEach(reskin); renderSettings(); };
$('#setGrid').onclick = async (e) => {
  const id = e.target.closest('[data-use]')?.dataset.use; if (!id) return;
  const s = S.sq[id], look = s.look && parseLook(s.look).gen === SET.gen ? s.look : SET.gen;
  await restyle(id, { look }); renderSettings(); toast(`${s.name} now uses ${GENS[SET.gen].name}`);
};
if (B.view === 'settings' && S.order.length) renderSettings(); // the squiggle list may load before this script
// Updates card: Squiggles version, and a read-only check against GitHub. CLI: upgrade check (same /api/update data).
fetch('/api/config').then((x) => x.json()).then((c) => { $('#updNow').textContent = `Squiggles ${c.version}.`; }).catch(() => {});
$('#updCheck').onclick = async () => {
  const b = $('#updCheck'), out = $('#updOut'); b.disabled = true; b.textContent = 'Checking…';
  const c = await api('/update').catch(() => null); b.disabled = false; b.textContent = 'Check again';
  const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (!c || c.error) { out.hidden = false; out.innerHTML = `<p>${esc(c?.error || 'The room did not answer.')}</p>`; return; }
  const mine = c.ahead ? `<p>Your copy has ${s(c.ahead, 'change')} GitHub doesn't: rebase them first, or the upgrade stops.</p>` : '';
  if (!c.behind) { out.hidden = false; out.innerHTML = `<p>Up to date.</p>${mine}`; return; }
  out.hidden = false;
  out.innerHTML = `<p><b>Update available</b>: ${s(c.behind, 'change')} behind${c.latest !== c.current ? `, newest ${esc(c.latest)}` : ''}.</p>
    ${c.changes ? `<details><summary>What changed</summary><div class="updlog">${esc(c.changes)}</div></details>` : ''}
    ${c.dirty.length ? `<p>The upgrade stops until these local edits move into seams (docs/upgrading.md): ${c.dirty.map((d) => `<code>${esc(d)}</code>`).join(', ')}</p>` : ''}${mine}
    <p>To update, paste this into Claude Code:</p><blockquote id="updPrompt">${esc(c.prompt)}</blockquote><p><button class="chip" id="updCopy">Copy</button></p>`;
  $('#updCopy').onclick = () => navigator.clipboard.writeText(c.prompt).then(() => toast('Copied'));
};
