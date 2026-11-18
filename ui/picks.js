// Picks: every question waiting on the owner's choice, in one card at the top of the Review tab. Options are buttons, with the image when it's one of ours (fileUrl). One click on Later sets one aside for 3 hours; it waits under "Set for later" and comes back on its own. CLI: picks, pick ask|drop|later, pick <id> <option>.
const PICK = { list: [], later: [] };
const pickBack = (ms) => new Date(ms).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const pickWho = (id) => S.sq[id]?.name || id;
function pickCard(list) {
  return `<div class="pickh">${list.length === 1 ? 'A pick waits on you' : `${list.length} picks wait on you`}</div>${list.map((p) => `
    <div class="pick" data-id="${esc(p.id)}"><p class="pickq"><button class="rvwho" type="button" data-one="${esc(p.by)}" title="Open ${esc(pickWho(p.by))}'s 1:1">${esc(pickWho(p.by))}</button>: ${esc(p.question)}${p.task ? ` <small>${esc(p.task)}</small>` : ''}</p>${p.why ? `<p class="pickwhy">${esc(p.why)}</p>` : ''}
      <div class="picko${p.options.some((o) => o.image && fileUrl(o.image)) ? ' img' : ''}">${p.options.map((o, i) => {
        const u = o.image && fileUrl(o.image);
        return `<button class="chip" data-n="${i + 1}" title="${esc(o.label)}">${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : ''}<span>${esc(o.label)}</span></button>`;
      }).join('')}</div>
      <div class="pickfoot"><button class="picklater" type="button" data-later="" title="Hide it; it comes back in 3 hours">Later</button>${askOwner(p.by, 'pick', p.id, p.question)}</div></div>`).join('')}`;
}
// Set-aside picks: one line each with when it comes back, and Back now.
const pickLaterList = (list) => list.map((p) => `<div class="pickaway" data-id="${esc(p.id)}"><p><button class="rvwho" type="button" data-one="${esc(p.by)}" title="Open ${esc(pickWho(p.by))}'s 1:1">${esc(pickWho(p.by))}</button>: ${esc(p.question.split('\n')[0])} <small>back ${esc(pickBack(p.later))}</small></p><button class="chip" type="button" data-later="now">Back now</button></div>`).join('');
// Picks live in the Review tab; a chat only shows the waiting line.
function paintPicks(cw) { cw.querySelector(':scope > .picks')?.remove(); window.paintWaitBar?.(cw); }
async function loadPicks() {
  const [list, later] = await Promise.all([api('/picks').catch(() => null), api('/picks?later=1').catch(() => [])]); if (!Array.isArray(list)) return;
  PICK.list = list; PICK.later = Array.isArray(later) ? later : []; document.querySelectorAll('.cw').forEach(paintPicks); window.paintReview?.();
}
const pickPost = (b) => fetch('/api/picks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()).catch(() => ({ error: 'Request failed' }));
// One click handler: an option answers, Later or Back now sets aside or brings back.
async function pickLater(btn) {
  const id = btn.closest('.pick, .pickaway')?.dataset.id; if (!id) return;
  btn.disabled = true;
  const r = await unlocked(() => pickPost({ op: 'later', id, when: btn.dataset.later }), 'Unlock to set it aside');
  if (r?.error) toast(r.error); else if (r) toast(r.later ? `${id} back ${pickBack(r.later)}` : `${id} is back`);
  btn.disabled = false; loadPicks();
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.picks .picko button');
  if (!btn) { const l = e.target.closest('#rv [data-later]'); if (l) pickLater(l); return; }
  const id = btn.closest('.pick').dataset.id, p = PICK.list.find((x) => x.id === id); if (!p) return;
  btn.closest('.picko').querySelectorAll('button').forEach((b) => (b.disabled = true));
  const r = await unlocked(() => pickPost({ op: 'pick', id, option: btn.dataset.n }), 'Unlock to answer');
  if (r?.error) toast(r.error); else if (r) toast(`${pickWho(p.by)} hears: ${r.answer}`);
  loadPicks();
});
loadPicks();
