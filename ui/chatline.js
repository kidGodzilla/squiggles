// What a squiggle's chat shows, shared by the 1:1 window (room.js) and Chat (chat.js) so both read the same.
// Pure: no DOM, no state. room.js paints lines incrementally; chat.js paints a whole stream.
const HANDLED = /^handled[.!]?$/i;
const stripStatus = (t) => String(t || '').replace(/^\s*(DONE|IDLE):.*$/gim, '').trim();
const isReports = (t) => /^Team reports/.test(t || '');
const reportLines = (t) => (isReports(t) ? String(t).split('\n').filter((l) => l.startsWith('[')) : null);
// The label on a wake line: who woke the squiggle.
const wakeLabel = (from, t) => (from === 'lead' ? 'From the lead' : from === 'mention' ? 'Mentioned' : from === 'terminal' ? 'From a terminal' : from === 'harness' ? (isReports(t) ? 'Team reports' : 'Woke up') : from);
// End rows: the lead's never show; others' only when not idle and with a note. Proactive = done on a task it filed.
const endShown = (lead, status, note) => !lead && status !== 'idle' && !!note;
const endWord = (status, proactive, words) => (status === 'done' && proactive?.length ? 'Proactive' : words?.[status]) || status;
// The lead answers most team reports with just "Handled.": the reply and its report fold into one quiet line
// that opens to list them. One fold per chat: a later "Handled." moves it to the bottom.
// h: the chat's lines, newest last; a report line carries .rep (its [Name · STATUS] lines) and .ts.
// Mutates h. Returns the fold, the lines taken out, and whether the fold moved (so a painter re-appends it).
function foldStep(h, ts) {
  const last = h[h.length - 1], removed = [];
  let items = [];
  if (last?.rep) { h.pop(); removed.push(last); items = last.rep.map((r) => ({ r, ts: last.ts })); }
  const at = h.findLastIndex((x) => x.fold);
  if (at >= 0 && at === h.length - 1) { h[at].fold.push(...items); h[at].ts = ts; return { fold: h[at], removed, moved: false }; }
  const f = at < 0 ? { cls: 'm sys fold', fold: [], ts } : h.splice(at, 1)[0];
  f.fold.push(...items); f.ts = ts; h.push(f);
  return { fold: f, removed, moved: true };
}
// One report as {name, text}: "[Ada · DONE] shipped" -> Ada, shipped.
const reportItem = (r) => { const m = /^\[(.+?) · \w+\]\s*(.*)$/.exec(r); return m ? { name: m[1], text: m[2] } : { name: '', text: r }; };
const foldTitle = (n) => (n ? `${n} report${n === 1 ? '' : 's'} handled` : 'Handled');
// A person's display name: from the humans list, else the id capitalised (never a raw id).
const humanName = (humans, id) => (humans || []).find((h) => h.id === id)?.name || String(id || '').replace(/^./, (c) => c.toUpperCase());
if (typeof module !== 'undefined') module.exports = { HANDLED, stripStatus, isReports, reportLines, wakeLabel, endShown, endWord, foldStep, reportItem, foldTitle, humanName };
