// Who a BLOCKED note is for. Blocked is the team's business, never the user's. It names a teammate: the server hands them
// the request and the sender waits on them. It names nobody, several or the lead: the lead gets it.
const RE = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const B = '(?<![\\p{L}\\p{N}_])', E = '(?![\\p{L}\\p{N}_])'; // word edges that hold for accented names too
const ASKED = '(?:from|ask|asked|asking|on|needs?|until|unless)';
const MUST = `(?:(?:to|must|should|has to|needs to|can)${E}|:)`;
// Names match as written (a name can be an ordinary word in lower case); an id only as @id or "from id".
// `team` is [{ id, name, lead }]. Returns a squiggle id, the lead's included, or '' for nobody or no single one.
export function blockedOn(note, team, self = '') {
  const text = String(note || ''), named = [], asked = [];
  for (const s of team) {
    if (s.id === self) continue;
    const name = RE(s.name || s.id), id = RE(s.id);
    const strong = new RegExp(`${B}${ASKED}\\s+${name}${E}(?!['’]s)|${B}${name}\\s*${MUST}|@${id}${E}(?!-)|${B}from ${id}${E}(?!['’-])`, 'u').test(text)
      || (s.lead && /\b(?:from|ask|needs?|on) the lead\b/i.test(text));
    if (strong) asked.push(s.id);
    if (strong || new RegExp(`${B}${name}${E}`, 'u').test(text) || (s.lead && /\bthe lead\b/i.test(text))) named.push(s.id);
  }
  return asked.length === 1 ? asked[0] : !asked.length && named.length === 1 ? named[0] : '';
}
// "for review <meeting>" parks a note for that meeting's agenda: not a request to anyone.
export const forReview = (note) => /\bfor review \S/i.test(note || '');

// One request, told once: a task move and the turn's BLOCKED line usually say the same thing, and so does the next wake's.
export const REPEAT_MS = 6 * 3600e3;
const words = (s) => new Set(String(s || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
export function sameAsk(a, b) {
  const x = words(a), y = words(b), small = x.size < y.size ? x : y, big = small === x ? y : x;
  return small.size > 0 && [...small].filter((w) => big.has(w)).length / small.size >= 0.6;
}
export const toldAlready = (log = [], to, text, since) => log.some((x) => x.to === to && x.at >= since && sameAsk(x.text, text));
export const blockedAsk = (from, note, task) => `Blocked on you${task ? ` for ${task.id} "${String(task.title).slice(0, 80)}"` : ''}: ${note}\n\nDo it, or say who can. When it's done, \`tell ${from.id} "<what changed>"\`: that wakes ${from.name || from.id}. Journal it and end with a status line.`;
