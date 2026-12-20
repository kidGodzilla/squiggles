// What the user does themselves, as rows and modals.
// A step or an ask is one plain line with no command, link or value in it. The whole line opens a modal with the full
// content formatted, Copy on each command or value, and the buttons. Loads before board.js, asks.js and review.js.
// CLI: needs, asks, ask show <id>, tasks <id> print the same content.

// ---------- the plain line ----------
const CMD_WORD = '(?:sudo|curl|wget|git|npm|npx|node|dokku|ssh|scp|rsync|xcrun|brew|cd|cp|mv|rm|mkdir|export|bash|zsh|gh|docker|kubectl|psql|mongosh|redis-cli|python3?|pip3?|claude|codex|openssl|launchctl|tailscale|defaults|chmod|chown|sed|awk|grep|adb|yarn|pnpm|wrangler)';
// A command typed without backticks: a known word, then a flag, a path, a pipe or an app:setting, up to the end of the clause.
const BARE_CMD = new RegExp(`(^|[\\s:(])(?:[A-Z_]+=\\S+ )*${CMD_WORD} (?=[^\\n]*?(?:(?<!\\S)--?[a-zA-Z]|[~.]?/\\w|&&|\\||\\w+:\\w+|\\w=))[^\\n]*?(?=[.;,)]?\\s+(?:then|and then|and check|so that)\\b|[.;)]\\s|[.;)]?$)`, 'gm');
const HASHES = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b(?:[0-9A-Fa-f]{2}:){5,}[0-9A-Fa-f]{2}\b|(?<![\w/-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,128}(?![\w-])/g;
const TOKENS = /(?<![\w/+=.-])(?=[A-Za-z0-9+_=-]*\d)(?=[A-Za-z0-9+_=-]*[A-Za-z])[A-Za-z0-9+_=-]{24,}(?![\w/+=-]|\.\w)/g;
const PACKAGES = /(?<![\w./-])(?:com|io|org|net|app|dev)(?:\.[\w-]+){2,}\b(?!\/)/g;
const codeWord = (c) => /^https?:\/\//.test(c) ? 'the link' : /\s/.test(c.trim()) ? 'the command' : /^[~.]?\/|\.[a-z]{1,5}$/i.test(c) ? 'the file' : 'the value';
const PLAIN_WORDS = 15, PLAIN_CHARS = 120;
function plainLine(text, fallback = 'One step, details inside') {
  let s = String(text || '').replace(/[‪-‮⁦-⁩]/g, '').split('\n').map((l) => l.trim()).find((l) => l && !/^```/.test(l)) || '';
  s = s.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/`([^`]+)`/g, (_, c) => codeWord(c))
    .replace(BARE_CMD, '$1the command').replace(/https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]'"]/g, 'the link').replace(/(^|\s)~\/[\w./-]*\w\/?/g, '$1the folder').replace(HASHES, 'the code').replace(PACKAGES, 'the app').replace(TOKENS, 'the value')
    .replace(/[`*]|^#+\s+/g, '').replace(/\b(the|a|an|this|that|your|its) the (command|link|file|value|code|app|folder)\b/gi, '$1 $2').replace(/\s+/g, ' ').replace(/ (?=[.,;:)](?:\s|$))/g, '').trim();
  if (!s.includes('(')) s = s.replace(/\)/g, '');
  if (!s.replace(/\bthe (command|link|file|value|code|app|folder)\b/g, '').replace(/\b(run|open|in|on|and|then|to|with|from)\b/gi, '').replace(/\W/g, '')) return fallback;
  s = s[0].toUpperCase() + s.slice(1);
  let w = s.split(' ').slice(0, PLAIN_WORDS); while (w.length > 1 && w.join(' ').length > PLAIN_CHARS) w.pop();
  const cut = w.join(' ').slice(0, PLAIN_CHARS); if (cut === s) return s;
  const whole = /^(?:\S+ ){2,}\S*[^\s.][.!?](?= |$)/.exec(cut); // whole sentences that fit beat a cut one
  if (whole) return whole[0];
  const clause = /^(?:\S+ ){4,}\S+?(?=[;,:] )/.exec(cut); // then a whole clause
  return clause && !/\([^)]*$/.test(clause[0]) ? clause[0] : `${cut.replace(/[\s,.;:(]+$/, '')}…`;
}
// One row: who, the line, a chevron. Rows hold no other text, so nothing in them needs copying.
const plainRow = (who, line, attrs) => `<button class="pline" type="button" ${attrs} aria-haspopup="dialog"><span><b>${esc(who)}:</b> ${esc(line)}</span><i aria-hidden="true">›</i></button>`;

// ---------- the modal's body ----------
// md() reads a list only when every line of a paragraph is an item. Full steps mix an intro, "1)" or "1.", nested bullets
// and code blocks, so walk the lines and hand md() the plain chunks. Numbers stay as written.
const ITEM = /^(\s*)(?:(\d+)[.)]|[-*])\s+(.*)$/, FENCE = /^\s*```/;
function stepDoc(src) {
  const lines = String(src || '').replace(/\r/g, '').split('\n'), out = []; let buf = [], i = 0;
  const flush = () => { const t = buf.join('\n').trim(); if (t) out.push(md(t)); buf = []; };
  const fence = (to, cut = 0) => { do to.push(lines[i].slice(Math.min(cut, lines[i].search(/\S|$/)))); while (++i < lines.length && !FENCE.test(lines[i])); if (i < lines.length) to.push(lines[i++].trim()); };
  while (i < lines.length) {
    if (FENCE.test(lines[i])) { fence(buf, lines[i].search(/\S/)); continue; }
    const m = ITEM.exec(lines[i]); if (!m) { buf.push(lines[i++]); continue; }
    flush();
    const base = m[1].length, num = !!m[2], items = [];
    while (i < lines.length) {
      const l = lines[i], x = ITEM.exec(l), ind = l.search(/\S/);
      if (ind < 0) { // a blank line ends the list unless the next text belongs to it
        let j = i; while (j < lines.length && !lines[j].trim()) j++;
        const y = ITEM.exec(lines[j] || ''), k = (lines[j] || '').search(/\S/);
        if (j < lines.length && (k > base || (y && k === base && !!y[2] === num))) { items.at(-1).body.push(''); i = j; continue; }
        break;
      }
      if (x && x[1].length <= base && !!x[2] === num) { items.push({ n: Number(x[2]), body: [x[3]] }); i++; continue; }
      if (ind <= base && (/^\s*#/.test(l) || (x && !num))) break;
      const cut = Math.min(ind, base + 3);
      if (FENCE.test(l)) fence(items.at(-1).body, ind); else { items.at(-1).body.push(l.slice(cut)); i++; }
    }
    let next = items[0].n;
    const li = items.map((it, k) => {
      const v = num && k && it.n !== next && it.n !== 1 ? (next = it.n, ` value="${it.n}"`) : ''; next++;
      return `<li${v}>${stepDoc(it.body.join('\n')).replace(/^<p>([\s\S]*?)<\/p>/, '$1')}</li>`;
    }).join('');
    out.push(num ? `<ol${items[0].n === 1 ? '' : ` start="${items[0].n}"`}>${li}</ol>` : `<ul>${li}</ul>`);
  }
  flush();
  return out.join('');
}
// Copy beside every command or value. It copies the text as shown.
const COPY = '<button class="cpbtn" type="button" data-copy>Copy</button>';
const copyable = (html) => html.replace(/<pre>[\s\S]*?<\/pre>|(<code>[\s\S]*?<\/code>)([.,;:](?=\s|<|$))?/g, (m) => (m[1] === 'p' ? `<div class="cpb">${m}${COPY}</div>` : `<span class="cpi">${m}${COPY}</span>`));
// Commands, hashes, package names and tokens typed without backticks get a Copy button too.
// Copy must never hand over words that aren't the command, so a bare one running into prose is left alone.
const PROSE = /[(),]| (?:in|to|with|the|and|or|for|on|of|by|then|as|is|it|shows?|from|before|after|first|again|not|a)(?:\s|$)/;
const bare = (t, fn) => t.split(/(```[\s\S]*?```|`[^`\n]+`|\]\([^)]*\)|https?:\/\/\S+)/).map((p, i) => (i % 2 ? p : fn(p))).join('');
const markValues = (t) => bare(bare(t, (p) => p.replace(BARE_CMD, (m, pre) => (PROSE.test(m) ? m : `${pre}\`${m.slice(pre.length)}\``))), (p) => p.replace(new RegExp(`${HASHES.source}|${PACKAGES.source}|${TOKENS.source}`, 'g'), '`$&`'));
async function copyText(x) {
  try { await navigator.clipboard.writeText(x); } catch { const t = document.createElement('textarea'); t.value = x; document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
}
function copied(b, was = 'Copy') { b.textContent = 'Copied'; clearTimeout(b.t); b.t = setTimeout(() => (b.textContent = was), 1500); }
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-copy]'); if (!b) return;
  await copyText(b.previousElementSibling.textContent); copied(b);
});
// The shared modal with a title that wraps. act: { '<data-do>': (button) => … }.
function openDetail(el, title, html, act) {
  showPop(el, html, (pop) => {
    pop.classList.add('detail'); pop.tabIndex = -1; pop.focus({ preventScroll: true });
    pop.onclick = (e) => { const b = e.target.closest('[data-do]'); if (b) act[b.dataset.do]?.(b); };
  }, { title });
}

// ---------- steps ----------
// Each step says whose it is: a squiggle's waits on them, only the user's (and untagged) read as theirs.
const stepWho = (x) => x.who === 'owner' ? 'You' : x.who ? (S.sq?.[x.who]?.name || x.who) : 'Untagged';
const stepHis = (x) => !x.who || x.who === 'owner';
// A step of theirs whose line breaks the rule: its owner rewrites it first, so it shows no box and none of its text.
// Nor do they see one the lead hasn't passed yet.
const stepOpen = (x) => !x.done && !x.rewrite && x.lead !== 'pending';
// Every open step reaches its owner: a squiggle's step asks that squiggle, the user's asks the task's owner who filed it.
function stepTo(x, id) {
  const to = x.who && x.who !== 'owner' ? x.who : (B.tasks.find((t) => t.id === id) || B.merges.find((m) => m.id === id))?.owner;
  return S.sq?.[to] ? to : null;
}
// B.smore holds what each row opens: the step, its list ('need' or 'after'), number and what Done does.
const stepKey = (id, a, n) => `${id}:${a}:${n}`;
function openStep(el, k, got) {
  const s = B.smore.get(k); if (!s) return;
  if (!got && !s.ask && (B.tasks.find((t) => t.id === s.id) || { cut: true }).cut) return void noteOf(s.id).then(() => openStep(el, k, true)); // the ask is long text: fetched
  const { x, id, a, n } = s, line = plainLine(x.t), to = stepTo(x, id), task = B.tasks.find((t) => t.id === id), ask = s.ask || task?.ask || task?.title || '', name = to && (S.sq[to].name || to);
  const guide = x.more && !x.done && S.sq[task?.owner] ? task.owner : null;
  const full = line !== x.t ? `<div class="mdfull">${copyable(stepDoc(markValues(x.t)))}</div>` : '';
  openDetail(el, line, `<p class="stfor">${ask ? `${esc(ask)}${/[?.!]$/.test(ask.trim()) ? '' : ','} ` : ''}${esc(id)}, ${a === 'need' ? 'before' : 'after'} merging, step ${n}${stepHis(x) ? '' : `, ${esc(stepWho(x))} does this`}${x.done ? ', done' : ''}</p>${full}${x.more ? `<div class="mdfull">${copyable(stepDoc(markValues(x.more)))}</div>` : ''}
    <div class="mft">${guide ? `<button type="button" data-do="guide">Walk through it with ${esc(S.sq[guide].name)}</button>` : ''}${to ? `<button type="button" data-do="ask">Ask ${esc(name)}</button>` : ''}${x.done ? '' : stepHis(x) ? '<button type="button" class="go" data-do="done">Done</button>' : '<button type="button" data-do="done">Mark done</button>'}</div>`, {
    done: async (b) => { b.disabled = true; if (await s.did() === false) b.disabled = false; else closePop(); },
    ask: () => { closePop(); discuss(to, aboutLine(`${id} ${a === 'need' ? 'before' : 'after'}-merge step ${n}`, x.t.replace(/`/g, ''))); },
    guide: async () => {
      const why = `${me().name} opened ${id} ${a} step ${n} ("${x.t}") and wants you to walk them through it in your 1:1, one step at a time. The full steps print under more: in tasks ${id}.`;
      const r = await api(`/squiggles/${guide}/wake`, { why }); closePop(); if (r?.error) return toast(r.error); oneOnOne(guide);
    },
  });
}
// The steps around the Merge button (needs before, after): the box ticks, the line opens the modal.
const mergeStep = (x, a, id, n) => {
  if (x.rewrite) { const to = stepTo(x, id); return `<div class="mstep theirs"><p class="mrewrite">${to ? `${esc(S.sq[to].name || to)} is` : 'Its owner is'} rewriting this step</p></div>`; }
  if (!x.done && x.lead === 'pending') return `<div class="mstep theirs"><p class="mrewrite">${esc(Object.values(S.sq || {}).find((s) => s.lead)?.name || 'The lead')} is checking this step</p></div>`;
  const k = stepKey(id, a, n), line = plainLine(x.t);
  B.smore.set(k, { x, id, a, n, did: () => { tickMergeStep(a, id, { dataset: { n }, checked: true, step: x.t }); } });
  return `<div class="mstep ${x.done ? 'done' : ''} ${stepHis(x) ? '' : 'theirs'}"><label class="mtick"><input type="checkbox" data-a="${a}" data-n="${n}" ${x.done ? 'checked' : ''} aria-label="${x.done ? 'Not done' : 'Done'}: ${esc(line)}" title="${x.done ? 'Not done' : 'Mark done'}"></label>${plainRow(`${stepWho(x)}${x.done ? ', done' : stepHis(x) ? '' : ', waiting'}`, line, `data-more="${esc(k)}"`)}</div>`;
};
const stepsHtml = (l, a, h, id) => l?.length ? `<div class="mneeds"><h5>${h}${l.some((x) => !x.done) ? '' : ': all done'}</h5>${l.map((x, i) => mergeStep(x, a, id, i + 1)).join('')}</div>` : '';
