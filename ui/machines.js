// Settings > Sharing > Machines. CLI: machines, machine code|join|cancel|remove|leave.
const MACH = { d: null, panel: '', code: '', exp: '', err: '', busy: false, confirm: '', paste: '', timer: 0 };
const machTime = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
async function loadMachines() {
  const d = await fetch('/api/machines').then((r) => r.json()).catch(() => null); if (!d || d.error) return;
  if (MACH.panel === 'code' && !d.pending) MACH.panel = '';
  MACH.d = d; clearTimeout(MACH.timer);
  if (d.pending) MACH.timer = setTimeout(loadMachines, Math.max(1000, new Date(d.pending.expires) - Date.now() + 500));
  paintMachines();
}
function machRow(m) {
  if (MACH.confirm === m.name) return `<tr><td colspan="3"><span class="prm">Remove ${esc(m.name)}? Its key stops working at once.</span> <button class="chip" data-m="remove" data-n="${esc(m.name)}">Remove</button> <button class="chip" data-m="noremove">Cancel</button></td></tr>`;
  return `<tr><td>${esc(m.name)}</td><td>${m.lastSeen ? `Seen ${esc(machTime(m.lastSeen))}` : `Joined ${esc(machTime(m.joined))}`}</td><td><button class="chip" data-m="confirm" data-n="${esc(m.name)}">Remove</button></td></tr>`;
}
function paintMachines() {
  const d = MACH.d, el = $('#machBody'); if (!d || !el) return;
  if (el.contains(document.activeElement) && document.activeElement.matches('textarea:not([readonly])')) return; // don't wipe a paste in progress
  const rows = d.machines.map(machRow);
  if (d.pending) rows.push(`<tr><td>Code<span class="psub">expires ${esc(machTime(d.pending.expires))}</span></td><td class="st-wait">Waiting for the other Mac</td><td><button class="chip" data-m="cancel">Cancel</button></td></tr>`);
  const table = rows.length ? `<table class="ptable"><thead><tr><th>Machine</th><th>Status</th><th aria-label="Actions"></th></tr></thead><tbody>${rows.join('')}</tbody></table>` : '<p class="sethint">No machines yet.</p>';
  const hub = d.hub ? `<p class="sethint">This Mac answers to ${esc(d.hub.name)}. <button class="chip" data-m="leave">Leave</button></p>` : '';
  const err = MACH.err ? `<span class="err" role="alert">${esc(MACH.err)}</span>` : '';
  let panel = '';
  if (MACH.panel === 'code') panel = `<div class="ppanel"><label for="machCodeOut">On the other Mac, paste this in Settings, Machines, Join a hub. Works once. Expires at ${esc(machTime(MACH.exp))}.</label><textarea id="machCodeOut" class="code" rows="4" readonly>${esc(MACH.code)}</textarea><div class="row"><button class="chip primary" data-m="copy">Copy code</button><button class="chip" data-m="cancel">Cancel code</button></div></div>`;
  if (MACH.panel === 'join') panel = `<div class="ppanel"><label for="machPaste">Paste the hub's machine code</label><textarea id="machPaste" class="code" rows="4" spellcheck="false">${esc(MACH.paste)}</textarea>${err}<div class="row"><button class="chip primary" data-m="join" ${MACH.busy ? 'disabled' : ''}>${MACH.busy ? 'Joining…' : 'Join'}</button><button class="chip" data-m="close">Cancel</button></div></div>`;
  const share = !!d.self?.url;
  const acts = MACH.panel ? '' : `<div class="pact"><button class="chip primary" data-m="make" ${share ? '' : 'disabled'}>Add a machine</button>${d.hub ? '' : '<button class="chip" data-m="paste">Join a hub</button>'}</div>${share ? '' : '<p class="sethint">Turn on Share the room first: the other Mac needs to reach this one.</p>'}`;
  el.innerHTML = hub + table + panel + acts + (MACH.panel !== 'join' && err ? err : '');
  for (const t of el.querySelectorAll('textarea.code')) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; }
}
const machPost = (b) => unlocked(() => fetch('/api/machines', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()).catch((e) => ({ error: e.message })), 'Unlock this browser').then((r) => r || { error: 'Cancelled' });
$('#machBody').oninput = (e) => { if (e.target.id === 'machPaste') MACH.paste = e.target.value; };
$('#machBody').onclick = async (e) => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  const a = b.dataset.m; MACH.err = '';
  if (a === 'paste') { MACH.panel = 'join'; MACH.paste = ''; paintMachines(); setTimeout(() => $('#machPaste')?.focus(), 0); return; }
  if (a === 'close') { MACH.panel = ''; document.activeElement?.blur(); paintMachines(); return; }
  if (a === 'confirm') { MACH.confirm = b.dataset.n; paintMachines(); return; }
  if (a === 'noremove') { MACH.confirm = ''; paintMachines(); return; }
  if (a === 'copy') { try { await navigator.clipboard.writeText(MACH.code); } catch { $('#machCodeOut').select(); document.execCommand('copy'); } b.textContent = 'Copied'; return; }
  const r = a === 'make' ? await machPost({ op: 'code' }) : a === 'join' ? await machPost({ op: 'join', code: MACH.paste }) : await machPost({ op: a, name: b.dataset.n });
  MACH.confirm = '';
  if (r.error) { MACH.err = r.error; paintMachines(); return; }
  if (a === 'make') { MACH.panel = 'code'; MACH.code = r.code; MACH.exp = r.expires; }
  if (a === 'cancel' || a === 'join') { MACH.panel = ''; MACH.code = ''; MACH.paste = ''; }
  return loadMachines();
};
GATE.then(loadMachines);
