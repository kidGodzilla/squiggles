// Chat view: channels, reads and post routing over the existing
// histories. Nothing new is stored: a channel is a read of runs/<id>.jsonl, and a post is a send() tagged with its channel.
// Channel ids: 'team', 'lead', 'goal:<goal id>', 'ch:<slug>' (made by people, chat-rooms.mjs), 'dm:<squiggle or human id>'.
// Pure: the server passes in what it reads.

const NAME_MAX = 28;
const cut = (s) => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1)}…` : s);
const byName = (a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'en', { sensitivity: 'base' });

// The word after a name in the sidebar (no dots). Humans show nothing in phase 1.
export function statusWord(v = {}) {
  if (v.paused) return 'off';
  return ['working', 'waiting', 'blocked', 'rethink'].includes(v.status) ? v.status : 'idle';
}

// '#team', '#lead', '#<goal>', '#<channel>', '@<id>' or a raw id, as typed in the CLI or a link. rooms: [{ slug, name }].
export function channelId(s, goals = [], rooms = []) {
  s = String(s || '').trim();
  if (/^(team|lead)$/.test(s.replace(/^#/, ''))) return s.replace(/^#/, '');
  if (s.startsWith('@')) return `dm:${s.slice(1).toLowerCase()}`;
  if (/^(goal|dm|ch):/.test(s)) return s;
  const w = s.replace(/^#/, ''), room = rooms.find((r) => r.slug === w || r.name === w);
  if (goals.some((g) => g.id === w)) return `goal:${w}`;
  if (room) return `ch:${room.slug}`;
  return s.startsWith('#') ? `goal:${w}` : `dm:${s.toLowerCase()}`;
}

// Sidebar: Needs you, Channels (#team, #lead, goals by due then name), DMs (the owner, people A-Z, squiggles A-Z; never reordered).
// rooms: the custom channels the caller can see (chat-rooms.mjs list), after the goals; archived ones only in Browse.
export function channels({ goals = [], squiggles = [], humans = [], rooms = [] } = {}) {
  const lead = squiggles.find((s) => s.lead);
  const due = (g) => g.due || '9999';
  const goalCh = [...goals].sort((a, b) => due(a).localeCompare(due(b)) || byName({ name: a.title }, { name: b.title }))
    .map((g) => ({ id: `goal:${g.id}`, name: `#${cut(g.title || g.id)}`, goal: g.id, owner: g.owner || null, ...(g.due && { due: g.due }) }));
  const roomCh = rooms.filter((r) => !r.archived).sort((a, b) => a.name.localeCompare(b.name))
    .map((r) => ({ id: `ch:${r.slug}`, name: `#${cut(r.name)}`, purpose: r.purpose || '', by: r.by, members: r.members.length, in: r.members, ...(r.private && { private: true }) }));
  const owner = humans.find((h) => h.id === 'owner') || { id: 'owner', name: 'You' };
  const people = humans.filter((h) => h.id !== 'owner').sort(byName);
  const sq = squiggles.filter((s) => !s.lead).sort(byName);
  return {
    needs: squiggles.filter((s) => ['blocked', 'rethink'].includes(statusWord(s))).sort(byName)
      .map((s) => ({ id: `dm:${s.id}`, name: s.name || s.id, status: statusWord(s), note: s.note || '' })),
    channels: [{ id: 'team', name: '#team' }, ...(lead ? [{ id: 'lead', name: '#lead', squiggle: lead.id }] : []), ...goalCh, ...roomCh],
    dms: [owner, ...people].map((h) => ({ id: `dm:${h.id}`, name: h.name || h.id, kind: 'human' }))
      .concat(sq.map((s) => ({ id: `dm:${s.id}`, name: s.name || s.id, kind: 'squiggle', status: statusWord(s) }))),
  };
}

