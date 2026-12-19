// The board for a page. Whole, it is 6 MB and changes every few seconds, so a page far away never finished reading
// one copy before the next was due. A page gets the open notes first, short, then only what changed. Long text and
// finished notes come when something on screen needs them: ?open, ?ids=, ?find.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
// Finished with steps still to do counts as open: the Merge tab shows it.
const live = (t) => t.status !== 'done' || (Array.isArray(t.after) && t.after.some((x) => !x.done));

// A note without its long text; cut says there is more to ask for.
const LONG = ['note', 'doneWhen', 'ask', 'needs', 'evidence', 'why'];
const full = (v) => v != null && v !== '' && !(Array.isArray(v) && !v.length);
export const short = (t) => { if (!LONG.some((k) => full(t[k]))) return t; const o = { ...t, cut: true }; for (const k of LONG) delete o[k]; return o; };
const stub = ({ id, title, status, owner, goal, parent, confirmed, finished }) => ({ id, title, status, owner, goal, parent, confirmed, finished, cut: true });
export const FIND_MAX = 200, RECENT_DAYS = 7;

export function makeFeed({ goals, view, name = (id) => id, boot = crypto.randomUUID().slice(0, 8) }) {
  let seen = null, n = 0, ids = [], moved = 0, at = new Map(); const gone = new Map(); // at: id -> { s: the note as text, n: the change it last came in }
  const sync = () => {
    const tasks = view(); if (tasks === seen) return tasks;
    const next = new Map(), m = n + 1; let hit = !seen;
    for (const t of tasks) { const s = JSON.stringify(t), o = at.get(t.id), same = o?.s === s; next.set(t.id, same ? o : { s, n: m }); if (!same) { hit = true; gone.delete(t.id); } }
    for (const id of at.keys()) if (!next.has(id)) { gone.set(id, m); hit = true; }
    // New notes at the end need no order sent; anything else does.
    const now = tasks.map((t) => t.id), kept = ids.filter((id) => next.has(id));
    if (kept.some((id, i) => now[i] !== id)) { moved = m; hit = true; }
    if (hit) n = m; at = next; ids = now; seen = tasks; return tasks;
  };
  // since: the `rev` of the last reply. Unknown, or from before a restart: the open notes, and more: true.
  // lean: the page asks for the rest itself, so those notes come short, with the finished subtasks of open ones as titles.
  const since = (rev, lean = false) => {
    const tasks = sync(), [b, k] = String(rev || '').split('.'), from = b === boot && /^\d+$/.test(k) && +k <= n ? +k : null, head = { rev: `${boot}.${n}`, goals: goals() };
    if (lean) Object.assign(head, { total: tasks.length, last: ids.reduce((m, id) => Math.max(m, +id.slice(1) || 0), 0) });
    if (from === null && lean) {
      const open = new Set(tasks.filter(live).map((t) => t.id));
      return { ...head, lean: true, tasks: tasks.flatMap((t) => (open.has(t.id) ? [short(t)] : t.parent && open.has(t.parent) ? [stub(t)] : [])) };
    }
    if (from === null) return { ...head, more: true, tasks: tasks.filter(live) };
    return { ...head, changed: tasks.filter((t) => at.get(t.id).n > from), gone: [...gone].filter(([, m]) => m > from).map(([id]) => id), ...(moved > from && { order: ids }) };
  };
  const finished = () => ({ tasks: sync().filter((t) => t.status === 'done'), order: ids });
  // The Tasks view: open notes whole, the last week's finished ones short.
  const open = () => { const from = new Date(Date.now() - RECENT_DAYS * 864e5).toISOString().slice(0, 10); return { tasks: sync().flatMap((t) => (live(t) ? [t] : String(t.finished || t.confirmed || '') >= from ? [short(t)] : [])) }; };
  const some = (want) => { const w = new Set(want); return { tasks: sync().filter((t) => w.has(t.id)) }; };
  // What the Tasks page's All and Suggestions lists hold for these filters (the same rules as taskVisible in ui/board.js):
  // newest first, whole, FIND_MAX at most; count is how many matched.
  const find = ({ show = 'all', q = '', goal = '', owner = '' }) => {
    const sug = show === 'suggest', titles = new Map(Object.values(goals()).flat().map((g) => [g.id, g.title])), low = q.toLowerCase();
    const has = (...f) => !low || f.some((x) => String(x || '').toLowerCase().includes(low));
    const hits = sync().filter((t) => sug ? t.kind === 'suggestion' && has(t.title, t.evidence, t.why, name(t.by))
      : !(t.kind === 'suggestion' && t.decision !== 'accepted') && (!goal || t.goal === goal) && (!owner || (t.owner || '') === (owner === '-' ? '' : owner)) && has(t.title, t.doneWhen, t.note, titles.get(t.goal), name(t.owner))).reverse();
    return { count: hits.length, tasks: hits.slice(0, FIND_MAX) };
  };
  // One board request, from its query.
  const reply = (p) => p.has('finished') ? finished() : p.has('open') ? open() : p.has('ids') ? some(p.get('ids').split(',').slice(0, 500)) : p.has('find') ? find(Object.fromEntries(p))
    : p.has('since') ? since(p.get('since'), p.has('lean')) : { goals: goals(), tasks: sync() };
  return { since, finished, open, some, find, reply };
}

// Replies that cross a network go gzipped; this Mac's own callers get them plain. Off the main thread, so a big one holds nobody up.
const MIN = 1024, TEXT = /^(text\/|application\/(json|javascript|manifest\+json)|image\/svg)/;
export const zips = (req, type, size) => size >= MIN && TEXT.test(type) && !!req?.headers['x-forwarded-for'] && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
export function sendJson(res, v, code = 200) {
  const type = 'application/json', text = JSON.stringify(v);
  if (!zips(res.req, type, text?.length || 0)) { res.writeHead(code, { 'content-type': type }); return void res.end(text); }
  res.writeHead(code, { 'content-type': type, 'content-encoding': 'gzip', vary: 'accept-encoding' });
  zlib.gzip(text, (e, z) => (e ? res.destroy() : res.end(z)));
}
