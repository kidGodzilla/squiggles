// What a squiggle's chat shows, shared by the 1:1 window (room.js) and Chat (chat.js) so both read the same.
// Pure: no DOM, no state. room.js paints lines incrementally; chat.js paints a whole stream.
const HANDLED = /^handled[.!]?$/i;
const stripStatus = (t) => String(t || '').replace(/^\s*(DONE|IDLE|WAITING):.*$/gim, '').trim();
const isReports = (t) => /^Team reports/.test(t || '');
const reportLines = (t) => (isReports(t) ? String(t).split('\n').filter((l) => l.startsWith('[')) : null);
// The label on a wake line: who woke the squiggle.
const wakeLabel = (from, t) => (from === 'lead' ? 'From the lead' : from === 'mention' ? 'Mentioned' : from === 'terminal' ? 'From a terminal' : from === 'harness' ? (isReports(t) ? 'Team reports' : 'Woke up') : from);
// End rows: the lead's never show; others' only when not idle and with a note. Proactive = done on a task it filed.
const endShown = (lead, status, note) => !lead && status !== 'idle' && !!note;
// The lead's waits are its own business: its header says Here, not what it waits for.
const quietWait = (s, st) => !!s.lead && st === 'waiting';
const endWord = (status, proactive, words) => (status === 'done' && proactive?.length ? 'Proactive' : words?.[status]) || status;
// The lead answers most team reports with just "Handled.": the reply and its report fold into one quiet line
// that opens to list them. One fold per chat: a later "Handled." moves it to the bottom.
// h: the chat's lines, newest last; a wake line carries .wk (its first line) and, for reports, .rep; every line has .ts.
// h.since: when the harness woke this squiggle, null once a person has spoken since. Everything the turn said on the way
// to "Handled." folds with it.
// Mutates h. Returns the fold, the lines taken out, and whether the fold moved (so a painter re-appends it).
function foldStep(h, ts) {
  const removed = [], items = [];
  const woke = (x) => !!(x && (x.rep || x.wk));
  while (h.length) {
    const x = h[h.length - 1];
    if (!woke(x) && !(x.own && h.since != null && x.ts >= h.since)) break;
    removed.unshift(h.pop());
    if (woke(x)) break;
  }
  for (const x of removed) items.push(...(x.rep || [x.wk || x.plain]).filter(Boolean).map((r) => ({ r, ts: x.ts })));
  const at = h.findLastIndex((x) => x.fold);
  if (at >= 0 && at === h.length - 1) { h[at].fold.push(...items); h[at].ts = ts; return { fold: h[at], removed, moved: false }; }
  const f = at < 0 ? { cls: 'm sys fold', fold: [], ts } : h.splice(at, 1)[0];
  f.fold.push(...items); f.ts = ts; h.push(f);
  return { fold: f, removed, moved: true };
}
// One report as {name, text}: "[Ada · DONE] shipped" -> Ada, shipped.
const reportItem = (r) => { const m = /^\[(.+?) · \w+\]\s*(.*)$/.exec(r); return m ? { name: m[1], text: m[2] } : { name: '', text: r }; };
// Before a new line from the squiggle: fold the wake row above it, and what this background turn said earlier. Its last word stays.
const foldFirst = (h) => { const x = h[h.length - 1]; return !!(x && (x.rep || x.wk || (x.own && h.since != null && x.ts >= h.since))); };
const foldTitle = (n) => (n ? `${n} update${n === 1 ? '' : 's'} handled` : 'Handled');
// A harness wake as one line for the fold: "Wait (w1 is over), <when>: Four builds [t2]" -> Four builds [t2].
const wakeText = (t) => String(t || '').split('\n')[0].replace(/^Wait \(w\d+ [^)]*\), .*?[AP]M: /, '').slice(0, 160);
// A person's display name: from the humans list, else the id capitalised (never a raw id).
const humanName = (humans, id) => (humans || []).find((h) => h.id === id)?.name || String(id || '').replace(/^./, (c) => c.toUpperCase());
// Another room's lead: from "peer:<room>", text fenced by peers.mjs fence() for the model. The view shows the room
// and the words inside the fence; the preamble and markers are the model's framing, not the message.
const peerMsg = (from, text) => {
  if (!String(from || '').startsWith('peer:')) return null;
  const room = from.slice(5), t = String(text || ''), m = /<<<peer [^>]*>>>\n([\s\S]*?)\n?<<<\/peer>>>\s*$/.exec(t);
  return { room, text: m ? m[1] : t.replace(/^\[Peer [^\]]*\][^\n]*\n?/, '') };
};
// A peer message as a fold item: when the lead only says "Handled.", it joins the fold with the room's name.
const peerItem = (p) => `[${p.room} room · PEER] ${p.text.split('\n')[0].slice(0, 160)}`;
if (typeof module !== 'undefined') module.exports = { peerMsg, peerItem, HANDLED, stripStatus, isReports, reportLines, wakeLabel, endShown, quietWait, endWord, foldStep, foldFirst, reportItem, foldTitle, wakeText, humanName };