// Browse channels: every channel the caller can see, joined or not, then archived ones.
// rooms is chatRooms.list(who), so private channels they're not in never arrive; joined is their list's joined ids.
export function browse(all, joined = [], rooms = []) {
  const row = (r) => ({ id: r.id, name: r.name, kind: r.goal ? 'goal' : 'channel', ...(r.purpose && { purpose: r.purpose }), ...(r.goal && { owner: r.owner, due: r.due || null }),
    ...(r.members != null && { members: r.members }), ...(r.private && { private: true }), joined: ['team', 'lead'].includes(r.id) || joined.includes(r.id) });
  const gone = rooms.filter((r) => r.archived).sort((a, b) => a.name.localeCompare(b.name))
    .map((r) => ({ id: `ch:${r.slug}`, name: `#${cut(r.name)}`, kind: 'channel', ...(r.purpose && { purpose: r.purpose }), members: r.members.length, ...(r.private && { private: true }), joined: joined.includes(`ch:${r.slug}`), archived: true }));
  return [...all.channels.map(row), ...gone];
}

// One event as a channel message, or null for what a channel doesn't show (tools, logs, state).
export function message(ev, sqId) {
  if (ev.k === 'user') {
    const human = ev.from === 'owner';
    return { ts: ev.ts, room: sqId, kind: 'msg', from: { kind: human ? 'human' : ['harness', 'terminal'].includes(ev.from) ? ev.from : 'squiggle', id: human ? ev.human || 'owner' : ev.from },
      text: ev.text || '', ...(ev.imgs && { imgs: ev.imgs }), ...(ev.ch && { ch: ev.ch }), ...(['lead', 'mention'].includes(ev.from) && { wake: ev.from }) };
  }
  if (ev.k === 'say') return { ts: ev.ts, room: sqId, kind: 'msg', from: { kind: 'squiggle', id: ev.by || sqId }, text: ev.text || '' };
  if (ev.k === 'end' && ev.status) return { ts: ev.ts, room: sqId, kind: 'status', from: { kind: 'squiggle', id: sqId }, status: ev.status, text: ev.note || '', ...(ev.proactive?.length && { proactive: ev.proactive }) };
  return null;
}

// A row from a channel's own log (chat-rooms.mjs): a post, or a dim one-line system row.
export function roomMessage(row, ch) {
  if (row.k === 'sys') return { ts: row.ts, room: ch, kind: 'system', from: { kind: 'harness', id: 'harness' }, text: row.text };
  return { ts: row.ts, room: ch, kind: 'msg', from: row.from, text: row.text || '', ch, ...(row.imgs && { imgs: row.imgs }) };
}

// Split a history into turns: a turn opens at a user event that arrives while idle and closes at its end line.
function turns(events) {
  const out = []; let cur = null;
  for (const e of events) {
    if (e.k === 'user' && !cur) { cur = { start: e, events: [] }; out.push(cur); }
    if (cur) cur.events.push(e); else out.push({ start: null, events: [e] });
    if (e.k === 'end') cur = null;
  }
  return out;
}

// Which goal a turn is about: its channel tag, else the first task id in the wake text, else the squiggle's only active goal.
export function turnGoal(start, sqId, { tasks = [], goals = [] } = {}) {
  if (start?.ch?.startsWith('goal:')) return start.ch.slice(5);
  if (start?.ch) return null;
  const ids = new Set(goals.map((g) => g.id));
  for (const m of String(start?.text || '').matchAll(/\bt(\d+)\b/g)) {
    const t = tasks.find((x) => x.id === `t${m[1]}`); if (t?.goal && ids.has(t.goal)) return t.goal;
  }
  const mine = goals.filter((g) => g.owner === sqId || tasks.some((t) => t.goal === g.id && t.owner === sqId && t.status !== 'done'));
  return mine.length === 1 ? mine[0].id : null;
}

