// Each person's Chat sidebar.
// chat-lists.json: { <human id>: { joined, starred, muted, dms } }, channel ids as chat.mjs makes them.
// The same list on every browser; unread stays per browser.
import fs from 'node:fs';
import path from 'node:path';

const KEYS = ['joined', 'starred', 'muted', 'dms'];
const DAY = 864e5;
const OPS = { join: ['joined', true], leave: ['joined', false], star: ['starred', true], unstar: ['starred', false], mute: ['muted', true], unmute: ['muted', false], open: ['dms', true], close: ['dms', false] };
export const LIST_OPS = Object.keys(OPS);

// A first list. The owner: #team, #lead, goal channels they posted in and anyone they messaged in the last 14 days.
// Anyone else: #team and a DM with the owner. events(id) is a squiggle's history, oldest first.
export function seedList(human, { squiggles = [], events = () => [], now = Date.now(), days = 14 } = {}) {
  if (human !== 'owner') return { joined: ['team'], starred: [], muted: [], dms: ['dm:owner'] };
  const joined = new Set(['team', 'lead']), dms = new Set(), since = now - days * DAY;
  for (const s of squiggles) {
    for (const ev of events(s.id) || []) {
      if (ev.k !== 'user' || ev.from !== 'owner' || (ev.human || 'owner') !== human || !(ev.ts >= since)) continue;
      if (ev.ch?.startsWith('goal:')) joined.add(ev.ch);
      else if (!ev.ch || ev.ch === `dm:${s.id}`) dms.add(s.lead ? 'lead' : `dm:${s.id}`);
    }
  }
  dms.delete('lead'); // the lead's DM is #lead, already joined
  return { joined: [...joined], starred: [], muted: [], dms: [...dms] };
}

export function applyOp(list, op, ch) {
  if (!OPS[op]) throw new Error(`no list op ${op}: ${LIST_OPS.join(', ')}`);
  ch = String(ch || ''); if (!ch) throw new Error(`${op} needs a channel`);
  const [key, on] = OPS[op];
  if (key === 'dms' && !ch.startsWith('dm:')) throw new Error(`${op} is for direct messages; channels use join and leave`);
  if (key === 'joined' && ch.startsWith('dm:')) throw new Error(`${op} is for channels; direct messages use open and close`);
  const out = { ...list, [key]: on ? [...new Set([...list[key], ch])] : list[key].filter((x) => x !== ch) };
  if (op === 'leave' || op === 'close') out.starred = out.starred.filter((x) => x !== ch); // a starred row you left shouldn't linger
  return out;
}

// The sidebar for one list: Needs you as before, Starred, joined Channels, open DMs; the rest under more (Jump to, Browse).
export function shapeFor(all, list) {
  const mark = (r) => (list.muted.includes(r.id) ? { ...r, muted: true } : r);
  const isDm = (r) => list.dms.includes(r.id), isIn = (r) => list.joined.includes(r.id), star = (r) => list.starred.includes(r.id);
  return {
    needs: all.needs,
    starred: [...all.channels.filter((r) => star(r) && isIn(r)), ...all.dms.filter((r) => star(r) && isDm(r))].map(mark),
    channels: all.channels.filter((r) => isIn(r) && !star(r)).map(mark),
    dms: all.dms.filter((r) => isDm(r) && !star(r)).map(mark),
    more: { channels: all.channels.filter((r) => !isIn(r)), dms: all.dms.filter((r) => !isDm(r)) },
  };
}

export function createChatLists(root, seed) {
  const FILE = path.join(root, 'chat-lists.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
  const write = (all) => { const tmp = `${FILE}.tmp`; fs.writeFileSync(tmp, JSON.stringify(all, null, 2) + '\n'); fs.renameSync(tmp, FILE); };
  const clean = (l) => Object.fromEntries(KEYS.map((k) => [k, Array.isArray(l?.[k]) ? l[k] : []]));
  // First read seeds and saves, so the migration runs once per person.
  function get(human) {
    const all = read(); if (all[human]) return clean(all[human]);
    all[human] = clean(seed(human)); write(all); return all[human];
  }
  function op(human, o, ch) { const l = applyOp(get(human), o, ch), all = read(); all[human] = l; write(all); return l; }
  // Posting opens a DM and joins a channel (spec sections 1 and 2); no write when it's already there.
  function touch(human, ch) {
    const l = get(human), dm = ch.startsWith('dm:');
    if ((dm ? l.dms : l.joined).includes(ch)) return { list: l, changed: false };
    return { list: op(human, dm ? 'open' : 'join', ch), changed: true };
  }
  return { get, op, touch };
}
