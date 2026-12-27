// A completed turn can start the next open task.
// Stops: nothing left to do, a goal on hold or done, or two starts in a row that changed none of its notes (the lead is told).
export const STALLS = 2;
const RANK = { doing: 0, todo: 1 };

export function nextTask(id, tasks, goals = {}) {
  const tier = new Map(Object.entries(goals).flatMap(([t, l]) => (Array.isArray(l) ? l.map((g) => [g.id, t]) : [])));
  const place = (t) => ({ active: 0, todo: 1 })[tier.get(t.goal)] ?? 2;
  const parents = new Set(tasks.filter((t) => t.parent && t.status !== 'done').map((t) => t.parent));
  return tasks.filter((t) => t.owner === id && t.kind !== 'suggestion' && t.status in RANK && !parents.has(t.id) && !['hold', 'done'].includes(tier.get(t.goal)))
    .map((t, i) => ({ t, i })).sort((a, b) => RANK[a.t.status] - RANK[b.t.status] || place(a.t) - place(b.t) || a.i - b.i)[0]?.t || null;
}

// r.going: { sig, n }: the notes as the last start found them, and how many starts in a row left them unchanged.
// Returns { start: task }, { stalled: task } once, or null.
export function keepGoing(r, { id, lead, paused, status, tasks, goals, sig }) {
  if (lead || paused || !['done', 'idle'].includes(status)) return null;
  const task = nextTask(id, tasks, goals);
  if (!task) { delete r.going; return null; }
  const n = r.going?.sig === sig ? r.going.n + 1 : 0;
  r.going = { sig, n };
  if (n > STALLS) return null;
  return n === STALLS ? { stalled: task } : { start: task };
}
export const nextText = (t) => `next task: ${t.id} ${String(t.title).slice(0, 120)}`;

// The lead's heartbeat. Only a report or the owner ever woke it, so an idle team stayed idle. When nobody is working it wakes
// to find the next work: an hour after its last turn if the board moved since the last heartbeat, else every 6 hours.
export const BEAT_MS = 3600e3, QUIET_BEAT_MS = 6 * 3600e3;
export const autoWakeEnabled = (room) => room?.autowake === 'on';
export function beatDue(r, { working, sig, bootAt = 0, now = Date.now() }) {
  if (working || r.status === 'working' || r.retry) return false;
  const last = Math.max(bootAt, r.firstUserAt || 0, Date.parse(r.lastEnd || '') || 0, Date.parse(r.lastWake || '') || 0);
  return now - last >= (r.beat === sig ? QUIET_BEAT_MS : BEAT_MS);
}
export const BEAT_TEXT = `Heartbeat: nobody is working and nobody asked. Find the most valuable next step yourself.
- Use what the team shipped the way the owner would: is it installed, running, doing its job right now? Fix what isn't.
- Each active goal: what stands between it and done? File it with an owner, or do it.
- Something only the owner can do? Check first that it really is, then put it in one place (a pick or an ask), once.
- Decide what can be undone, and say so afterwards. Outward or irreversible steps still need the owner's approval.
Write to the owner only if something changed for them or needs their input. Otherwise reply only "Handled."`;