// A channel's messages, oldest first. events(id) returns that squiggle's history; visible(id) hides private squiggles from the caller.
// roomRows(ch): a custom channel's log rows; its people's posts come from there, its squiggles' replies from their turns.
export function streamFor(ch, { events, goals = [], tasks = [], squiggles = [], visible = () => true, n = 200, roomRows = () => [] } = {}) {
  const ok = (id) => squiggles.some((s) => s.id === id) && visible(id);
  const lead = squiggles.find((s) => s.lead);
  // A squiggle's own stream starts at its last clear, as its 1:1 does; the clear itself is the first line.
  const from = (id) => {
    const ev = events(id), c = ev.findLastIndex((e) => e.k === 'cleared'), cut = c < 0 ? ev : ev.slice(c + 1);
    const out = cut.map((e) => message(e, id)).filter(Boolean);
    return c < 0 ? out : [{ ts: ev[c].ts, room: id, kind: 'cleared', from: { kind: 'harness', id: 'harness' }, text: 'Chat cleared. It still remembers everything.' }, ...out];
  };
  let out;
  if (ch.startsWith('dm:')) out = ok(ch.slice(3)) ? from(ch.slice(3)) : [];
  else if (ch === 'lead') out = lead && ok(lead.id) ? from(lead.id) : [];
  else {
    const goal = ch.startsWith('goal:') ? ch.slice(5) : null;
    if (goal && !goals.some((g) => g.id === goal)) throw new Error(`no active goal ${goal}`);
    const room = ch.startsWith('ch:');
    if (!goal && !room && ch !== 'team') throw new Error(`no channel ${ch}`);
    const seen = new Set(); out = room ? roomRows(ch).map((r) => roomMessage(r, ch)) : [];
    for (const s of squiggles) {
      if (!ok(s.id)) continue;
      for (const t of turns(events(s.id))) {
        if (!t.start) continue;
        const hit = goal ? turnGoal(t.start, s.id, { tasks, goals }) === goal : t.start.ch === ch;
        for (const e of t.events) {
          // A post tagged for a channel mid-turn belongs to that channel, not the turn's.
          const own = e !== t.start && e.k === 'user' && e.ch;
          if (own ? e.ch !== ch : !hit) continue;
          const m = message(e, s.id); if (!m) continue;
          if (m.from.kind === 'harness') continue; // wake prompts are the harness's, not a channel line
          if (room && e.k === 'user') continue; // the post that woke it is in the channel's log already
          // One post to #team wakes several squiggles: show it once.
          if ((e === t.start || own) && m.from.kind === 'human') { const key = `${m.ts}|${m.text}`; if (seen.has(key)) continue; seen.add(key); }
          out.push(m);
        }
      }
    }
  }
  const at = (t) => (typeof t === 'number' ? t : Date.parse(t) || 0); // events carry epoch ms
  out.sort((a, b) => at(a.ts) - at(b.ts)); // DMs too: a history can be written out of order
  return out.slice(-n);
}

// Who a post wakes. @names always; else a DM's squiggle, #lead's lead, a goal's owner; #team with no name asks first.
export function route(ch, text, { goals = [], squiggles = [], humans = [], toLead = false } = {}) {
  const lead = squiggles.find((s) => s.lead);
  const find = (w) => (w === 'lead' ? lead : squiggles.find((s) => s.id === w || (s.name || '').toLowerCase() === w));
  const named = [...new Set([...String(text || '').matchAll(/@([\w-]+)/g)].map((m) => find(m[1].toLowerCase())?.id).filter(Boolean))];
  let base = [];
  if (ch.startsWith('dm:')) {
    const id = ch.slice(3);
    if (squiggles.some((s) => s.id === id)) base = [id];
    else if (humans.some((h) => h.id === id)) { if (!named.length) throw new Error('messages between people come in phase 2; @name a squiggle to wake one'); }
    else throw new Error(`no one called ${id}`);
  } else if (ch === 'lead') base = lead ? [lead.id] : [];
  else if (ch.startsWith('goal:')) {
    const g = goals.find((x) => x.id === ch.slice(5)); if (!g) throw new Error(`no active goal ${ch.slice(5)}`);
    if (!named.length) base = g.owner && squiggles.some((s) => s.id === g.owner) ? [g.owner] : lead ? [lead.id] : [];
  } else if (ch === 'team') {
    if (!named.length) { if (!toLead) return { ask: 'lead', to: [] }; base = lead ? [lead.id] : []; }
  } else if (!ch.startsWith('ch:')) throw new Error(`no channel ${ch}`);
  // A channel people made: only @names wake anyone; a plain post waits in people's unread.
  return { to: [...new Set([...base, ...named])] };
}
