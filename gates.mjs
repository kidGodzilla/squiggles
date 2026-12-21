// Who a request is, from the process tree and the session, never the body.
// caller: the squiggle whose process tree it came from, '' for none. page: a person's page (pass.page).
// Neither: the owner's terminal or a detached process, which look alike, so neither may speak as the owner or the lead.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathReason, secretReason, peerReason, privateCheck } from './fence.mjs';

const UNLOCK = { status: 403, error: 'Unlock with the room passcode first', unlock: true };
// No code to type, so a terminal isn't asked for one.
const NOCODE = { status: 403, error: 'Use the page, or set a room passcode so your terminal can unlock this' };
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
// On-disk spelling, case-folded: APFS opens ROOM.JSON as room.json, so a plain string compare misses it.
const folded = (p) => { let r; try { r = fs.realpathSync.native(p); } catch { r = real(p); } return r.normalize('NFC').toLowerCase(); };
const within = (f, d) => f === d || f.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
const sameFile = (a, b) => { try { const x = fs.statSync(a), y = fs.statSync(b); return x.dev === y.dev && x.ino === y.ino; } catch { return false; } };
// The data folder's own files (config, people, board, the passcode hash) and backups/ (copies of them) stay off the screen.
// Its folders keep their own rules: journals and transcripts go through the peer gate, files/ and research/ show.
// A hard link has no target to check: it could be a backup, a key or a secret under any name, so only files/ and research/ show one.
const HARD = 'A hard-linked file shows only when all its links are in the files or research folder: name and path checks can\'t see where its other links point';
// Count the inode's links under files/ and research/; any link elsewhere (a key, a secret, a backup) refuses. Past the cap, refuse rather than guess.
const WALK_CAP = 5000;
function linksOutside(st, dir) {
  let seen = 0, found = 0;
  const walk = (d) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return false; }
    for (const e of ents) {
      if (++seen > WALK_CAP) return true;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (walk(p)) return true; continue; }
      if (!e.isFile()) continue;
      try { const x = fs.statSync(p); if (x.dev === st.dev && x.ino === st.ino) found++; } catch {}
    }
    return false;
  };
  // By real path, once each: a folder symlinked to the other would count a link twice.
  for (const r of new Set(['files', 'research'].map((s) => real(path.join(dir, s))))) if (walk(r)) return true;
  return found < st.nlink;
}
function hardLinked(file, dir) {
  let st; try { st = fs.statSync(file); if (!st.isFile() || st.nlink < 2) return false; } catch { return false; }
  if (!(dir && ['files', 'research'].some((s) => within(folded(file), folded(path.join(dir, s)))))) return true;
  return linksOutside(st, dir);
}

function dataRefusal(file, dir, config) {
  const f = folded(file);
  if (config && (f === folded(config) || sameFile(file, config))) return 'room.json stays off the screen';
  const d = dir ? folded(dir) : '', rel = d && within(f, d) ? f.slice(d.length).replace(/^[\\/]+/, '') : null;
  if (rel !== null && (rel === '' || rel === 'backups' || rel.startsWith(`backups${path.sep}`) || !rel.includes(path.sep)))
    return 'The data folder\'s own files stay off the screen';
  return hardLinked(file, dir) ? HARD : '';
}

// Someone signed in with their own passcode, not the owner: they read and talk. One gate ahead of every route, so a new
// route is closed to them until it is listed here.
const notOwner = (person) => !!person && person !== 'owner';
const PERSON_NO = { status: 403, error: "You can read and talk here. Everything else is the owner's" };
const PERSON_ROUTES = [/^\/api\/squiggles\/[^/]+\/send$/, /^\/api\/chat\/(post|list)$/, /^\/api\/react$/, /^\/api\/passcode$/];
export const personRefusal = ({ method = 'GET', path, person = '' }) =>
  (!notOwner(person) || method === 'GET' || method === 'HEAD' || PERSON_ROUTES.some((re) => re.test(path)) ? null : PERSON_NO);
