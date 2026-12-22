// Who may read what a turn says. A post in a private channel also lands in the 1:1 of whoever it wakes, so every
// event a private turn writes carries `priv`, the private channels it came from, and only people in all of them are shown it.
// rooms: { get(id), canSee(channel, who) } from chat-rooms.mjs. Ids look like `ch:<slug>`; slugs never change.
const list = (x) => (Array.isArray(x) ? x : []);
export const union = (...ls) => [...new Set(ls.flatMap(list))];

// A person's own chat with a squiggle: their turn is stamped `person:<id>`. Other people never read it; squiggles do,
// so the team still sees the work. isSquiggle(id) tells squiggles from people.
const PERSON = 'person:';
const ONE_TO_ONE = (ch) => !ch || ch === 'lead' || String(ch).startsWith('dm:');
export function createAudience(rooms, { isSquiggle = () => false } = {}) {
  // human: the person who posted, on a post from a person.
  const privOf = (ch, human) => [...(String(ch || '').startsWith('ch:') && rooms.get(ch)?.private ? [ch] : []), ...(human && ONE_TO_ONE(ch) ? [PERSON + human] : [])];
  // A channel that can't be found hides the line: it was private when it was stamped. No viewer sees nothing private.
  const sees = (priv, who) => list(priv).every((ch) => {
    if (ch.startsWith(PERSON)) return !!who && (who === ch.slice(PERSON.length) || !!isSquiggle(who));
    const c = who && rooms.get(ch); return !!c && rooms.canSee(c, who);
  });
  // Nothing on it but this person's own stamp: fine to keep where only they read (their lists, meeting notes, the hub).
  const open = (priv, who) => list(priv).every((ch) => ch === PERSON + who);
  // Stamped by a private channel, not just a person's own chat.
  const channel = (priv) => list(priv).some((ch) => !ch.startsWith(PERSON));
  // The event as this viewer may have it: whole, a bare status line (so the page still closes the turn), or null.
  // own: a squiggle reading its own history.
  function shownTo(ev, who, own = false) {
    if (!ev?.priv) return ev;
    const { priv, ...rest } = ev;
    if (own || sees(priv, who)) return rest;
    if (ev.k === 'end') return { ts: ev.ts, k: 'end', status: ev.status };
    if (ev.k === 'state') return { ts: ev.ts, k: 'state', status: ev.status, note: '' };
    return null;
  }
  // May this message be read by the turn that's running? Its answer is shown to the running turn's readers only, so a message
  // from another channel, or from someone who couldn't read the answer, waits for a turn of its own.
  function joins(running, message, from, who) {
    const run = list(running), msg = list(message), extra = msg.filter((c) => !run.includes(c));
    // A person writing a busy squiggle adds only their own 1:1 stamp: it joins, and the turn is theirs from then on.
    if (extra.length) return from === 'owner' && extra.every((c) => c === PERSON + who) && sees(run, who);
    if (msg.length === run.length) return true;
    if (from === 'harness') return true;
    return !['mention', 'terminal'].includes(from) && sees(run, who);
  }
  return { privOf, sees, open, channel, shownTo, joins };
}

// Which private channels a line of the claude CLI belongs to. A helper agent can outlive the turn that started it, so its lines
// (parent_tool_use_id) keep that turn's channels, plus the running turn's. turn(): the running turn's channels.
const ended = (ev) => ev.type === 'system' && (ev.subtype === 'task_notification' || (ev.subtype === 'task_updated' && /^(completed|failed|killed|stopped)$/.test(ev.patch?.status || '')));
export function createHelpers(turn) {
  const by = new Map(); // tool use id -> channels
  const run = new Map(); // background task id -> tool use id
  function of(ev) {
    // A tool's result back in the turn holds what its helper knew, and so does a background helper's end.
    const back = ev.type === 'user' ? list(ev.message?.content).flatMap((c) => (c.type === 'tool_result' ? list(by.get(c.tool_use_id)) : []))
      : ended(ev) ? list(by.get(ev.tool_use_id || run.get(ev.task_id))) : [];
    if (ev.subtype === 'task_started' && ev.task_id && ev.tool_use_id) run.set(ev.task_id, ev.tool_use_id);
    const priv = union(turn(), by.get(ev.parent_tool_use_id || (ev.subtype === 'task_started' && ev.tool_use_id)), back);
    if (ev.type === 'assistant') for (const c of list(ev.message?.content)) if (c.type === 'tool_use' && ['Agent', 'Task', 'SendMessage'].includes(c.name)) {
      // A message may go to any helper still running: from now on they all may hold these channels' words, and its answer may
      // hold any of theirs (we can't tell which helper a name means).
      if (c.name === 'SendMessage') { if (priv.length) for (const [k, v] of by) by.set(k, union(v, priv)); by.set(c.id, union(priv, ...by.values())); }
      else by.set(c.id, priv);
    }
    if (ev.subtype === 'task_started' && ev.tool_use_id && !by.has(ev.tool_use_id)) by.set(ev.tool_use_id, priv);
    return priv;
  }
  return { of };
}