// On /api/passcode they sign in and out; the passcodes are the owner's.
export const personOpRefusal = ({ op, person = '' }) => (!notOwner(person) || !op || ['status', 'unlock', 'lock'].includes(op) ? null : PERSON_NO);
// Signed in as someone no longer in the room: the session is over. `page`: the lock screen still loads.
export function goneRefusal({ path, person = '', people = [] }) {
  if (!person || people.some((h) => h.id === person)) return null;
  return path === '/' || path.startsWith('/ui/') || path === '/api/passcode' ? { page: true } : { status: 401, error: 'locked' };
}
// A person's passcode makes whoever holds it that person, so only the owner's page sets one.
export const PERSON_CODE_OPS = ['person-set', 'person-remove'];
export function personCodeRefusal({ caller = '', page = false }) {
  if (caller) return { status: 403, error: "Only the owner sets a person's passcode" };
  return page ? null : { status: 403, error: "Set a person's passcode in the browser: Settings, Security" };
}

// `person` is whose own passcode opened the page: they are always that person, whatever name the request gives.
export function sender({ caller = '', page = false, human, person = '', people = [] } = {}) {
  if (caller) return { from: caller };
  if (!page) return { from: 'terminal' };
  const id = person || human;
  if (people.some((h) => h.id === id)) return { from: 'owner', human: id };
  return { from: person ? 'terminal' : 'owner' };
}

// Who a sign-off is from: what sender found, never the name in the request. Nobody outside a squiggle's turn signs as one,
// the lead included, nor does a person whose id is a squiggle's.
export function shipBy({ from, human, claimed = '', squiggle = () => false }) {
  if (from !== 'owner' && from !== 'terminal') return { by: from };
  const as = [claimed, human].find((x) => x && squiggle(x));
  if (as) return { status: 403, error: `A sign-off as ${as} has to come from that squiggle's own turn` };
  return { by: human || from };
}

// Who asked for this turn. A squiggle can't ask itself and an unknown caller can't ask at all: askers lift the Low trust
// refusal and allow charter edits. A relayed @mention names its own asker.
export const askerOf = (from, human, id) => (['harness', 'terminal', 'mention', id].includes(from) ? '' : from === 'owner' ? human || 'owner' : from);

// --asked is a claim in the request body. On a Low trust squiggle it counts only for an ask the server saw: this turn, or in the last week.
const ASK_TTL = 7 * 864e5;
export function askSeen({ claim, turn = [], seen = {}, leadId = '', peers = [], now = Date.now() }) {
  const who = String(claim).trim().toLowerCase(), id = who === 'lead' ? leadId : who;
  if (id !== leadId && peers.includes(id)) return false; // a person's ask or the lead's: a peer's doesn't count
  return turn.includes(id) || now - (seen[id] || 0) < ASK_TTL;
}

// The writes that make or relabel a note. A Low trust turn gets none of them, bar splitting a note marked for it (add is askSeen's).
// A detached child looks like the owner's terminal, so while any squiggle is Low, those two need the code. With none, a terminal needs nothing.
export const writesNote = (b) => ['add', 'split', 'accept'].includes(b.op) || (b.op === 'edit' && ['title', 'asked', 'split'].some((k) => b[k] !== undefined));
// watch: the request's process chain runs through a watch whose owner isn't Low. Its command is one the user approved;
// it files plain alert notes, nothing else: no asked label, status, split or parent.
const watchAlert = (b) => b.op === 'add' && ['serious', 'normal'].includes(b.alert) && ['asked', 'status', 'split', 'parent'].every((k) => b[k] === undefined);
export function noteRefusal({ b, caller = '', low = false, lowInRoom = false, page = false, marked = false, passcode = true, watch = false }) {
  if (!writesNote(b)) return null;
  if (!caller) return page || !lowInRoom || (watch && watchAlert(b)) ? null : passcode ? UNLOCK : NOCODE;
  if (!low || b.op === 'add' || (b.op === 'split' && marked)) return null;
  return { status: 403, error: 'Low trust: suggest it instead, the owner or the lead files it' };
}

// The owner's or the lead's to do: not a plain squiggle, a terminal or a detached process.
function controlRefusal({ what, caller = '', lead = false, page = false, passcode = true }) {
  if (caller && !lead) return { status: 403, error: `Only the owner and the lead ${what}` };
  return caller || page ? null : passcode ? UNLOCK : NOCODE;
}

// Peering opens a line to another room.
export const peersRefusal = (who) => controlRefusal({ ...who, what: 'change peers' });
// Machines run this room's squiggles on another Mac.
export const machinesRefusal = (who) => controlRefusal({ ...who, what: 'change machines' });
// Goals set what the board serves and which work is gated before merge.
export const goalsRefusal = (who) => controlRefusal({ ...who, what: 'change goals' });

// A squiggle may stop or clear itself. Stopping, clearing or removing another, or removing itself, is the owner's or the lead's.
export function squiggleRefusal({ id, action, ...who }) {
  if (who.caller === id && action !== 'remove') return null;
  return controlRefusal({ ...who, what: `${action} another squiggle` });
}

// The label a squiggle reads. People and the lead keep theirs; anyone else is named first, so a message can't open "From <a person>:".
export function labelled(text, { from, who, leadId, name }) {
  if (who) return `From ${who}: ${text}`;
  return !name || from === leadId ? text : `Sent by ${name}, not a person: ${text}`;
}

const LIVE_NO = { status: 403, error: 'live Mac windows can show private data: Claude squiggles only' };
// Frame and live GETs. Pages and the owner pass; a squiggle caller must be Claude, whoever's screen it is.
export const liveViewRefusal = ({ caller = '', claude = false }) => caller && !claude ? LIVE_NO : null;
// The screen reader (window list and captures) runs for callers on this Mac only, never a remote or tunnelled caller,
// and a squiggle caller must be Claude.
export const readerRefusal = ({ local = false, remote = false, caller = '', claude = false }) =>
  !local || remote ? { status: 403, error: 'the screen reader runs for this Mac only' } : caller && !claude ? LIVE_NO : null;

// file is resolved. Everyone gets the fence and the credentials list: the page never pins a file and a shared session has no reason to read the fenced folders.
// The private-data fence binds non-Claude squiggles, so only a Claude squiggle passes it, as with its own Read tool.
// ownerClaude: the squiggle whose screen it is runs on Claude (fails closed when unset).
export function screenRefusal({ id, kind, file, caller = '', lead = false, claude = false, ownerClaude = false, config = '' }, { cwd, home, dir } = {}) {
  if (caller && !lead && caller !== id) return { status: 403, error: `${caller} can only use its own screen` };
  // A live window can show anything on this Mac, private data included, so only Claude squiggles (and the owner) start one,
  // and only on a Claude squiggle's screen: its owner reads the frames and a pin sends one into its chat.
  if (kind === 'live') return (caller && !claude) || !ownerClaude ? LIVE_NO : null;
  if (kind !== 'file') return null;
  const data = dataRefusal(file, dir, config);
  if (data) return { status: 403, error: data };
  const why = pathReason(file, cwd, home) || secretReason(file, cwd, home) || (caller && !lead ? peerReason('read', { path: file }, { self: caller, cwd, home, root: dir }) : '') || (caller && claude ? '' : privateCheck('read', { file_path: file }, cwd, home, dir));
  return why ? { status: 403, error: why } : null;
}

// A squiggle marked private: its transcript and journal are closed to its peers. Itself, the lead, pages and the terminal read them.
// Whose a streamed event is: a room event about a chat (a reaction) is that chat's.
export const eventOwner = (id, ev) => (id === '*room' && ev?.chat ? String(ev.chat) : id);

export function peerRefusal({ owner, closed = false, caller = '', lead = false }) {
  return closed && caller && caller !== owner && !lead ? { status: 403, error: `${owner}'s transcript and journal are closed to other squiggles: ask the lead` } : null;
}

export function humansRefusal({ id, caller = '', lead = false, page = false, passcode = true }) {
  if (caller && !lead) return { status: 403, error: 'Only the owner and the lead edit the people in the room' };
  if (caller && id === 'owner') return { status: 403, error: 'Only the owner edits the owner' };
  return caller || page ? null : passcode ? UNLOCK : NOCODE;
}

// Push to GitHub (push.mjs): any squiggle pushes its own work; the page or an unlocked terminal as the owner.
export function pushRefusal({ caller = '', page = false, passcode = true }) {
  return caller || page ? null : passcode ? UNLOCK : NOCODE;
}

// Reload stays open: it asks first on a page in use, and any squiggle building the UI needs it.
export function roomRefusal({ action, caller = '', lead = false, page = false, passcode = true }) {
  if (action === 'reload') return null;
  if (caller && !lead) return { status: 403, error: 'Only the owner and the lead change the room' };
  return caller || page ? null : passcode ? UNLOCK : NOCODE;
}
