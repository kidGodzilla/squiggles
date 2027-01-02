
// Squiggles: a room of squiggles. Each squiggle is a standing role with a charter and a journal,
// run as a long-lived `claude -p` stream-json process. The lead is the only one the user talks to.
import { afterCursorExit, cursorStderr } from './cursor/stderr.mjs';
import { worktreeRoots } from './codex/worktree-roots.mjs';
import { authFailed, RETRY_TEXT, retryable, retryState, nextRetry, turnFails, turnStarts, turnWorks } from './retry.mjs';
import { dreamDue, dreamPrompt } from './dream.mjs';
import { ideasDue, ideasBrief } from './ideas.mjs';
import { resolveBin, guardSpawn, lowBin } from './bins.mjs';
import { plistChanged, reloadItem } from './login-item.mjs';
import http from 'node:http';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { slowSync, timed, takeHeld, countSpawns, otherClock } from './slow.mjs';
import { snapshot as dirtySnapshot, installHook, noteWrite, bashStart, bashEnd } from './commit-guard.mjs';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { makeFeed, sendJson, zips } from './board-feed.mjs';
import { createBoard, ownIdeas, plainAsk, ASK_WORDS, blockedReport, namesUser, realRepo, WT } from './board.mjs';
import { blockedAsk, blockedOn, forReview, REPEAT_MS, toldAlready } from './blocked.mjs';
import { createReactions, findMessage, packNames } from './reactions.mjs';
import { createFiles } from './files.mjs';
import { holdGate } from './hold.mjs';
import { pinsLine } from './pins.mjs';
import { createAsks, runAsk } from './asks.mjs';
import { maskText, maskCut, maskEvent } from './secrets.mjs';
import { createPicks } from './picks.mjs';
import { needsList, alertWake, stepDone, rewriteBrief, triedGap, leadList } from './needs.mjs';
import { stuckList, stuckBrief } from './stuck.mjs';
import { createAttach, isImage } from './attach.mjs';
import { reportHoldMs, reportsText, reportLines, away } from './focus.mjs';
import { quietSig, skipWake, alwaysWakes, ownEnd } from './quiet.mjs';
import { BEAT_TEXT, autoWakeEnabled, beatDue, keepGoing, nextText } from './next.mjs';
import { compactAtEnd, ctxOf, COMPACT_PROMPT } from './compact.mjs';
import { HOME_FENCE } from './fence.mjs';
import { codexSandboxArgs, gitCommon, hasProfiles, lockedPaths, profileProblem, sandboxed, secretPaths, squiggleLocks, threadSandbox } from './sandbox.mjs';
import { sender, personRefusal, personOpRefusal, goneRefusal, PERSON_CODE_OPS, personCodeRefusal, shipBy, askerOf, askSeen, writesNote, noteRefusal, labelled, screenRefusal, liveViewRefusal, readerRefusal, humansRefusal, roomRefusal, peersRefusal, machinesRefusal, goalsRefusal, squiggleRefusal, peerRefusal, eventOwner, pushRefusal } from './gates.mjs';
import { createUploads } from './uploads.mjs';
import { MAIN, createPush, jsonlLog, Refused as PushRefused } from './push.mjs';
import { wantsPrecheck, precheckPrompt, runPrecheck, PRECHECK_MODEL } from './precheck.mjs';
import { burns, burnDue, BURN_TEXT } from './burn.mjs';
import * as midturn from './midturn.mjs';
import { createWaits, bgStarted, bgEnded, ownRuns, waitingOn } from './waits.mjs';
import { createWatches } from './watches.mjs';
import { createAwake } from './awake.mjs';
import { mimeFor } from './mime.mjs';
import { shot, ShotRefused } from './shot.mjs';
import { trustLevel, trustOf, trustRules, updateRefusal, createRefusal, squiggleSlug, quitRefusal, slotsRefusal, shareRefusal, unshareRefusal, fileRmRefusal, fileBy, charterDiff, charterEdit, charterStart } from './trust.mjs';
import { KEYS, DEFAULT_SLOTS, slotKey, rankOf, limitOf, enqueue, drain, leave, checkSlots } from './slots.mjs';
import { dropStale } from './stale.mjs';
import { createLedger } from './cost.mjs';
import { collectProviderUsage } from './provider-usage.mjs';
import { usage as usageReport } from './usage.mjs';
import { load as ownerLoad } from './load.mjs';
import { modelFor as pickModel, DEFAULT_MODELS, EFFORTS, checkModelEffort } from './models.mjs';
import { fenced as cursorFenced, HOOKS as CURSOR_HOOKS } from './cursor/install.mjs';
import { createMeetings, local, markPast, meetingNotes, parseWhen } from './meetings.mjs';
import { createInbox } from './inbox.mjs';
import { createHumans } from './humans.mjs';
import { createChatLists, seedList, shapeFor, LIST_OPS } from './chat-lists.mjs';
import { channels as chatChannels, browse as chatBrowse, streamFor as chatStream, route as chatRoute, channelId as chatId, recent as chatRecent, personDm } from './chat.mjs';
import { ask, askCodex, CLIS, sense, startWith, nothingReady } from './providers.mjs';
import { dataDir, loadConfig, saveConfig, providerFor, tempWorkspace, CODEX_MODELS } from './config.mjs';
import { migrate } from './migrate.mjs';
import { createChatRooms } from './chat-rooms.mjs';
import { createChatPeople } from './chat-people.mjs';
import { createAudience, createHelpers, union } from './audience.mjs';
import { createSchedule, wakeToken, stampWake, parseWakes, wakeDue } from './schedule.mjs';
import { makeGuard, tailnetName } from './guard.mjs';
import { makePasscode, publicVia } from './passcode.mjs';
import { createTunnel, killStale, MIN_CODE } from './tunnel.mjs';
import { createPeers, fence, checkName } from './peers.mjs';
import { bundleOf, pullBranch } from './branches.mjs';
import { createMachines, callerAddr, parseWhois, hubRoute, forwardedSquiggle, hostOnly, HUB_TAG, MIRROR_KEEP, EVENT_MAX } from './machines.mjs';
import { callerChain, browserCaller } from './caller.mjs';
import * as codexHook from './codex/guard.mjs';
import { museHooks } from './muse/hooks.mjs';
import { withHook as claudeFence } from './claude/guard.mjs';
import { parseMcp, knownServers, mcpLaunch } from './mcp.mjs';
import { toolsFor } from './tools.mjs';
import { codeStamp, codeChanged } from './codestamp.mjs';
import { annotate, pruneScreens } from './annotate.mjs';
import { screenReader, readerArgs } from './screen-reader.mjs';
import { liveFeed, LIVE_MAX } from './live.mjs';

const home = (p) => String(p || '').replace(/^~(?=\/|$)/, os.homedir());
// Code (ROOT) is written by git only; the room lives in DATA. See docs/upgrading.md.
const ROOT = path.dirname(new URL(import.meta.url).pathname);
const DATA = dataDir();
const usageCache = {};
let providerUsageCache;
function providerReadings() {
  if (!providerUsageCache || Date.now() - providerUsageCache.at >= 60e3) {
    providerUsageCache = { at: Date.now(), value: collectProviderUsage({
      codex: codexBin(), muse: process.env.MUSE_BIN || 'muse', google: process.env.AGY_BIN || 'agy',
    }) };
  }
  return providerUsageCache.value;
}
try { const m = await migrate(DATA); if (m) console.log(`Migrated data schema ${m.from} to ${m.to}; backup in ${m.backup}`); } catch (e) { console.error(e.message); process.exit(1); }
const CONFIG = loadConfig(DATA);
const PORT = CONFIG.port;
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const USER = CONFIG.userName || 'the user', User = CONFIG.userName || 'The user';
const SQ = path.join(DATA, 'squiggles');
const RUNS = path.join(DATA, 'runs');
const loadCache = {};
const MEDIA = path.join(RUNS, 'media');
const FILES = path.join(DATA, 'files'); // shared drop folder; chat images land here
const STATE = path.join(RUNS, 'state.json');
const TTS_DIR = path.join(RUNS, 'tts');
for (const d of [SQ, RUNS, MEDIA, TTS_DIR]) fs.mkdirSync(d, { recursive: true });
// Speech unused for a week goes, at start and every 6 hours.
const pruneTts = () => { const r = pruneSpeech(TTS_DIR); if (r.files) console.log(`voice cache: pruned ${r.files} files, ${Math.round(r.bytes / 1048576)}M`); };
setTimeout(pruneTts, 30e3).unref(); setInterval(pruneTts, 6 * 36e5).unref();
// Window captures and ringed copies in runs/screens go after 24 h, checked at start and hourly.
const pruneShots = () => { const n = pruneScreens(path.join(RUNS, 'screens')); if (n) console.log(`screens: pruned ${n} captures over 24 h old`); };
setTimeout(pruneShots, 30e3).unref(); setInterval(pruneShots, 36e5).unref();
// Run by the login item? Squiggles inherit XPC_SERVICE_NAME, so a server they start must also not be launchd's child.
const LAUNCHD = process.env.XPC_SERVICE_NAME === 'local.squiggles.server' && process.ppid === 1;
// Every exit says why in runs/shutdowns.log. Signals can't name their sender, so the parent is logged with it.
const SHUTDOWNS = path.join(RUNS, 'shutdowns.log');
let exitCause = '';
function logExit(cause) {
  if (exitCause) return; exitCause = cause;
  try { fs.appendFileSync(SHUTDOWNS, `${new Date().toISOString()} pid ${process.pid} ${LAUNCHD ? 'login item' : `hand start, parent ${process.ppid}`}: ${cause}\n`); } catch {}
}
process.on('exit', (code) => logExit(`exit ${code}, cause not recorded`));
process.on('uncaughtException', (e) => { logExit(`crash: ${String(e?.stack || e).split('\n').slice(0, 3).join(' | ')}`); console.error(e); process.exit(1); });
// After Quit (runs/quit), the login item doesn't bring the server back; Squiggles.app deletes the file, or a hand start does.
if (fs.existsSync(path.join(RUNS, 'quit'))) {
  if (LAUNCHD) { logExit('quit file present at start, login item unloaded'); try { execFileSync('launchctl', ['bootout', `gui/${process.getuid()}/local.squiggles.server`]); } catch {} process.exit(0); }
  fs.rmSync(path.join(RUNS, 'quit'), { force: true });
}

const kokoro = createRequire(import.meta.url)('./voice/kokoro.cjs');
import { pruneSpeech, used } from './voice/cache.mjs';
const now = () => new Date().toISOString();
const readText = (f, d = '') => { try { return fs.readFileSync(f, 'utf8'); } catch { return d; } };

// ---------- squiggles on disk ----------
const sqDir = (id) => path.join(SQ, id);
// squiggle.json is edited outside the server too; a read caught mid-write falls back to the last good copy,
// so a squiggle never drops out of the list. Removal moves the directory, which drops it for real.
const lastMeta = new Map();
function loadSquiggle(id) {
  let meta = null;
  try { meta = JSON.parse(readText(path.join(sqDir(id), 'squiggle.json'), 'null')); } catch {}
  if (meta) lastMeta.set(id, meta); else if (fs.existsSync(sqDir(id))) meta = lastMeta.get(id) || null;
  return meta && { ...meta, id };
}
function listSquiggles() {
  return fs.readdirSync(SQ).filter((d) => fs.existsSync(path.join(SQ, d, 'squiggle.json')) || lastMeta.has(d)).map(loadSquiggle).filter(Boolean);
}
function saveSquiggle(s) {
  const { id, ...meta } = s;
  fs.mkdirSync(sqDir(id), { recursive: true });
  fs.writeFileSync(path.join(sqDir(id), 'squiggle.json'), JSON.stringify(meta, null, 2) + '\n');
}
const ROOMCFG = path.join(DATA, 'room.json');
const reactions = createReactions(path.join(RUNS, 'reactions.json'));
// App icons follow the lead's look: redraw them into <data>/icons a moment after its look or the room's characters change. Test workspaces keep the shipped icons: drawing starts Chrome.
const ICONS = path.join(DATA, 'icons'), ICON_FILES = ['icon-180.png', 'icon-192.png', 'icon-512.png', 'favicon-64.png', 'logo-64.png'];
let iconTimer; const drawIcons = () => { if (tempWorkspace(DATA)) return; clearTimeout(iconTimer); iconTimer = setTimeout(() => { const c = spawn(path.join(ROOT, 'bin', 'render-icons.sh'), [], { stdio: 'ignore', detached: true, env: { ...process.env, SQUIGGLES_HOME: DATA } }); c.on('error', () => {}); c.unref(); }, 3000); };
if (!fs.existsSync(ICONS)) drawIcons(); // a workspace older than these icons draws its own lead once
const roomCfg = () => { try { return JSON.parse(fs.readFileSync(ROOMCFG, 'utf8')); } catch { return {}; } };
// Team defaults: model, effort and cadence a new squiggle starts with; room.json `defaults`, set from Settings or `defaults`.
const DEFAULT_OPTS = { get model() { return [...DEFAULT_MODELS, ...extraModels()]; }, effort: EFFORTS };
const teamDefaults = () => ({ model: '', effort: '', every: 60, ...(roomCfg().defaults || {}) });
function setDefaults(b) {
  const d = teamDefaults(), bad = Object.keys(b).filter((k) => !['model', 'effort', 'every'].includes(k));
  if (bad.length) throw new Error(`defaults: model, effort or every (not ${bad.join(', ')})`);
  for (const k of ['model', 'effort']) if (b[k] != null) { const v = String(b[k]); if (!DEFAULT_OPTS[k].includes(v)) throw new Error(`${k}: one of ${DEFAULT_OPTS[k].map((x) => x || 'default').join(', ')}`); d[k] = v; }
  if (b.every != null) { const v = b.every === '' ? NaN : Number(b.every); if (!Number.isInteger(v) || v < 0) throw new Error('every: whole minutes, 0 = only when asked'); d.every = v; }
  fs.writeFileSync(ROOMCFG, JSON.stringify({ ...roomCfg(), defaults: d }, null, 2) + '\n'); return d;
}
function createSquiggle({ id, name, role, cwd, charter, every, permissionMode = 'auto', model }) {
  id = squiggleSlug({ id, name });
  if (!id || fs.existsSync(sqDir(id))) throw new Error('name taken or empty');
  if (humans.all().some((h) => h.id === id)) throw new Error(`${id} is a person's id here: pick another name or id`);
  checkModelEffort({ model }, extraModels()); const d = teamDefaults();
  saveSquiggle({ id, name, role, cwd: cwd || '~', every: every == null || every === '' ? d.every : Number(every) || 0, permissionMode, model: model || d.model || undefined, effort: d.effort || undefined, paused: false, created: now() });
  const text = (charter || role || '').trim() + '\n';
  fs.writeFileSync(path.join(sqDir(id), 'charter.md'), text); R(id).charterAt = text; saveState();
  fs.writeFileSync(path.join(sqDir(id), 'journal.md'), `# ${name} journal\n`);
  return loadSquiggle(id);
}

// ---------- runtime state ----------
// id -> { status, sessionId, lastWake, lastEnd, note, proc }
const rt = new Map();
// One caffeinate while any turn or watch runs; sleeps that still get past it go to runs/awake.jsonl.
const nightHold = createAwake({ log: path.join(RUNS, 'awake.jsonl') });
let watchesRunning = 0;
const holdAwake = () => nightHold.set(watchesRunning > 0 || [...rt.values()].some((r) => r.status === 'working'));
setInterval(holdAwake, 60000).unref(); // also notes a sleep during a long turn
const persisted = JSON.parse(readText(STATE, '{}'));
const R = (id) => {
  // A turn saved as working died with the old server. Only on load: mid-send a Codex turn is working before r.proc exists.
  if (!rt.has(id)) { const p = { status: 'idle', ...(persisted[id] || {}), proc: null }; if (p.status === 'working') p.status = 'idle'; rt.set(id, p); }
  return rt.get(id);
};
function saveState() {
  const out = {};
  for (const [id, { proc, caff, cx, cxThread, cxLast, sig, subs, bg, bgP, bgUse, mid, held, heldT, prechecking, ...r }] of rt) out[id] = r;
  // Every '*' key is server state; a fixed list dropped '*alerted'.
  for (const k of Object.keys(persisted)) if (k[0] === '*' && persisted[k]) out[k] = persisted[k];
  fs.writeFileSync(STATE, JSON.stringify(out, null, 2));
}

// ---------- events ----------
const clients = new Set();
// `stored` is what goes in runs/<id>.jsonl when it shouldn't be the whole event (screen content).
// priv (audience.mjs): the private channels this came from. What a turn says takes the turn's unless the caller names its own.
function emit(id, ev, stored) {
  const { priv = R(id).priv, ...own } = ev, from = priv?.length ? { priv } : {};
  ev = maskEvent({ ts: Date.now(), ...own, ...from }); if (stored) stored = maskEvent({ ...stored, ...from }); // no password is saved or streamed
  // The step a squiggle is on, for the mid-turn ack. A private helper's step isn't the running turn's.
  const mine = (ev.priv || []).every((c) => (R(id).priv || []).includes(c));
  if (mine && ev.k === 'tool') R(id).step = { what: ev.note || ev.name, at: ev.ts }; else if (mine && ev.k === 'out' && R(id).step) R(id).step = null;
  fs.appendFileSync(path.join(RUNS, `${id}.jsonl`), JSON.stringify(stored ? { ts: ev.ts, ...stored } : ev) + '\n');
  const line = (e) => `data: ${JSON.stringify({ id, ev: e })}\n\n`, all = ev.priv ? '' : line(ev);
  for (const res of clients) { const e = all || shownTo(id, ev, res.who); if (e) res.write(all || line(e)); }
  if (ev.k !== 'screen' && audience.open(ev.priv, 'owner')) pushState(true); // joined to a hub: it mirrors the owner's chat (private-channel lines and other people's 1:1s stay here)
}
// Push to GitHub: the fence refuses git push, so squiggles push through here (push.mjs). Every attempt: runs/pushes.jsonl.
const pusher = createPush({ data: DATA, log: jsonlLog(path.join(RUNS, 'pushes.jsonl')), goals: () => board.goals() });
const boardChanged = () => {
  const line = `data: ${JSON.stringify({ id: '*board', ev: { k: 'board' } })}\n\n`;
  for (const res of clients) res.write(line);
};
// With `uploads on`, a merge uploads its repo's main in the background, so Merge answers at once. A failure stays in runs/uploads.json.
const uploads = createUploads({ file: path.join(RUNS, 'uploads.json'), ...pusher, onChange: boardChanged });
async function mergeAndUpload(id, by, gated) {
  const up = (l) => roomCfg().uploads !== 'on' ? [] : l.filter((d) => d.repo && MAIN.test(d.base || '')).map((d) => { uploads.start({ repo: d.repo, base: d.base, by, gated }).catch((e) => console.error('upload', d.repo, e.message)); return { repo: d.repo, base: d.base }; });
  try { const r = await board.merge(id, by); return { ...r, uploading: up(r.merged?.length ? r.merged : [r]) }; } // already on main: that main still goes up
  catch (e) { up(e.merged || []); throw e; }
}
// What only the owner does goes past the lead first: asks to run and their steps. The caller is this server's own finding, never the body's.
const leadNow = () => listSquiggles().find((x) => x.lead)?.id || '';
const squiggleNamed = (w, namesOnly) => { // a squiggle, or the user ('owner', 'me' or their name)
  const k = String(w || '').toLowerCase(); if (['owner', 'me', 'user', String(CONFIG.userName || '').toLowerCase()].includes(k)) return 'owner';
  return listSquiggles().find((x) => (!namesOnly && x.id === k) || String(x.name || '').toLowerCase() === k)?.id || null;
};
// free: the lead, the owner's unlocked page, or anyone outside a squiggle while the room has no passcode.
const leadGate = async (req) => {
  const by = await callerSquiggle(req), lead = leadNow();
  if (by) return { by, free: by === lead || !lead };
  if (!roomCfg().passcode?.hash) return { by, free: true };
  try { return { by, free: !!pass.session(req) }; } catch { return { by, free: false }; }
};
const tellLead = (by, kind, text) => { inbox.push(`[${loadSquiggle(by)?.name || by || 'Someone'} · ${kind}] ${text}`); flushInbox(); };
const tellSquiggle = (id, text) => { const s = id && loadSquiggle(id); if (s && !s.paused) try { send(id, text, 'harness'); } catch (e) { console.error('tell', id, e.message); } };
const board = createBoard(DATA, boardChanged, { leadFirst: () => !!leadNow(), userName: CONFIG.userName, onConflict: ({ id, owner, title, note }) => { // the owner hears at once (a wake, or a message if it's mid-turn)
  const s = owner && loadSquiggle(owner); if (!s || s.paused) return;
  send(owner, `The merge listing sent ${id} "${String(title).slice(0, 80)}" back to doing: ${note}. If you're idle, fix it now, journal it and end with a status line.`, 'harness');
}, whoIs: squiggleNamed, onSteps: ({ id, title, list, who, untagged, steps }) => { // tagged steps go to their squiggle, not the user
  const s = loadSquiggle(who); if (!s || s.paused) return;
  const when = list === 'needs' ? `before ${USER} merges it` : 'now that it is merged', l = steps.map((x) => `${x.n}. ${x.t}`).join('\n');
  send(who, untagged
    ? `${id} "${String(title).slice(0, 80)}" has merge steps with no owner:\n${l}\nTag each: task ${list} ${id} tag <n> <squiggle or owner>.`
    : `${id} "${String(title).slice(0, 80)}" has a step for you ${when}:\n${l}\nDo it, then task ${list} ${id} done <n>. It shows in the Review tab until then. Journal it and end with a status line.`, 'harness');
} });
const feed = makeFeed({ goals: board.goals, view: board.view });
const meetings = createMeetings(DATA, () => {
  const line = `data: ${JSON.stringify({ id: '*board', ev: { k: 'meetings' } })}\n\n`;
  for (const res of clients) res.write(line);
}, { isSquiggle: (id) => !!loadSquiggle(id) });
const humans = createHumans(DATA, () => {
  const line = `data: ${JSON.stringify({ id: '*board', ev: { k: 'humans' } })}\n\n`;
  for (const res of clients) res.write(line);
}, { ownerName: CONFIG.userName || 'You', taken: (id) => !!loadSquiggle(id) || chatPeople.has(id) }); // a removed person's thread never goes to a new one
const tilde = (v) => path.resolve(String(v).replace(/^~(?=\/|$)/, os.homedir()));
const asks = createAsks({ file: path.join(RUNS, 'asks.json'), log: path.join(RUNS, 'asks.log') });
const picks = createPicks({ file: path.join(RUNS, 'picks.json') });
const waits = createWaits({ file: path.join(RUNS, 'waits.json') });
const watches = createWatches({ file: path.join(RUNS, 'watches.json'), outDir: (o) => path.join(SQ, o, 'state') });
// Lead lines pointing the user at an ask that already ran or a Merge no longer in review are dropped; kept in a log event.
const ledger = createLedger(path.join(RUNS, 'cost.jsonl'));
const unstale = (id, text) => {
  let all = [], ts = [];
  try { all = asks.list({ all: true }); } catch {} try { ts = board.view(); } catch {}
  const r = dropStale(text, { ask: (a) => all.find((x) => x.id === a)?.status, task: (t) => ts.find((x) => x.id === t)?.status });
  if (r.dropped.length) emit(id, { k: 'log', text: `Stale line dropped: ${r.dropped.join(' | ')}` });
  return r.text;
};
const files = createFiles({ root: DATA, extra: Object.fromEntries(Object.entries(CONFIG.fileSources || {}).map(([k, v]) => [k, tilde(v)])), tasks: () => { try { return board.view(); } catch { return []; } } });
// Each person's Chat sidebar: first read seeds from their last 14 days of posts.
const chatLists = createChatLists(DATA, (h) => seedList(h, { squiggles: listSquiggles().map((x) => ({ id: x.id, lead: !!x.lead, paused: !!x.paused })), events: (id) => tailEvents(id, 5000).filter((e) => audience.open(e.priv, h)) }));
const chatRooms = createChatRooms(DATA); // channels people make
const audience = createAudience(chatRooms, { isSquiggle: (id) => lastMeta.has(id) }); // who may read a private channel's turns, or a person's 1:1
const chatPeople = createChatPeople(DATA); // messages between two people
function chatListsChanged() { const line = `data: ${JSON.stringify({ id: '*board', ev: { k: 'chatlists' } })}\n\n`; for (const res of clients) res.write(line); }
// Awake squiggles: while one with awake: true is working, caffeinate keeps the display on and the Mac from idle sleep or locking.
// -w ties it to this server, so a crash can't leave the Mac awake for good.
function keepAwake(id, on) {
  const r = R(id);
  if (on && !r.caff) { const c = r.caff = spawn('caffeinate', ['-dimsu', '-w', String(process.pid)], { stdio: 'ignore' }); c.on('exit', () => { if (r.caff === c) r.caff = null; }); }
  if (!on && r.caff) { r.caff.kill(); r.caff = null; }
}
// A background run started in a private turn reports into a later one: from then on that turn is private too.
function fromRun(r, priv) { if (priv?.length) r.priv = union(r.priv, priv); }
function setStatus(id, status, note, proactive) {
  const r = R(id);
  keepAwake(id, status === 'working' && !!loadSquiggle(id)?.awake);
  r.status = status; if (status !== 'working') r.step = null;
  holdAwake();
  if (note !== undefined) { r.note = maskText(note); if (note && r.priv?.length) r.notePriv = r.priv; else delete r.notePriv; }
  if (proactive?.length) r.proactive = proactive; else delete r.proactive;
  saveState();
  emit(id, { k: 'state', status, note: r.note || '', ...(r.proactive && { proactive: r.proactive }), priv: union(r.priv, r.notePriv) });
  pushState(true);
  if (status !== 'working' && r.after?.length) setTimeout(() => drainAfter(id), 0); // what waited for this turn to end
}
const ownTasks = (id, since) => { try { return ownIdeas(board.view(), id, since); } catch { return []; } }; // Proactive

// Subagents (t4): live while a squiggle's Agent call runs; the page shows each as a temporary tile.
function subStart(id, ev, priv) {
  const r = R(id), sub = (r.subs ||= {})[ev.task_id] = { desc: maskText(ev.description || ''), type: ev.subagent_type || '', at: Date.now(), ...(priv.length && { priv }) };
  emit(id, { k: 'sub', task: ev.task_id, ...sub, priv });
}
function subEnd(id, task, status) {
  const r = R(id);
  const sub = r.subs?.[task]; if (!sub) return;
  delete r.subs[task]; fromRun(r, sub.priv);
  emit(id, { k: 'sub', task, end: status || 'completed', ...(sub.priv && { priv: sub.priv }) });
}

const kindOf = (name) => ({ Bash: 'cmd', Read: 'read', Edit: 'edit', MultiEdit: 'edit', Write: 'write', Grep: 'search', Glob: 'search', TodoWrite: 'todo', WebFetch: 'web', WebSearch: 'web' })[name] || 'tool';
function toolEvent(c) {
  const i = c.input || {}, k = kindOf(c.name);
  const ev = { k: 'tool', tid: c.id, name: c.name, kind: k };
  if (k === 'cmd') Object.assign(ev, { text: i.command, note: i.description });
  else if (k === 'read' || k === 'write' || k === 'edit') Object.assign(ev, { file: i.file_path, old: i.old_string ?? i.edits?.[0]?.old_string, new: i.new_string ?? i.edits?.[0]?.new_string, text: i.content });
  else if (k === 'todo') ev.items = (i.todos || []).map((t) => ({ s: t.status, c: t.content }));
  else ev.arg = maskCut(JSON.stringify(i), 300);
  for (const f of ['text', 'old', 'new']) if (typeof ev[f] === 'string') ev[f] = maskCut(ev[f], 4000);
  return ev;
}
function resultEvent(c) {
  const parts = Array.isArray(c.content) ? c.content : [{ type: 'text', text: String(c.content ?? '') }];
  const imgs = [];
  for (const p of parts) {
    if (p.type !== 'image' || !p.source?.data) continue;
    const f = `${c.tool_use_id}-${imgs.length}.png`;
    fs.writeFileSync(path.join(MEDIA, f), Buffer.from(p.source.data, 'base64'));
    imgs.push(`/media/${f}`);
  }
  const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  return { k: 'out', tid: c.tool_use_id, text: maskCut(text, 6000), err: !!c.is_error, imgs };
}
const statusLine = (text) => {
  const m = /^\s*(DONE|IDLE|BLOCKED|RETHINK|WAITING):\s*(.*)$/im.exec(text || '');
  return m ? { status: m[1].toLowerCase(), note: m[2].trim() } : null;
};

// ---------- processes ----------
const TEAM = () => listSquiggles().map((s) => `- ${s.id}: ${s.name}, ${s.role}`).join('\n');
// Prompt placeholders: {{user}} / {{User}} (config.userName, else "the user"), {{cli}}, {{data}}.
const fillPrompt = (t) => t.replace(/\{\{(user|User|cli|data)\}\}/g, (_, k) => ({
  user: CONFIG.userName || 'the user', User: CONFIG.userName || 'The user', cli: `node ${ROOT}/bin/agents.mjs`, data: DATA,
})[k]);
// Prompt seams: <data>/prompts/<name>.md replaces the shipped one (frozen; upgrade warns), <name>.append.md is added after it.
const prompt = (name) => fillPrompt([readText(path.join(DATA, 'prompts', name)) || readText(path.join(ROOT, 'prompts', name)),
  readText(path.join(DATA, 'prompts', name.replace(/\.md$/, '.append.md')))].filter((t) => t.trim()).join('\n\n'));
function systemPrompt(s) {
  const dir = sqDir(s.id);
  const base = prompt(s.lead ? 'lead.md' : 'squiggle.md').replace('{{trust}}', () => fillPrompt(trustRules(s)));
  return `${base}\n\nYou are ${s.name} (id: ${s.id}). Your role: ${s.role}.\nCharter: ${dir}/charter.md\nJournal: ${dir}/journal.md\nHarness CLI: node ${ROOT}/bin/agents.mjs\nShared files: ${FILES} (${USER}'s drops; \`files [query]\` lists them with the research folders)\n\nThe team:\n${TEAM()}`;
}
// Always pass a model: unset would inherit the CLI default, which may be Fable; squiggles never run on Fable.
// Sonnet is the floor (Haiku has no auto mode); Opus is the default and the ceiling. config.model sets the default.
const modelFor = (s) => pickModel(s, CONFIG.model);
// Settings baked into a process's flags. A change ends the idle process before the next turn; --resume keeps the session.
// The squiggle's settings.json (allow rules) is in it too: an edit relaunches the idle process on its next message. So is the system prompt.
// Every tool call re-reads the whole session, so the compaction point sets the cost per call.
const compactAt = (s) => s.autocompact ?? (s.lead ? 300000 : 120000);
const launchSig = (s) => JSON.stringify([!!s.chrome, modelFor(s), s.permissionMode, compactAt(s), s.maxTurns, s.effort, s.cwd, readText(path.join(sqDir(s.id), 'settings.json'), ''), 'fence:chrome', 'mcp', s.mcp || '', toolsFor(s), systemPrompt(s)]);
// Busy Mac: every squiggle but the lead runs at nice 10 and its builds and tests inherit it, so the lead and the page stay quick.
// Build cap: bin/builds holds xcodebuild and gradle to two at once, and (its node) full test suites and browser runs to two; ./gradlew can't be caught by PATH, so its workers are capped instead.
const BUILDS = path.join(ROOT, 'bin', 'builds');
const buildEnv = () => ({ PATH: `${BUILDS}:${process.env.PATH}`, AGENTS_BUILDS: BUILDS, GRADLE_OPTS: [process.env.GRADLE_OPTS, '-Dorg.gradle.workers.max=2'].filter(Boolean).join(' ') });
// Also guards the spawn: a missing CLI fails that squiggle's turn, not the server.
// `jail` runs the whole CLI under sandbox-exec with the Codex profile's paths: denied the room's key files and
// Claude's Read deny list (`extra`); read-only for the Edit/Write denies and Claude's and Codex's settings and hooks
// (`locked`), every squiggle's config (`others`), the room's code and data; each read now unless given. `own` is its
// own login. A list that can't be read, or a CLI that can't be found, throws (`missing` says what to install), so the
// turn is refused rather than run unjailed. bin/jail comes first on its PATH: macOS won't nest sandboxes, so its
// swift and xcodebuild skip their own package sandbox. A `jail` holding `cmd` was jailed already (see piServer).
const JAIL_BIN = path.join(ROOT, 'bin', 'jail');
// Writes are an allowlist: cwd, its git dir, temp, the squiggle's folders and the CLI's own state (`readonly` stays locked).
const MUSE_DATA = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'muse');
const PI_DIR = path.join(os.homedir(), '.pi'), PI_AUTH = path.join(PI_DIR, 'agent', 'auth.json');
const JAIL_STATE = { muse: { state: [MUSE_DATA], readonly: ['plugins', 'skills'].map((d) => path.join(MUSE_DATA, d)) }, 
  // What pi loads and runs (plugins, settings, model list) is the user's: a squiggle that could write it would get out of its jail.
  pi: { state: [PI_DIR], readonly: ['extensions', 'npm', 'git', 'bin', 'install', 'settings.json', 'models.json'].map((d) => path.join(PI_DIR, 'agent', d)) },
  cursor: { state: [path.join(os.homedir(), '.cursor')], readonly: [path.join(os.homedir(), '.cursor', 'hooks.json')] } };
const jailed = (s, bin, args, opts, jail) => {
  const env = opts.env = { ...(opts.env || process.env) };
  if (!env.PATH?.startsWith(`${JAIL_BIN}:`)) env.PATH = `${JAIL_BIN}:${env.PATH || ''}`;
  try {
    return sandboxed(bin, args, DATA, { extra: jail.extra ?? secretPaths(), locked: jail.locked ?? lockedPaths(), others: jail.others ?? squiggleLocks(DATA),
      own: jail.own || [], code: ROOT, roots: R(s.id).roots = [sqDir(s.id), ...board.worktreesFor(s.id)], cwd: opts.cwd, PATH: env.PATH, git: gitCommon(opts.cwd), ...JAIL_STATE[jail.cli] });
  } catch (e) { throw e.code === 'ENOENT' ? new Error(`could not start: spawn ${bin} ENOENT${jail.missing ? ` (${jail.missing})` : ''}`) : e; }
};
const startCli = (s, bin, args, opts, jail) => {
  if (jail) [bin, args] = jail.cmd || jailed(s, bin, args, opts, jail);
  const proc = spawn(...(s.lead ? [bin, args] : lowBin(bin, args)), opts);
  guardSpawn(proc, (text) => emit(s.id, { k: 'log', text }));
  if (!s.lead && proc.pid) try { os.setPriority(proc.pid, 10); } catch {}
  return proc;
};
function launch(s) {
  const r = R(s.id); r.sig = launchSig(s);
  // MCP servers: only the ones in its mcp field; a bad saved value means none.
  let want = []; try { want = parseMcp(s.mcp); } catch {}
  const mcp = mcpLaunch(want, knownServers(home(s.cwd)));
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--append-system-prompt', systemPrompt(s), '--permission-mode', s.permissionMode || 'auto', '--permission-prompts', 'none',
    '--add-dir', sqDir(s.id), '--add-dir', DATA, '--add-dir', os.homedir(),
    // Squiggles roam the home folder freely, except these. Bash, Grep and Glob go through claude/guard.mjs.
    '--disallowedTools', ...HOME_FENCE, ...mcp.disallow];
  args.push('--tools', toolsFor(s)); // only the built-ins squiggles use
  if (s.chrome) args.push('--chrome');
  if (modelFor(s)) args.push('--model', modelFor(s));
  // Usage controls (per squiggle, see handoff): context window cap, effort, and a turn cap per wake.
  args.push('--autocompact', String(compactAt(s)), '--max-turns', String(s.maxTurns ?? 40));
  const effort = s.effort ?? (s.lead ? '' : 'medium'); if (effort) args.push('--effort', effort);
  const cli = `node ${ROOT}/bin/agents.mjs`;
  if (s.lead) args.push('--allowedTools', `Bash(${cli} *)`, 'Read', 'Grep', 'Glob', `Edit(${SQ}/**)`, `Write(${SQ}/**)`, `Edit(${DATA}/goals.json)`, `Edit(${DATA}/config.json)`);
  // A squiggle may see the team and rewrite its own responsibility and journal, nobody else's.
  else args.push('--allowedTools', `Bash(${cli} list)`, `Bash(${cli} charter ${s.id} *)`, `Bash(${cli} charter ${s.id})`, `Edit(${sqDir(s.id)}/journal.md)`,
    `Bash(${cli} tasks*)`, `Bash(${cli} task *)`, `Bash(${cli} goals)`, `Bash(${cli} wait *)`, `Bash(${cli} waits*)`, `Bash(${cli} watch *)`, `Bash(${cli} watches*)`, `Bash(${cli} restart)`, `Bash(${cli} room reload)`);
  const settings = path.join(sqDir(s.id), 'settings.json');
  // The squiggle's own settings plus the fence hook, as one JSON. Unreadable settings still get the hook.
  let own = {}; if (fs.existsSync(settings)) try { own = JSON.parse(readText(settings, '{}')); } catch {}
  args.push(...mcp.args, '--settings', JSON.stringify(claudeFence({ ...own, ...mcp.settings })));
  if (r.sessionId) args.push('--resume', r.sessionId);
  r.resumedFrom = r.sessionId || null;

  // CLAUDE_ENV_FILE runs before each Bash command: nvm's Node, not Homebrew's.
  const proc = startCli(s, resolveBin('claude'), args, { cwd: home(s.cwd), stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...buildEnv(), AGENTS_ID: s.id, AGENTS_NODE: process.execPath, SQUIGGLES_HOME: DATA, CLAUDE_ENV_FILE: path.join(ROOT, 'bin', 'squiggle-env.sh'), ...mcp.env } });
  r.proc = proc; r.mid = midturn.fresh(); unhold(r);
  let buf = '', lastText = '';
  const helpers = createHelpers(() => r.priv); // a helper agent can outlive its turn: what it writes stays with the channels it came from
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      const priv = helpers.of(ev);
      if ((ev.type === 'user' && !ev.parent_tool_use_id) || bgEnded(ev)) fromRun(r, priv); // a private helper's answer or end read by the turn makes the turn private too
      if (ev.type === 'assistant') for (const c of ev.message?.content || []) if (c.type === 'tool_use' && c.name === 'Bash') (r.bgUse ||= {})[c.id] = { at: Date.now(), timeout: Number(c.input?.timeout) || 120000 };
      { const b = bgStarted(ev, (id) => r.bgUse?.[id]), e = bgEnded(ev); if (b) { (r.bg ||= {})[b] = Date.now(); if (priv.length) (r.bgP ||= {})[b] = priv; } if (e && r.bg) delete r.bg[e]; if (e && r.bgP?.[e]) { fromRun(r, r.bgP[e]); delete r.bgP[e]; }
        if (ev.type === 'user') for (const c of ev.message?.content || []) if (c.type === 'tool_result') delete r.bgUse?.[c.tool_use_id]; }
      if (r.proc === proc) { // a person's message moves what's running to the background (midturn.mjs)
        if (midturn.follow(r.mid, ev, r.step)) moveNow(s.id);
        if (r.held && (ev.type === 'assistant' || (ev.type === 'system' && ev.subtype === 'init'))) unhold(r); // the next turn has begun
        if (r.held && !midturn.stillMoved(r.mid) && !r.heldT) r.heldT = setTimeout(() => heldOver(s.id, proc), HELD_MS);
      }
      if (ev.type === 'system' && ev.subtype === 'init') { r.sessionId = ev.session_id; saveState(); }
      else if (ev.type === 'system' && ev.subtype === 'task_started' && ev.task_type === 'local_agent') subStart(s.id, ev, priv);
      else if (ev.type === 'system' && (ev.subtype === 'task_notification' || (ev.subtype === 'task_updated' && /^(completed|failed|killed|stopped)$/.test(ev.patch?.status || '')))) subEnd(s.id, ev.task_id, ev.status || ev.patch?.status);
      else if (ev.type === 'assistant') {
        // Turn budget: count assistant messages this wake; four before the cap, tell the squiggle to wrap up.
        if (ev.message.usage) r.ctx = ctxOf(ev.message.usage);
        if (ev.message.id !== r.msgId) {
          r.msgId = ev.message.id; r.turns = (r.turns || 0) + 1;
          const cap = s.maxTurns ?? 40;
          if (r.turns === cap - 4 && !s.lead) {
            const warn = '4 turns left. Stop investigating. Journal what you found, update or file your board task, and end with a status line.';
            emit(s.id, { k: 'user', text: warn, from: 'harness' });
            proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: warn } }) + '\n');
          }
        }
        for (const c of ev.message.content || []) {
          if (c.type === 'text' && c.text.trim()) { if (!ev.parent_tool_use_id) lastText = c.text; const t = s.lead ? unstale(s.id, c.text) : c.text; if (t.trim()) emit(s.id, { k: 'say', text: t, priv }); }
          else if (c.type === 'tool_use') { noteWrite(s.id, c, DATA); bashStart(s.id, c, home(s.cwd)); emit(s.id, { ...toolEvent(c), priv }); }
        }
      } else if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
        for (const c of ev.message.content) if (c.type === 'tool_result') { bashEnd(c.tool_use_id, DATA); emit(s.id, { ...resultEvent(c), priv }); }
      } else if (ev.type === 'rate_limit_event') { emit(s.id, { k: 'rate', info: ev.rate_limit_info }); if (ev.rate_limit_info?.status === 'rejected' && ev.rate_limit_info.resetsAt) limitHit(ev.rate_limit_info.resetsAt * 1000); }
      else if (ev.type === 'result' && r.compacting) { // the compaction after a wake (compactNow), not a turn
        r.compacting = false; r.ctx = 0;
        const c = ev.total_cost_usd || 0, sid = ev.session_id, cost = r.costSession === sid && c >= (r.costSeen || 0) ? +(c - (r.costSeen || 0)).toFixed(6) : 0;
        r.costSession = sid; r.costSeen = c;
        if (cost) try { ledger.add({ id: s.id, wake: r.lastWake, provider: 'claude', model: modelFor(s), cost }); } catch {}
        emit(s.id, { k: 'log', text: ev.is_error ? `compaction failed: ${String(ev.result || '').slice(0, 200)}` : 'compacted while the cache was warm' });
        setTimeout(maybeRestart, 1000);
      }
      else if (ev.type === 'result') {
        // total_cost_usd counts the whole session, across --resume: the turn's share is the rise since the last result.
        const u = ev.usage || {}, c = ev.total_cost_usd || 0, sid = ev.session_id, said = ev.result || lastText;
        const tok = { in: (r.part?.in || 0) + (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), out: (r.part?.out || 0) + (u.output_tokens || 0) };
        // It answered a person while its command runs on. The turn goes on (no restart, relaunch or compaction); tokens add up, and the cost mark stays put, so the ledger gets one whole turn.
        if (r.proc === proc && midturn.holds(r.mid, { isError: ev.is_error, subtype: ev.subtype, status: statusLine(said)?.status })) { r.part = tok; holdTurn(s, said); continue; }
        delete r.part;
        const prev = r.costSession === sid ? r.costSeen || 0 : r.resumedFrom === sid ? null : 0;
        r.spent = { ...tok, ...(prev === null || c < prev ? {} : { cost: +(c - prev).toFixed(6) }) };
        r.costSession = sid; r.costSeen = c;
        turnEnded(s, said, ev.is_error, ev.subtype); if (ev.subtype === 'error_max_turns') { r.proc?.kill('SIGTERM'); } }
    }
  });
  proc.stderr.on('data', (d) => emit(s.id, { k: 'log', text: maskCut(d, 2000) }));
  proc.on('exit', (code) => {
    if (r.proc !== proc) return; // replaced by a relaunch
    r.proc = null; r.compacting = false; unhold(r); delete r.mid;
    if (ownRuns(r) && r.status === 'waiting') setStatus(s.id, 'idle', `background run ended with the process; next wake picks it up: ${r.note || ''}`);
    for (const t of Object.keys(r.subs || {})) subEnd(s.id, t, 'stopped');
    delete r.bg; delete r.bgP; delete r.bgUse;
    if (r.status === 'working') setStatus(s.id, code ? 'error' : 'idle', code === 127 && resolveBin('claude') === 'claude' ? 'Claude Code is not installed: install it, or set another model' : code ? `exited ${code}` : '');
  });
  return proc;
}

// ---------- other providers ----------
// The model picks the provider (config.mjs providerFor): config's lists, plus what each signed-in CLI offers (providers.mjs).
// FOUND is the last look, kept in runs/providers.json so a restart knows its models before the CLIs answer.
const FOUND_FILE = path.join(RUNS, 'providers.json');
const discovers = () => CONFIG.discover !== false;
CONFIG.found = discovers() ? JSON.parse(readText(FOUND_FILE, '{}')) : {};
const ids = (l) => (Array.isArray(l) ? l.map(String).filter(Boolean) : []);
const modelsOf = (p) => [...new Set([...(p === 'codex' ? CONFIG.codex ? CODEX_MODELS : [] : ids(CONFIG[p])), ...(CONFIG.found[p]?.models || []).map((m) => m.id)])];
const extraModels = () => ['codex', 'cursor', 'pi', 'muse'].flatMap(modelsOf);
// The ChatGPT app bundles a newer Codex CLI than ~/.local/bin; older CLIs reject current models on ChatGPT sign-in.
const CODEX_APP_BIN = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';
const codexBin = () => process.env.CODEX_BIN || (fs.existsSync(CODEX_APP_BIN) ? CODEX_APP_BIN : resolveBin('codex'));
// Looks at every CLI again. One look at a time; the page and the pickers follow.
const cliBins = () => ({ claude: resolveBin('claude'), codex: codexBin(), cursor: process.env.CURSOR_BIN || resolveBin('cursor-agent'), pi: process.env.PI_BIN || resolveBin('pi'), muse: process.env.MUSE_BIN || resolveBin('muse'), agy: process.env.AGY_BIN || resolveBin('agy') });
let looking = null;
// Listing pi's models loads its plugins, so that runs jailed like a squiggle's pi.
const askPi = async (bin, args) => { let j; try { j = jailedPi(bin, args); } catch (e) { if (e.code === 'ENOENT') return { code: null, out: '', err: '', missing: true }; throw e; } return ask(...j); };
const jailedPi = (bin, args) => sandboxed(bin, args, DATA, { extra: secretPaths(), locked: lockedPaths(), others: squiggleLocks(DATA), own: [PI_AUTH], code: ROOT, roots: [], cwd: os.tmpdir(), PATH: process.env.PATH, ...JAIL_STATE.pi });
const look = (only = () => true) => (looking ||= sense(Object.fromEntries(Object.entries(cliBins()).filter(([id]) => only(id))), CONFIG.found, { ask, askCodex, askPi, piExt: piExt() }).then((found) => {
  if (discovers()) CONFIG.found = found;
  fs.mkdirSync(RUNS, { recursive: true }); fs.writeFileSync(FOUND_FILE, JSON.stringify(found, null, 2) + '\n');
  return found;
}).finally(() => { looking = null; }));
// First run: the room starts with only the lead, whose charter onboards the user, on the first CLI that's ready.
// `starting` in room.json lasts until a CLI is: signing in to one later starts the room without a restart.
const providerOf = (s) => providerFor(s, CONFIG);
const firstRun = !listSquiggles().length;
if (firstRun) fs.writeFileSync(ROOMCFG, JSON.stringify({ ...roomCfg(), starting: true }, null, 2) + '\n');
function pickStart(found) {
  if (!roomCfg().starting) return true;
  const { starting, ...rest } = roomCfg(), lead = listSquiggles().find((x) => x.lead);
  const go = lead?.model ? { id: providerOf(lead), model: '' } : startWith(found); // the user picked the lead's model: that's the start
  if (!go) return false;
  fs.writeFileSync(ROOMCFG, JSON.stringify(rest, null, 2) + '\n');
  if (go.model && !teamDefaults().model) setDefaults({ model: go.model });
  if (go.model && lead && !lead.model) saveSquiggle({ ...lead, model: go.model });
  if (go.model || !lead) console.log(`This room starts on ${found[go.id].label}${go.model ? ` (${go.model})` : ''}.`);
  if (go.id === 'codex') console.log(`Codex turns are refused until you trust the guard once: node ${path.join(ROOT, 'bin', 'codex-trust-guard.mjs')}`);
  if (go.id === 'cursor' && !cursorFenced()) console.log(`Cursor turns are refused until you add the guard once: node ${path.join(ROOT, 'cursor', 'install.mjs')}`);
  return true;
}
// What Settings, the pickers and `providers` show: each CLI, whether it's ready, the step that's left, and its models.
const SETUP = { codex: () => '', cursor: () => (cursorFenced() ? '' : `node ${path.join(ROOT, 'cursor', 'install.mjs')}`) };
const foundView = () => ({ starting: roomCfg().starting ? nothingReady(CONFIG.found) : '', list: Object.entries(CONFIG.found).map(([id, p]) => ({ ...p, id, setup: (!p.why && SETUP[id]?.()) || '' })) });
// The room waits for a CLI: look again every half minute, and tell open pages when one is ready.
const lookAgain = async () => { const was = JSON.stringify(foundView()); pickStart(await look()); if (JSON.stringify(foundView()) !== was) broadcast('*room', { k: 'room', action: 'providers' }); };
if (discovers()) {
  setInterval(() => { if (roomCfg().starting) lookAgain().catch((e) => console.error('providers', e.message)); }, 30000).unref();
  setInterval(() => lookAgain().catch((e) => console.error('providers', e.message)), 6 * 3600e3).unref(); // new models, without a restart
  setTimeout(() => lookAgain().catch((e) => console.error('providers', e.message)), 15000).unref();
}
if (firstRun) {
  pickStart(discovers() ? await look((id) => CLIS[id].runs) : { claude: { runs: true, label: 'Claude Code', why: '', models: [] } });
  createSquiggle({ id: 'lead', name: 'Lead', role: 'Runs the team', cwd: '~', every: 0, charter: prompt('lead-charter.md') });
  saveSquiggle({ ...loadSquiggle('lead'), lead: true, look: 'avataaars:eyes=default', lookSeed: 858327934 }); // the face on the shipped app icon
}
// A provider usage limit holds nothing: the turn just ends and the next wake tries again; limits often reset early.
// Codex: one `codex app-server` per squiggle, kept between turns. Each wake is a turn on the saved thread; messages mid-turn steer it.
const shortEv = (s) => (typeof s === 'string' ? maskCut(s, 6000) : '');
// `codex --version`, once per binary: permission profiles (the OS key fence) need 0.180+.
const codexVersions = new Map();
const codexVersion = (bin) => {
  // A failed read isn't cached and refuses the turn: run without knowing the version, a 0.180 Codex would get no key fence.
  if (!codexVersions.has(bin)) {
    let v = '';
    try { v = execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { if (e.code === 'ENOENT') throw new Error(`could not start: spawn ${bin} ENOENT`); throw new Error(`Can't read the Codex version from ${bin} (${e.message.split('\n')[0]}), so the turn is refused`); }
    if (!/\d+\.\d+\.\d+/.test(v)) throw new Error(`Codex at ${bin} printed no version ("${v.slice(0, 80)}"), so the turn is refused`);
    codexVersions.set(bin, v);
  }
  return codexVersions.get(bin);
};
// "Selected model is at capacity" is transient: wait, then resume the thread (3, 6, 12 minutes); a fourth failure is an error.
function capacityRetry(s) {
  const r = R(s.id), n = r.capTries = (r.capTries || 0) + 1, min = 3 * 2 ** (n - 1);
  r.capAt = Date.now() + min * 60000;
  setTimeout(() => { if (!r.proc && r.status === 'waiting') send(s.id, 'The model was at capacity and your last turn stopped. Carry on where you left off.', 'harness'); }, min * 60000);
}
// The deny list is in it: a settings change, or a new file matching a pattern, restarts the server with the new list.
const serverSig = (s, roots, secrets = [], locked = [], others = []) => JSON.stringify([s.cwd, s.model, [...roots].sort(), [...secrets].sort(), [...locked].sort(), others]);
function freshServer(s, sig) {
  const r = R(s.id), cx = r.cx;
  if (!cx || cx.sig === sig || r.proc) return cx;
  r.cx = null; cx.on = null; cx.proc.kill('SIGTERM');
  emit(s.id, { k: 'log', text: 'Codex launch settings changed; restarting its server' });
  return null;
}
function codexServer(s) {
  const r = R(s.id);
  const roots = [sqDir(s.id), ...timed(`git writable roots ${s.id}`, () =>
    worktreeRoots(home(s.cwd), WT)), ...board.worktreesFor(s.id)];
  r.roots = roots;
  const bin = codexBin(), ver = codexVersion(bin), secrets = secretPaths(), locked = lockedPaths(), others = squiggleLocks(DATA); // throw on an unreadable version, settings file or squiggles folder
  const sig = serverSig(s, roots, secrets, locked, others);
  if (freshServer(s, sig)) return r.cx;
  // codex/guard.mjs as a PreToolUse hook: the sandbox reads everywhere and has network (the agents CLI talks to
  // this server over HTTP; the journal lives in the squiggle's folder). On Codex 0.180+ it also refuses the room's
  // key files, Claude's Read deny list and the home fence at OS level, and keeps the room's code and data, Claude's
  // and Codex's settings, and the Edit/Write deny list read-only.
  if (!hasProfiles(ver)) emit(s.id, { k: 'log', text: `Codex ${ver} has no permission profiles: key files are fenced by the hook only. Codex 0.180+ adds the OS fence.` });
  const proc = startCli(s, bin, ['app-server', '-c', codexHook.hookConfig(), ...codexHook.toolsOff(), '-c', 'approval_policy="never"', ...codexSandboxArgs(ver, home(s.cwd), roots, DATA, secrets, locked, ROOT, others)],
  { cwd: home(s.cwd), stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...buildEnv(), AGENTS_ID: s.id, AGENTS_NODE: process.execPath, SQUIGGLES_HOME: DATA } });
  const cx = r.cx = { sig, ver, proc, n: 0, wait: new Map(), on: null };
  cx.req = (method, params) => new Promise((res, rej) => { const id = ++cx.n; cx.wait.set(id, { res, rej }); proc.stdin.write(JSON.stringify({ id, method, params }) + '\n'); });
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.id != null && !m.method) { const w = cx.wait.get(m.id); cx.wait.delete(m.id); if (w) m.error ? w.rej(new Error(m.error.message || 'codex error')) : w.res(m.result); }
      else if (m.id != null) proc.stdin.write(JSON.stringify({ id: m.id, error: { code: -32601, message: 'not supported by squiggles' } }) + '\n');
      else cx.on?.(m.method, m.params || {});
    }
  });
  proc.stderr.on('data', (d) => emit(s.id, { k: 'log', text: maskCut(d, 2000) }));
  proc.on('exit', () => {
    if (r.cx === cx) r.cx = null;
    for (const w of cx.wait.values()) w.rej(new Error('codex app-server exited'));
    cx.on?.('exit', {});
  });
  // experimentalApi: thread/start and thread/resume take a named profile and report the active one.
  cx.ready = cx.req('initialize', { clientInfo: { name: 'squiggles', version: '1' }, ...(hasProfiles(ver) ? { capabilities: { experimentalApi: true } } : {}) })
    .then(() => proc.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n'));
  // Codex skips an untrusted hook without a word, so turns are refused until it's trusted (fails closed if hooks/list fails).
  // Checked every turn: another install trusting its own session-flag hook under the same key replaces ours.
  cx.guard = () => cx.ready.then(() => cx.req('hooks/list', { cwds: [home(s.cwd)] })).then((l) => codexHook.hookTrusted(l)).catch(() => false);
  return cx;
}
async function codexTurn(s, prompt, images = []) {
  const r = R(s.id), cap = s.maxTurns ?? 40;
  let cx;
  try { cx = codexServer(s); } catch (e) { emit(s.id, { k: 'log', text: shortEv(e.message) }); r.proc = null; return turnEnded(s, e.message, true); }
  const recovery = retryState(r, r.priv);
  prompt = turnStarts(recovery, prompt, { retry: prompt === RETRY_TEXT });
  const sameAudience = () => recovery === retryState(r, r.priv);
  let lastText = '', ended = false, turnId = null, stopAsked = false;
  const end = (text, err, subtype) => {
    if (ended) return;
    if (sameAudience() && retryable(subtype)) turnFails(recovery);
    else if (!err) turnWorks(recovery);
    ended = true; cx.on = null; r.proc = null; turnEnded(s, text, err, subtype);
    if (r.queue?.length) { const q = r.queue.splice(0); saveState(); send(s.id, q.join('\n\n'), 'harness', { replay: true, priv: r.priv }); }
  };
  // r.proc stands for the running turn: stop interrupts it, remove and shutdown end the server too.
  // Subagents run as their own threads on this server: thread id -> running turn id.
  const subs = new Map(), ours = (p) => !p.threadId || p.threadId === r.codexThread;
  // Interrupting a turn leaves its commands running as background terminals, so each thread's are ended too (Codex 0.180+).
  const halt = (threadId, turn) => cx.req('turn/interrupt', { threadId, turnId: turn }).catch(() => {}).then(() => cx.req('thread/backgroundTerminals/clean', { threadId })).catch(() => {});
  const interrupt = () => { if (r.codexThread && turnId) halt(r.codexThread, turnId); for (const [t, id] of subs) halt(t, id); };
  // A stop before turn/start returns is held in stopAsked and sent once the turn id exists.
  r.proc = { provider: 'codex', pid: cx.proc.pid, kill: () => { stopAsked = true; interrupt(); }, removeAllListeners() {}, steer: (text) => (turnId ? cx.req('turn/steer', { threadId: r.codexThread, expectedTurnId: turnId, input: [{ type: 'text', text }] }).then(() => { if (!ended && sameAudience()) recovery.asking = (recovery.asking || []).concat(text); }) : Promise.reject(new Error('no turn yet'))) };
  cx.on = (method, p) => {
    const it = p.item || {};
    if (method === 'exit') { emit(s.id, { k: 'log', text: 'codex app-server exited mid-turn' }); return end('codex app-server exited mid-turn', true); }
    // A subagent's turn ending is not this turn ending. Its commands show; its words, errors and turn count stay its own.
    if (!ours(p)) {
      if (method === 'turn/started') return void subs.set(p.threadId, p.turn?.id);
      if (method === 'turn/completed') return void subs.delete(p.threadId);
      if (method === 'thread/tokenUsage/updated') { const u = p.tokenUsage?.last || {}; r.usage = { in: (r.usage?.in || 0) + (u.inputTokens || 0), out: (r.usage?.out || 0) + (u.outputTokens || 0) }; return; }
      if (!['commandExecution', 'fileChange'].includes(it.type)) return;
    }
    if (method === 'item/started' && it.type === 'commandExecution') emit(s.id, { k: 'tool', tid: it.id, name: 'Bash', kind: 'cmd', text: shortEv(it.command) });
    else if (method === 'item/completed') {
      if (it.type === 'agentMessage' && it.text?.trim()) { lastText = it.text; emit(s.id, { k: 'say', text: it.text }); }
      else if (it.type === 'commandExecution') emit(s.id, { k: 'out', tid: it.id, text: shortEv(it.aggregatedOutput), err: it.exitCode !== 0, imgs: [] });
      else if (it.type === 'fileChange') for (const c of it.changes || []) emit(s.id, { k: 'tool', tid: `${it.id}-${c.path}`, name: 'Edit', kind: c.kind?.type === 'add' ? 'write' : 'edit', file: c.path });
      else if (it.type === 'plan') emit(s.id, { k: 'tool', tid: it.id, name: 'TodoWrite', kind: 'todo', items: [{ s: 'pending', c: shortEv(it.text) }] });
      else if (it.type === 'webSearch') emit(s.id, { k: 'tool', tid: it.id, name: 'WebSearch', kind: 'web', arg: shortEv(it.query) });
      else if (it.type === 'mcpToolCall') emit(s.id, { k: 'tool', tid: it.id, name: `${it.server}.${it.tool}`, kind: 'tool', arg: maskCut(JSON.stringify(it.arguments ?? ''), 300) });
      if (it.type === 'contextCompaction') r.codexPrimed = null;
      if (ours(p) && !['reasoning', 'userMessage'].includes(it.type) && ++r.turns >= cap) { interrupt(); end(lastText, true, 'error_max_turns'); }
    } else if (method === 'thread/tokenUsage/updated') {
      const u = r.cxLast = p.tokenUsage?.last || {}; r.usage = { in: (r.usage?.in || 0) + (u.inputTokens || 0), out: (r.usage?.out || 0) + (u.outputTokens || 0) };
    } else if (method === 'error' && !p.willRetry) emit(s.id, { k: 'log', text: shortEv(p.error?.message) });
    else if (method === 'turn/completed') {
      const t = p.turn || {};
      if (t.status === 'completed') {
        r.capTries = 0; const u = r.cxLast || {};
        emit(s.id, { k: 'log', text: `codex tokens: ${u.inputTokens || 0} in (${u.cachedInputTokens || 0} cached), ${u.outputTokens || 0} out` });
        return end(lastText, false);
      }
      if (t.status === 'interrupted') return end(lastText, true, 'interrupted');
      const msg = t.error?.message || 'codex failed';
      emit(s.id, { k: 'log', text: shortEv(msg) });
      if (authFailed(msg)) end(msg, true, 'provider_auth');
      else if (/usage limit|rate limit|quota/i.test(msg)) end(msg, true, 'provider_limit');
      else if (/at capacity/i.test(msg)) { if ((r.capTries || 0) < 3) { capacityRetry(s); end(msg, true, 'capacity'); } else { r.capTries = 0; end(msg, true); } }
      else end(msg, true);
    }
  };
  try {
    await cx.ready;
    if (!(await cx.guard())) { const why = `Codex guard is not trusted, so this turn is refused: ${USER} runs node ~/squiggles/bin/codex-trust-guard.mjs once`; emit(s.id, { k: 'log', text: why }); return end(why, true); }
    if (!r.cxThread || r.cxThread !== cx) {
      // First turn on this server: resume the saved thread, or start one with the squiggle's instructions leading the prompt.
      const thread = r.codexThread || s.resume, opts = { cwd: home(s.cwd), model: s.model, approvalPolicy: 'never', ...threadSandbox(cx.ver) };
      // excludeTurns: hydrating a long thread's full history takes minutes and gigabytes.
      const res = thread ? await cx.req('thread/resume', { threadId: thread, excludeTurns: true, ...opts }) : await cx.req('thread/start', opts);
      r.codexThread = res.thread.id; saveState();
      const why = profileProblem(cx.ver, res);
      if (why) { emit(s.id, { k: 'log', text: why }); return end(why, true); }
      r.cxThread = cx;
    }
    const instructions = systemPrompt(s);
    const signature = crypto.createHash('sha256').update(instructions).digest('hex');
    if (r.codexPrimed !== signature) prompt = `${instructions}\n\n---\n\n${prompt}`;
    if (stopAsked) return end(lastText, true, 'interrupted');
    turnId = (await cx.req('turn/start', { threadId: r.codexThread, model: s.model, input: [{ type: 'text', text: prompt }, ...images.map((f) => ({ type: 'localImage', path: path.join(FILES, f) }))] })).turn.id;
    r.codexPrimed = signature;
    if (ended || stopAsked) interrupt();
  } catch (e) { emit(s.id, { k: 'log', text: shortEv(e.message) }); end(e.message, true, authFailed(e.message) ? 'provider_auth' : /usage limit|rate limit|quota/i.test(e.message) ? 'provider_limit' : undefined); }
}
// Pi: one `pi --mode rpc` per squiggle, kept between turns, on the session saved as r.piSession.
// The harness only passes args: keys and providers are pi's own setup (piExt: the plugin a model comes from, and config.piExtensions).
const piKind = (n) => ({ bash: 'cmd', read: 'read', edit: 'edit', write: 'write', grep: 'search', find: 'search', ls: 'search' })[n] || 'tool';
// The jail is fixed when pi starts, so it is worked out every turn (an unreadable list throws: the turn is refused)
// and a change restarts pi, as a new model does.
// config's plugins, plus the one that brings this model (providers.mjs).
function piExt(model) {
  const own = (Array.isArray(CONFIG.piExtensions) ? CONFIG.piExtensions : []).map((e) => home(String(e))), e = model && CONFIG.found.pi?.models?.find((m) => m.id === model)?.ext;
  return e && !own.includes(e) ? [...own, e] : own;
}
function piServer(s) {
  const r = R(s.id), opts = { cwd: home(s.cwd), stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...buildEnv(), AGENTS_ID: s.id, SQUIGGLES_HOME: DATA } };
  // Keyed on the jail itself: a changed deny list or lock, a new squiggle, or a path that now resolves elsewhere.
  const [exec, [p, profile, full]] = jailed(s, process.env.PI_BIN || resolveBin('pi'), [], opts, { cli: 'pi', own: [PI_AUTH], missing: 'pi not found: install the pi CLI' });
  const ext = piExt(s.model), sig = JSON.stringify([s.model, profile, ext]);
  if (r.cx?.pi && r.cx.sig === sig) return r.cx;
  if (r.cx) { r.cx.on = null; r.cx.proc.kill('SIGTERM'); r.cx = null; } // another provider, a new model, deny list or squiggle: start over
  if (!r.piSession) { r.piSession = crypto.randomUUID(); saveState(); }
  // --no-extensions: discovered extensions could wrap every tool; pi/guard.ts fences Downloads, Desktop and Documents like claude's --disallowedTools.
  const args = ['--mode', 'rpc', '--no-approve', '--model', s.model, '--models', s.model, '--session-id', r.piSession,
    '--no-extensions', ...ext.flatMap((e) => ['-e', e]), '-e', path.join(ROOT, 'pi', 'guard.ts'),
    '--no-skills', '--no-prompt-templates', '--no-mcp', '--append-system-prompt', systemPrompt(s)];
  const proc = startCli(s, full, args, opts, { cmd: [exec, [p, profile, full, ...args]] });
  const cx = r.cx = { pi: true, sig, model: s.model, proc, on: null, cmd: (m) => proc.stdin.write(JSON.stringify(m) + '\n') };
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      cx.on?.(m);
    }
  });
  let why = ''; // pi says why it won't start on stderr
  proc.stderr.on('data', (d) => { why = /^Error: (.+)/m.exec(String(d))?.[1] || why; emit(s.id, { k: 'log', text: maskCut(d, 2000) }); });
  proc.stdin.on('error', () => {});
  const gone = (error = why && `pi stopped: ${maskCut(why, 200)}`) => { r.cx = r.cx === cx ? null : r.cx; cx.on?.({ type: 'exit', error }); };
  proc.on('error', (e) => gone(e.code === 'ENOENT' ? 'pi not found: install the pi CLI' : e.message));
  proc.on('exit', () => gone());
  return cx;
}
function piTurn(s, prompt, images = []) {
  const r = R(s.id), cx = piServer(s), cap = s.maxTurns ?? 40;
  let lastText = '', ended = false, cost = 0, failed = '';
  const end = (text, err, subtype) => {
    if (ended) return; ended = true; cx.on = null; r.proc = null; turnEnded(s, text, err, subtype);
    if (r.queue?.length) { const q = r.queue.splice(0); saveState(); send(s.id, q.join('\n\n'), 'harness', { replay: true, priv: r.priv }); }
  };
  r.proc = { pid: cx.proc.pid, kill: () => cx.cmd({ type: 'abort' }), removeAllListeners() {}, steer: async (text) => { cx.cmd({ type: 'steer', message: text }); } };
  cx.on = (m) => {
    if (m.type === 'exit') { if (m.error) emit(s.id, { k: 'log', text: m.error }); return end(m.error || lastText || 'pi stopped', true); }
    if (m.type === 'response' && m.success === false) { emit(s.id, { k: 'log', text: shortEv(m.error) }); if (m.command === 'prompt') end(m.error || 'pi refused the prompt', true); }
    else if (m.type === 'tool_execution_start') {
      const a = m.args || {}, kind = piKind(m.toolName), ev = { k: 'tool', tid: m.toolCallId, name: m.toolName, kind };
      if (kind === 'cmd') ev.text = shortEv(a.command);
      else if (kind === 'search' || kind === 'tool') ev.arg = maskCut(JSON.stringify(a), 300);
      else Object.assign(ev, { file: a.path, old: a.edits?.[0]?.oldText && maskCut(a.edits[0].oldText, 4000), new: a.edits?.[0]?.newText && maskCut(a.edits[0].newText, 4000), text: a.content && maskCut(a.content, 4000) });
      emit(s.id, ev);
    } else if (m.type === 'tool_execution_end') {
      const text = (m.result?.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n');
      emit(s.id, { k: 'out', tid: m.toolCallId, text: shortEv(text), err: !!m.isError, imgs: [] });
    } else if (m.type === 'message_end' && m.message?.role === 'assistant') {
      const msg = m.message, u = msg.usage || {};
      const text = (msg.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n').trim();
      if (text) { lastText = text; emit(s.id, { k: 'say', text }); }
      r.usage = { in: (r.usage?.in || 0) + (u.input || 0), out: (r.usage?.out || 0) + (u.output || 0) }; cost += u.cost?.total || 0;
      if (msg.stopReason === 'error') failed = msg.errorMessage || 'pi failed';
      if (++r.turns >= cap) { cx.cmd({ type: 'abort' }); end(lastText, true, 'error_max_turns'); }
    } else if (m.type === 'agent_settled') {
      if (cost) emit(s.id, { k: 'log', text: `pi cost: $${cost.toFixed(4)}` });
      if (m.aborted) return end(lastText, true, 'interrupted');
      if (!failed) return end(lastText, false);
      emit(s.id, { k: 'log', text: shortEv(failed) });
      end(failed, true, /429|rate limit|usage limit|quota/i.test(failed) ? 'provider_limit' : undefined);
    }
  };
  const imgs = images.map((f) => ({ type: 'image', data: fs.readFileSync(path.join(FILES, f)).toString('base64'), mimeType: IMG[path.extname(f).toLowerCase()] || 'image/png' }));
  cx.cmd({ id: `${s.id}-${Date.now()}`, type: 'prompt', message: prompt, ...(imgs.length && { images: imgs }) });
}
// Muse: one `muse exec --json` per turn on the session saved as r.museSession, contributor mode off on every run. Sign-in is the
// user's. Can't be steered mid-turn, so messages queue. muse/guard.sh is loaded per run as a managed hook, and the CLI runs jailed.
const museKind = (n) => ({ bash: 'cmd', read_file: 'read', write_file: 'write', edit_file: 'edit', apply_patch: 'edit', grep: 'search', glob: 'search', list_dir: 'search' })[n] || 'tool';
function museTurn(s, prompt, images = []) {
  const r = R(s.id), cap = s.maxTurns ?? 40;
  if (r.cx) { r.cx.on = null; r.cx.proc.kill('SIGTERM'); r.cx = null; } // the squiggle moved off Codex or Pi
  const hooks = museHooks(path.join(RUNS, 'muse-hooks.json')); // throws when the guard can't run: no turn without it
  if (!r.museSession) { r.museSession = crypto.randomUUID(); saveState(); }
  if (!r.musePrimed) prompt = `${systemPrompt(s)}\n\n---\n\n${prompt}`;
  r.musePrimed = true; saveState();
  const proc = startCli(s, process.env.MUSE_BIN || resolveBin('muse'), ['exec', '--json', '--model', s.model, '--contributor-mode', 'off', '--session-id', r.museSession,
    '--approval-mode', 'never', '--disable-sandbox', '-c', `managed_hooks_path=${JSON.stringify(hooks)}`, '--disable-request-user-input', '--max-model-steps', String(cap), '--workspace', home(s.cwd),
    '--reasoning-effort', s.effort || 'medium', ...images.flatMap((f) => ['--image', path.join(FILES, f)]), '--', prompt],
  { cwd: home(s.cwd), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...buildEnv(), AGENTS_ID: s.id, SQUIGGLES_HOME: DATA } }, { cli: 'muse', missing: 'muse not found: install the Muse CLI' });
  let said = '', lastText = '', ended = false, stopped = false, done = null;
  const flush = () => { const t = said.trim(); said = ''; if (t) { lastText = t; emit(s.id, { k: 'say', text: t }); } };
  const end = (text, err, subtype) => {
    if (ended) return; ended = true; r.proc = null; turnEnded(s, text, err, subtype);
    if (r.queue?.length) { const q = r.queue.splice(0); saveState(); send(s.id, q.join('\n\n'), 'harness', { replay: true, priv: r.priv }); }
  };
  r.proc = { pid: proc.pid, kill: () => { stopped = true; proc.kill('SIGTERM'); }, removeAllListeners() {} };
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      const p = m.payload || {}, t = m.payload_type || '';
      if (t === 'run.output.delta') said += p.text || '';
      else if (t === 'tool.result') {
        flush();
        const name = p.correlation_facts?.tool_name || 'tool', kind = museKind(name), tid = p.call_id, ev = { k: 'tool', tid, name, kind };
        let text = p.text || '';
        if (kind === 'cmd') { try { const j = JSON.parse(text); ev.text = shortEv(j.command); text = j.output ?? text; } catch {} }
        else if (kind === 'tool' || kind === 'search') ev.arg = shortEv(text.split('\n')[0]).slice(0, 300);
        else ev.file = /`([^`]+)`/.exec(text)?.[1];
        emit(s.id, ev); emit(s.id, { k: 'out', tid, text: shortEv(text), err: p.correlation_facts?.outcome !== 'success', imgs: [] });
        r.turns++;
      } else if (t === 'run.usage') {
        const u = (p.models || [])[0] || {}, w = p.allowance?.window, wk = p.allowance?.weekly;
        r.usage = { in: (r.usage?.in || 0) + (u.input_tokens || 0), out: (r.usage?.out || 0) + (u.output_tokens || 0) };
        emit(s.id, { k: 'log', text: `muse tokens: ${u.input_tokens || 0} in (${u.cached_tokens || 0} cached), ${u.output_tokens || 0} out${w ? `; ${w.used_percent}% of window, ${wk?.used_percent ?? '?'}% of week` : ''}` });
      } else if (t.startsWith('run.terminal.')) done = p;
    }
  });
  proc.stderr.on('data', (d) => { const t = String(d).replace(/^muse: (workspace root|Agent delegation|local session messaging).*\n?/gm, '').trim(); if (t) emit(s.id, { k: 'log', text: maskCut(t, 2000) }); });
  proc.on('exit', (code) => {
    flush();
    if (stopped) return end(lastText, true, 'interrupted');
    if (done?.terminal === 'completed') return end(done.text?.trim() || lastText, false);
    const msg = [done?.terminal, done?.reason?.message || done?.reason, `exit ${code}`].filter(Boolean).map(String).join(': ');
    emit(s.id, { k: 'log', text: shortEv(msg) });
    if (/max.?model.?steps|step limit/i.test(msg)) end(lastText, true, 'error_max_turns');
    else end(msg, true, /429|rate limit|usage limit|quota|allowance/i.test(msg) ? 'provider_limit' : undefined);
  });
}
// Cursor: one `cursor-agent -p --output-format stream-json` per turn, resuming the chat saved as r.cursorSession.
// Sign-in is the user's. Can't be steered mid-turn, so messages queue.
// The fence is cursor/guard.sh in ~/.cursor/hooks.json (Cursor has no per-run hooks); without it Cursor turns are refused.
const cursorKind = (k) => ({ shellToolCall: 'cmd', readToolCall: 'read', editToolCall: 'edit', writeToolCall: 'write', deleteToolCall: 'edit', grepToolCall: 'search', globToolCall: 'search', lsToolCall: 'search' })[k] || 'tool';
const cursorCall = (tc = {}) => { const k = Object.keys(tc).find((x) => x.endsWith('ToolCall')) || Object.keys(tc)[0] || 'tool'; return [k, tc[k] || {}]; };
function cursorTurn(s, prompt) {
  const r = R(s.id), cap = s.maxTurns ?? 40;
  if (r.cx) { r.cx.on = null; r.cx.proc.kill('SIGTERM'); r.cx = null; } // the squiggle moved off Codex or Pi
  if (!r.cursorSession) prompt = `${systemPrompt(s)}\n\n---\n\n${prompt}`;
  const proc = startCli(s, process.env.CURSOR_BIN || resolveBin('cursor-agent'), ['-p', '--output-format', 'stream-json', '--model', s.model, '--force', '--trust',
    '--workspace', home(s.cwd), ...(r.cursorSession ? ['--resume', r.cursorSession] : []), '--', prompt],
  { cwd: home(s.cwd), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...buildEnv(), AGENTS_ID: s.id, AGENTS_NODE: process.execPath, SQUIGGLES_HOME: DATA } }, { cli: 'cursor', missing: 'cursor-agent not found: install the Cursor CLI' });
  let lastText = '', ended = false, stopped = false, done = null;
  const stderr = cursorStderr((text) => emit(s.id, { k: 'log', text }));
  const end = (text, err, subtype) => {
    if (ended) return; ended = true; r.proc = null; turnEnded(s, text, err, subtype);
    if (r.queue?.length) { const q = r.queue.splice(0); saveState(); send(s.id, q.join('\n\n'), 'harness', { replay: true, priv: r.priv }); }
  };
  r.proc = { pid: proc.pid, kill: () => { stopped = true; proc.kill('SIGTERM'); }, removeAllListeners() {} };
  let buf = '';
  proc.stdout.on('data', (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.type === 'system' && m.session_id && m.session_id !== r.cursorSession) { r.cursorSession = m.session_id; saveState(); }
      else if (m.type === 'assistant') {
        const t = (m.message?.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n').trim();
        if (t) { lastText = t; emit(s.id, { k: 'say', text: t }); }
      } else if (m.type === 'tool_call') {
        const [name, c] = cursorCall(m.tool_call), a = c.args || {}, kind = cursorKind(name), tid = m.call_id;
        if (m.subtype === 'started') {
          const ev = { k: 'tool', tid, name: name.replace(/ToolCall$/, ''), kind };
          if (kind === 'cmd') ev.text = shortEv(a.command);
          else if (kind === 'search' || kind === 'tool') ev.arg = maskCut(JSON.stringify(a), 300);
          else Object.assign(ev, { file: a.path, text: kind === 'write' ? shortEv(a.streamContent || a.fileText) : undefined });
          emit(s.id, ev);
        } else if (m.subtype === 'completed') {
          const res = c.result || {}, o = res.success || res.failure || {};
          const text = res.error?.errorMessage || res.error?.modelVisibleError || res.error?.error || res.rejected?.reason || o.interleavedOutput || [o.stdout, o.stderr].filter(Boolean).join('\n') || o.content || o.message || o.diffString || (res.success ? '' : maskCut(JSON.stringify(res), 2000));
          emit(s.id, { k: 'out', tid, text: shortEv(text), err: !res.success, imgs: [] });
          if (++r.turns >= cap) { stopped = 'cap'; proc.kill('SIGTERM'); }
        }
      } else if (m.type === 'result') {
        done = m; const u = m.usage || {};
        r.usage = { in: (r.usage?.in || 0) + (u.inputTokens || 0), out: (r.usage?.out || 0) + (u.outputTokens || 0) };
        emit(s.id, { k: 'log', text: `cursor tokens: ${u.inputTokens || 0} in (${u.cacheReadTokens || 0} cached), ${u.outputTokens || 0} out` });
      }
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', stderr.push);
  proc.on('error', (e) => stderr.push((e.code === 'ENOENT' ? 'cursor-agent not found: install the Cursor CLI' : e.message) + '\n'));
  afterCursorExit(proc, (code, forced) => {
    const msg = stderr.summary(done?.result, code, forced);
    if (stopped === 'cap') return end(lastText, true, 'error_max_turns');
    if (stopped) return end(lastText, true, 'interrupted');
    if (done && !done.is_error) return end(String(done.result || lastText).trim(), false);
    emit(s.id, { k: 'log', text: shortEv(msg) });
    end(msg, true, /429|rate limit|usage limit|quota|limit reached|out of usage/i.test(msg) ? 'provider_limit' : undefined);
  });
}
// from 'owner' means a person on the page; human says which one (humans.json), and the squiggle reads 'From <name>: '.
// ch: the Chat channel a post came from ('team', 'goal:<id>', ...), kept on the shown line so the channel can read it back.
function send(id, text, from = 'owner', { replay = false, human, images = [], asker, slot = false, ch, context = '', priv = [], relay = '', late = false, via = '' } = {}) {
  const s = loadSquiggle(id);
  if (!s) throw new Error(`no squiggle ${id}`);
  const r = R(id);
  if (r.status !== 'working' && s.cwd && !fs.existsSync(home(s.cwd))) {
    const why = `its folder is gone: ${s.cwd}. Point it at one that exists: set ${id} cwd <path>`;
    emit(id, { k: 'log', text: why, priv: audience.privOf(ch, from === 'owner' ? human || 'owner' : '') }); return setStatus(id, 'error', why);
  }
  // A wake keeps its ⟨wake due⟩ token through the slot and restart queues; what's shown or sent is stamped now.
  const raw = text; text = stampWake(text);
  // Who may read this, and so its answer: a turn has one audience, and what doesn't fit the running one waits for its end.
  priv = union(audience.privOf(ch, from === 'owner' ? human || 'owner' : ''), priv); // a person's 1:1 is theirs
  const said = { k: 'user', text, from, ...(human && { human }), ...(images.length && { imgs: images.map((f) => `/files/${f}`) }), ...(ch && { ch }), priv };
  if (r.status === 'working' && !audience.joins(r.priv, priv, from, from === 'owner' ? human || 'owner' : from)) {
    (r.after ||= []).push({ text: raw, from, human, images, asker, ch, context, priv, relay }); saveState();
    if (!replay) { emit(id, { ...said, wait: true }); emit(id, { k: 'log', text: 'read when this turn ends', priv }); }
    return;
  }
  if (r.status === 'working') fromRun(r, priv); // a person joining an open turn makes the rest of it theirs
  if (late && r.status !== 'working') emit(id, { k: 'start', from, text, ...(human && { human }), ...(ch && { ch }), priv }); // its own line was shown when it came; this opens the turn for Chat
  const fresh = !replay || late;
  if (relay) (r.relay ||= []).push(relay); // the chat this turn's answer goes back to
  // Who asked this turn (Proactive): the user, a person, the lead, or a non-scheduled wake. Tasks filed while it runs are theirs, not the squiggle's own idea.
  if (fresh && r.status !== 'working') { r.asked = []; charterAtStart(s); dirtySnapshot(id, home(s.cwd), DATA); } // checked again at turn end
  asker ||= askerOf(from, human, id);
  if (asker) (r.askedBy ||= {})[asker] = Date.now(); // outlives the turn, so a later turn can still file the ask
  if (s.lead && from === 'owner' && fresh) {
    r.userAt = Date.now(); // team reports hold while the user talks with the lead
    r.firstUserAt ??= r.userAt;
  }
  if (asker && !(r.asked ||= []).includes(asker)) r.asked.push(asker);
  // A person who wrote this squiggle in its DM (or #lead) gets the DM back in their sidebar when the reply lands.
  if (fresh && from === 'owner' && (!ch || ch === 'dm:' + id || (s.lead && ch === 'lead')) && !(r.dmFrom ||= []).includes(human || 'owner')) r.dmFrom.push(human || 'owner');
  // A pending restart waits for everyone to be idle; new turns would starve it (a report wakes the lead, the lead wakes someone).
  // So a turn that would start now is held in state and sent after the restart. Messages to a squiggle mid-turn still go through.
  if (restartPending && r.status !== 'working' && hold.holding()) {
    r.lastWake = now(); (persisted['*held'] ||= []).push({ id, text: raw, from, human, images, ch, ...(context && { context }), ...(priv.length && { priv }) }); saveState();
    if (from === 'owner') { clearTimeout(hold.t); hold.t = setTimeout(capHold, hold.held()); }
    if (!replay) emit(id, said); emit(id, { k: 'log', text: 'held until the restart', priv });
    setTimeout(maybeRestart, 500); return;
  }
  // Provider slots (slots.mjs): a turn that would start on a full provider waits in line. Mid-turn messages, the lead and you go through.
  if (!slot && r.status !== 'working' && !s.lead && from !== 'owner') {
    const key = slotKey(providerOf(s)), max = limitOf(roomCfg(), key), busy = slotsBusy(key);
    if (max && busy >= max) {
      enqueue(persisted['*slots'] ||= [], { id, key, rank: rankOf(from, listSquiggles().find((x) => x.lead)?.id), at: Date.now(), text: raw, from, human, images, asker, ch, ...(context && { context }), ...(priv.length && { priv }) });
      if (!replay) emit(id, said);
      emit(id, { k: 'log', text: `waiting for a ${key} slot (${busy} of ${max} busy)`, priv });
      setStatus(id, r.status, `waiting for a ${key} slot`); broadcast('*room', { k: 'room', action: 'slots' });
      return;
    }
  }
  const who = from === 'owner' && (humans.all().find((h) => h.id === (human || 'owner')) || { id: human, name: human });
  const leadId = listSquiggles().find((x) => x.lead)?.id, peer = from === 'terminal' ? 'a terminal or detached process' : via || loadSquiggle(from)?.name; // via: a hub's squiggle, by name
  // context: what the squiggle reads beside the message, not shown in its chat (a channel's last lines).
  let content = labelled(text, { from, who: who?.name, leadId, name: peer }) + context + (images.length ? `\n\n(Attached: ${images.map((f) => path.join(FILES, f)).join(', ')})` : '');
  const shown = { ...said, ...(who && { human: who.id }) };
  // Mid-turn: the owner hears at once that it landed, and the squiggle answers it before carrying on.
  const midTurn = (claude) => {
    if (r.status !== 'working' || !who || replay) return;
    if (claude && r.mid) { // what's running moves to the background, so the message is read now
      const now = midturn.asked(r.mid), m = midturn.stillMoved(r.mid), st = r.step;
      emit(id, { k: 'log', text: `${s.name || id} is mid-turn${st ? ` (${st.what})` : ''}; ${now ? 'that moves to the background, and this is answered now' : m ? 'that runs on in the background, and this is answered now' : 'reads this next and answers first'}` });
      content += midturn.MOVE_NOTE; if (now) moveNow(id);
      return;
    }
    const st = r.step, mins = st && Math.floor((Date.now() - st.at) / 60000);
    emit(id, { k: 'log', text: `${s.name || id} is mid-turn${st ? ` (${st.what}${mins ? `, ${mins} min` : ''})` : ''}; reads this after that step and answers first` });
    content += '\n\n(Sent while you were mid-turn: answer this first, in a few words, then carry on.)';
  };
  const busy = r.status === 'working' && r.proc;
  if (!busy && providerOf(s) && r.proc?.stdin) {
    const previous = r.proc; r.proc = null; r.compacting = false; previous.kill('SIGTERM');
  }
  if (!busy && !providerOf(s) && r.cx) {
    const previous = r.cx; r.cx = null; previous.on = null; previous.proc.kill('SIGTERM');
  }
  if (busy ? !r.proc.stdin : providerOf(s)) {
    if (!replay) emit(id, shown);
    if (r.proc) {
      midTurn();
      // Mid-turn: steer the running turn; if it can't take input yet, the message waits for the next turn.
      const queue = () => { (r.queue ||= []).push(content); saveState(); emit(id, { k: 'log', text: 'queued for the next turn' }); };
      if (r.proc.steer) r.proc.steer(content).catch(queue); else queue();
      return;
    }
    const p = providerOf(s);
    if (p === 'unknown') { const why = `No signed-in CLI offers ${s.model} now. Pick another model in ${s.name || id}'s sheet, or run providers look`; emit(id, { k: 'log', text: why }); return setStatus(id, 'error', why); }
    if (p === 'cursor' && !cursorFenced()) { const why = `Cursor fence missing from ${CURSOR_HOOKS}: run node ${path.join(ROOT, 'cursor', 'install.mjs')}`; emit(id, { k: 'log', text: why }); setStatus(id, 'idle', why); return; }
    if (r.status !== 'working') r.priv = priv;
    r.lastWake = now(); r.turns = 0; r.board0 = ownNotes(id);
    setStatus(id, 'working', '');
    const pics = images.filter(isImage); // other providers take images only; PDFs and text reach them by path
    // The lead starts in the home folder, which a jailed CLI can't have (all of it would be writable): there it works from its own.
    const at = s.lead && home(s.cwd) === os.homedir() ? { ...s, cwd: sqDir(id) } : s;
    try { return p === 'pi' ? piTurn(at, content, pics) : p === 'cursor' ? cursorTurn(at, content) : p === 'muse' ? museTurn(at, content, pics) : codexTurn(s, content, pics); }
    catch (e) { r.proc = null; emit(id, { k: 'log', text: shortEv(e.message) }); return turnEnded(s, e.message, true); } // ends like a Codex start failure
  }
  if (r.status !== 'working') r.priv = priv;
  if (r.proc && r.status !== 'working' && r.sig !== launchSig(s)) { const old = r.proc; r.proc = null; old.kill('SIGTERM'); emit(id, { k: 'log', text: 'settings changed: relaunching' }); }
  if (!r.proc) launch(s);
  r.lastWake = now(); r.turns = 0; r.board0 = ownNotes(id);
  if (!replay) emit(id, shown);
  midTurn(true);
  setStatus(id, 'working', '');
  r.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: images.length ? [{ type: 'text', text: content }, ...images.map(imageBlock).filter(Boolean)] : content } }) + '\n');
}
// Messages that waited for a turn with other readers to end, in order; one that still doesn't fit waits again.
function drainAfter(id) {
  const r = R(id), q = r.after; if (!q?.length || r.status === 'working') return;
  delete r.after; saveState();
  for (const { text, from, ...o } of q) try { send(id, text, from, { ...o, replay: true, late: true }); } catch (e) { console.error('after', id, e.message); }
}
// Chat attachments: attach.mjs saves them under files/ and builds Claude's image and document blocks.
const attach = createAttach(FILES), saveImage = attach.save, imageBlock = attach.block;

// @mentions in a chat: "@lead" or "@<id or name>" in a message to one squiggle also goes to the mentioned one,
// with the chat's last few lines; its reply at the end of that turn is posted back into the original chat.
function relayMentions(id, text, from, human) {
  const s = loadSquiggle(id), all = listSquiggles(), lead = all.find((x) => x.lead);
  const find = (w) => (w === 'lead' ? lead : all.find((x) => x.id === w || x.name.toLowerCase() === w));
  const ids = [...new Set([...String(text || '').matchAll(/@([\w-]+)/g)].map((m) => find(m[1].toLowerCase())?.id).filter((m) => m && m !== id && m !== from))];
  if (!ids.length) return;
  const hn = humans.all().find((h) => h.id === (human || 'owner'))?.name;
  const who = from === 'owner' ? (hn && hn !== 'You' ? hn : USER) : loadSquiggle(from)?.name || from, Who = who[0].toUpperCase() + who.slice(1);
  const lines = tailEvents(id, 80).filter((e) => (e.k === 'user' && e.from !== 'harness') || e.k === 'say'), me = from === 'owner' ? human || 'owner' : from;
  const line = (e) => `${e.k === 'say' ? (e.by ? loadSquiggle(e.by)?.name || e.by : s.name) : e.from === 'owner' ? User : e.from}: ${e.text.replace(/\s+/g, ' ').slice(0, 300)}`;
  for (const m of ids) {
    // A private channel's lines go along only when both the one named and the one asking are in it.
    const mine = lines.filter((e) => audience.sees(e.priv, m) && audience.sees(e.priv, me)).slice(-7, -1), recent = mine.map(line).join('\n');
    send(m, `${Who} mentioned you in their chat with ${s.name}.${recent ? `\n\nRecent lines:\n${recent}` : ''}\n\n${Who}: ${text}\n\nReply to ${who} in plain words. Your reply at the end of this turn is posted in that chat.`, 'mention', { asker: from === 'owner' ? askerOf(from, human, m) : '', relay: id, priv: union(...mine.map((e) => e.priv)) }); // only a person's mention is an ask
  }
}

// Shared screen in a 1:1: what a squiggle pins beside its chat until it (or the user) closes it or pins something else.
// diff <task> from the merge queue, url <http(s) page> in a frame, file <path> (text, or an image), off.
const SCREEN_MAX = 400000, IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const VIDEO = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
const liveScreen = new Map(), mediaFile = new Map(), liveFeeds = new Map(), reader = screenReader({ port: PORT });
// One window kept live. The first capture names it; later ones follow that window id, so a second window of the app can't take over.
async function liveShot(id, target, ms) {
  const run = reader.run, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
  let follow = String(target || '').trim(), first;
  if (!follow) throw new Error('screen window <windowId|app> --live: name one window; the whole display only with --display');
  const capture = async () => {
    const f = path.join(dir, 'frame.png');
    try { const v = JSON.parse(await run(['capture', follow, f])); if (!first) { first = v; if (follow !== '--display') follow = String(v.id); } return fs.readFileSync(f); }
    finally { fs.rmSync(f, { force: true }); }
  };
  const feed = liveFeed({ ms, capture }), t = await feed.tick();
  if (t.error || !feed.png()) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error(t.error || 'no frame'); }
  feed.dir = dir;
  return { feed, title: target === '--display' ? 'Whole display' : `${first.app}${first.title ? `: ${first.title}` : ''}` };
}
const endFeed = (id) => { const f = liveFeeds.get(id); if (f) { liveFeeds.delete(id); fs.rmSync(f.dir, { recursive: true, force: true }); } };
async function screen(id, { kind, arg, by, rings, title, ms } = {}) {
  let ev;
  if (kind === 'live') {
    if (!(Number(ms) > 0 && Number(ms) <= LIVE_MAX)) throw new Error('live takes ms up to 10 minutes');
    const { feed, title: t } = await liveShot(id, arg, Number(ms));
    endFeed(id); liveFeeds.set(id, feed);
    const ts = Date.now(), ev = { ts, k: 'screen', kind: 'image', title: t, url: `/api/squiggles/${encodeURIComponent(id)}/frame?s=${ts}&v=1`, live: { until: feed.until }, ...(by && { by }) };
    liveScreen.set(id, ev); emit(id, ev, { k: 'screen', kind: 'image', title: t, ...(by && { by }), gone: true });
    return { ok: true, kind: 'live', title: t, until: feed.until };
  }
  endFeed(id); // anything else pinned (or off) ends a live window
  // Rings on a copy, then shown like any picture. The route already checked the source path as a file read.
  if (kind === 'annotate') {
    const src = path.resolve(home(String(arg || '')));
    if (!IMG[path.extname(src).toLowerCase()] || !fs.statSync(src).isFile()) throw new Error('annotate takes a png, jpg, gif or webp picture');
    const out = await annotate(src, rings, path.join(RUNS, 'screens'));
    return { ...(await screen(id, { kind: 'file', arg: out, by })), path: out };
  }
  if (kind === 'off') ev = { k: 'screen', kind: 'off' };
  else if (kind === 'diff') { const d = await board.mergeDiff(String(arg || '')); ev = { k: 'screen', kind, title: `${d.id} · ${path.basename(d.repo)}:${d.branch}`, stat: d.stat, text: d.diff.slice(0, SCREEN_MAX), cut: d.diff.length > SCREEN_MAX }; }
  else if (kind === 'url') { const u = new URL(String(arg || '')); if (!/^https?:$/.test(u.protocol)) throw new Error('url must be http or https'); ev = { k: 'screen', kind, title: u.href, url: u.href }; }
  else if (kind === 'file') {
    const f = path.resolve(home(String(arg || ''))), ext = path.extname(f).toLowerCase(), st = fs.statSync(f);
    if (!st.isFile()) throw new Error('not a regular file');
    // Videos stream from the file through /api/squiggles/<id>/media (Range requests); the path stays on the server.
    if (VIDEO[ext]) ev = { k: 'screen', kind: 'video', title: path.basename(f), file: f, type: VIDEO[ext] };
    else if (IMG[ext]) { if (st.size > 5e6) throw new Error('image over 5 MB'); ev = { k: 'screen', kind: 'image', title: String(title || '').slice(0, 200) || path.basename(f), url: `data:${IMG[ext]};base64,${fs.readFileSync(f).toString('base64')}` }; }
    else {
      if (st.size > SCREEN_MAX * 4) throw new Error(`file over ${SCREEN_MAX * 4 / 1e6} MB`);
      const fd = fs.openSync(f, 'r'), buf = Buffer.alloc(Math.min(st.size, SCREEN_MAX));
      try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
      ev = { k: 'screen', kind, title: f.replace(os.homedir(), '~'), text: buf.toString('utf8'), cut: st.size > SCREEN_MAX };
    }
  } else throw new Error('screen diff <task> | url <url> | file <path> | annotate <picture> --ring n,x,y | off');
  // Content goes out live only; the transcript keeps {kind,title}, and the full event stays in memory for reloads.
  ev = { ts: Date.now(), ...ev, ...(by && { by }) };
  if (ev.kind === 'video') { const { file, ...pub } = ev; mediaFile.set(id, file); ev = { ...pub, url: `/api/squiggles/${encodeURIComponent(id)}/media?v=${ev.ts}` }; }
  if (ev.kind === 'off') { liveScreen.delete(id); mediaFile.delete(id); emit(id, ev); } else { liveScreen.set(id, ev); emit(id, ev, { k: 'screen', kind: ev.kind, title: ev.title, ...(by && { by }), gone: true }); }
  return { ok: true, kind: ev.kind, title: ev.title || '' };
}

// The shared video, with Range support so the player can seek and Safari plays it.
function serveMedia(req, res, f) {
  let st; try { st = f && fs.statSync(f); } catch {}
  if (!st?.isFile()) { res.writeHead(404); return res.end(); }
  const type = VIDEO[path.extname(f).toLowerCase()], m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m || (!m[1] && !m[2])) { res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes', 'cache-control': 'no-store' }); return fs.createReadStream(f).on('error', () => res.destroy()).pipe(res); }
  let a = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2])), z = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
  if (a >= st.size || a > z) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
  res.writeHead(206, { 'content-type': type, 'content-length': z - a + 1, 'content-range': `bytes ${a}-${z}/${st.size}`, 'accept-ranges': 'bytes', 'cache-control': 'no-store' });
  fs.createReadStream(f, { start: a, end: z }).on('error', () => res.destroy()).pipe(res);
}

function wake(id, why = 'scheduled', asker = '', due = 0, pre = '') {
  const s = loadSquiggle(id);
  if (!s || R(id).status === 'working') return false;
  // Once a week a scheduled wake (or `wake <id> dream`) checks the squiggle's notes against its transcript instead.
  if (why === 'dream' || (why === 'scheduled' && dreamDue(R(id), id))) {
    R(id).dreamAt = new Date().toISOString(); saveState();
    send(id, dreamPrompt({ id, at: wakeToken(due), cli: `node ${ROOT}/bin/agents.mjs`, runs: RUNS, maxTurns: s.maxTurns ?? 40 }), 'harness', { asker });
    return true;
  }
  let news = []; try { news = board.suggestionNews(id); } catch {}
  let redo = ''; try { redo = rewriteBrief(board.view(), id, s.lead, USER); } catch {}
  send(id, `Wake (${why}), ${wakeToken(due)}. Read your charter and the end of your journal, decide the single most valuable thing to do now, do it, verify it, append a dated journal entry, then end with a status line. You have ${s.maxTurns ?? 40} turns this wake; journal findings as you confirm them.${limitOf(roomCfg(), slotKey(providerOf(s))) ? ' Your provider runs a few turns at a time, so your next turn may start much later: leave work resumable, and file a wait rather than checking back.' : ''}${news.length ? `\n\nYour suggestions, decided by the lead:\n${news.map((x) => `- ${x}`).join('\n')}` : ''}${redo ? `\n\n${redo}` : ''}${pre ? `\n\nA quick pre-check found: ${pre}` : ''}${why === 'burn' ? `\n\n${BURN_TEXT}` : ''}${s.lead ? leadStuck() : ''}`, 'harness', { asker });
  return true;
}

// Once a week the team report carries the big ideas the team has weighed in on.
function ideasDigest() { try { if (!ideasDue(persisted)) return; persisted['*ideasAt'] = new Date().toISOString(); saveState(); const b = ideasBrief(board.view(), Date.now(), (x) => loadSquiggle(x)?.name || x, USER); if (b) { inbox.push(`[Harness · BIG IDEAS] ${b}`); flushInbox(); } } catch (e) { console.error('ideas digest', e.message); } }
// A person asked for a note when its asker isn't a squiggle: the owner, or someone they added.
const stuckNow = () => { const sq = listSquiggles(); return stuckList({ tasks: board.view(), holds: (board.goals().hold || []).map((g) => g.id), paused: sq.filter((x) => x.paused).map((x) => x.id), byPerson: (a) => !sq.some((x) => x.id === a),
  failed: sq.filter((x) => !x.paused && R(x.id).status === 'error').map((x) => ({ id: x.id, at: Date.parse(R(x.id).lastWake || 0) || Date.now(), text: R(x.id).note || 'its last turn failed' })) }); };
const leadStuck = () => { try { const b = stuckBrief(stuckNow()); return b ? `\n\n${b}` : ''; } catch { return ''; } };

const quietSigOf = (s) => { try { return quietSig(s.id, board.view(), readText(path.join(sqDir(s.id), 'charter.md'))); } catch { return ''; } };
const ownNotes = (id) => { try { return Object.fromEntries(board.view().filter((t) => t.owner === id).map((t) => [t.id, `${t.status}\n${t.note || ''}`])); } catch { return {}; } };
// What a capped squiggle managed to save this wake: its journal's last entry heading and the notes it moved.
function lastSaved(s) {
  const since = Date.parse(R(s.id).lastWake) || 0, out = [];
  try {
    const j = path.join(sqDir(s.id), 'journal.md');
    if (fs.statSync(j).mtimeMs >= since) out.push(`journal: ${(fs.readFileSync(j, 'utf8').match(/^#+ .*$/gm) || []).pop()?.replace(/^#+\s*/, '') || 'updated'}`);
  } catch {}
  try {
    const was = R(s.id).board0 || {}, moved = Object.entries(ownNotes(s.id)).filter(([id, v]) => was[id] !== v).map(([id, v]) => `${id} ${v.split('\n')[0]}`);
    if (moved.length) out.push(`board: ${moved.join(', ')}`);
  } catch {}
  return out.length ? `last saved ${out.join('; ')}` : 'nothing saved this wake';
}

// Reports that need the lead's attention, delivered together whenever the lead is free.
const inbox = persisted['*inbox'] ||= []; // saved, so reports held for the user's quiet survive a restart
// r.charterAt is the last approved charter, saved with the runtime state. A charter.md that changed between turns
// (a job a past turn left running, or an edit across a restart) is put back before the turn starts.
function charterAtStart(s) {
  const r = R(s.id), f = path.join(sqDir(s.id), 'charter.md'), disk = readText(f);
  if (charterStart({ approved: r.charterAt, disk, lead: !!s.lead }) === 'adopt') { r.charterAt = disk; saveState(); return; }
  fs.writeFileSync(f, r.charterAt);
  emit(s.id, { k: 'log', text: 'charter.md changed between turns; put back' });
  inbox.push(`[${s.name} · CHARTER] charter.md changed between turns; put back:\n${charterDiff(r.charterAt, disk)}`);
  flushInbox();
}
// A charter.md the squiggle rewrote with file tools gets the update route's rule: kept and shown to the lead when the
// user or the lead asked this turn, otherwise put back.
function charterAtEnd(s) {
  const r = R(s.id), f = path.join(sqDir(s.id), 'charter.md'), after = readText(f), before = r.charterAt;
  const leadId = listSquiggles().find((x) => x.lead)?.id || '', act = charterEdit({ before, after, askers: r.asked || [], leadId, lead: !!s.lead });
  r.charterAt = after;
  if (act === 'keep') return saveState();
  const diff = charterDiff(before, after);
  if (act === 'revert') { fs.writeFileSync(f, before); r.charterAt = before; emit(s.id, { k: 'log', text: `charter edit put back: ${USER} or the lead didn't ask for it this turn` }); }
  saveState();
  inbox.push(act === 'revert' ? `[${s.name} · CHARTER] edited its own charter.md unasked; put back:\n${diff}` : `[${s.name} · CHARTER] rewrote its own charter.md (asked by ${r.asked.join(', ')}):\n${diff}`);
  flushInbox();
}
// The failure's first line rides on the note, so the board says why without opening the run log.
const failNote = (text) => { const l = String(text || '').split('\n').map((x) => x.trim()).find(Boolean); return l ? `turn failed: ${l.slice(0, 200)}` : 'turn failed'; };
// Blocked on a teammate (blocked.mjs): the harness hands them the request and the sender waits on them. blockedTo is '' when
// it's the lead's to sort out: nobody or several named, the lead, a paused teammate, or two squiggles waiting on each other.
const askedLately = (id, to) => (R(id).blockedLog || []).some((x) => x.to === to && x.at >= Date.now() - REPEAT_MS);
function blockedTo(s, note) {
  const team = listSquiggles(), to = blockedOn(note, team, s.id), t = to && team.find((x) => x.id === to);
  return !t || t.lead || t.paused || (askedLately(s.id, to) && askedLately(to, s.id)) ? '' : to;
}
// One request is told once. The lead hears a repeat again on the next wake; a teammate after REPEAT_MS.
function blockedNew(s, to, note) {
  const r = R(s.id), at = Date.now(), log = (r.blockedLog || []).filter((x) => x.at >= at - REPEAT_MS);
  const fresh = !toldAlready(log, to, note, to === 'lead' ? Date.parse(r.lastWake || 0) || 0 : 0);
  r.blockedLog = fresh ? [...log, { to, text: String(note).slice(0, 500), at }] : log; saveState();
  return fresh;
}
// The lead's chat has other readers, so a private turn's report says only that it ended.
const PRIVATE_NOTE = (s, priv) => `(from a ${audience.channel(priv) ? 'private channel' : '1:1'}; ask ${s.name})`;
function askTeammate(s, to, note, task) {
  if (!blockedNew(s, to, note)) return;
  try { send(to, blockedAsk(s, note, task), s.id, { priv: R(s.id).priv }); } catch (e) { console.error('blocked ask', s.id, to, e.message); inbox.push(`[${s.name} · BLOCKED] ${R(s.id).priv?.length ? PRIVATE_NOTE(s, R(s.id).priv) : note} (couldn't reach ${to}: ${e.message})`); flushInbox(); }
}
// What a turn said reaches whoever asked: relayed squiggles and the DMs of people who wrote.
function answered(s, text, isError) {
  const relay = R(s.id).relay; if (relay?.length && !isError && text?.trim()) { delete R(s.id).relay; saveState(); const said = s.lead ? unstale(s.id, text) : text; if (said.trim()) for (const t of new Set(relay)) emit(t, { k: 'say', text: said, by: s.id, priv: R(s.id).priv || [] }); }
  { const r = R(s.id), to = r.dmFrom || []; delete r.dmFrom; if (!isError && text?.trim()) { let ch = false; for (const h of to) ch = chatLists.touch(h, s.lead ? 'lead' : 'dm:' + s.id).changed || ch; if (ch) chatListsChanged(); } }
}
// A person's answer doesn't wait for a long command (midturn.mjs).
const HELD_MS = Number(process.env.SQUIGGLES_HELD_MS) || 60000; // tests only shorten it
function moveNow(id) { const r = R(id); r.proc?.stdin.write(JSON.stringify(midturn.moveRequest(r.mid, `move-${Date.now()}`)) + '\n'); }
function holdTurn(s, text) {
  const r = R(s.id); unhold(r); r.held = { text };
  answered(s, text, false);
  r.step = midturn.stillMoved(r.mid); setStatus(s.id, 'working', '');
}
function unhold(r) { clearTimeout(r.heldT); delete r.heldT; delete r.held; }
// The moved command ended and the CLI started no turn for it: end with what was said, or the squiggle would look busy forever.
function heldOver(id, proc) {
  const r = R(id), s = loadSquiggle(id), text = r.held?.text; if (!r.held) return;
  unhold(r); if (!s || r.proc !== proc || r.status !== 'working') return;
  turnEnded(s, statusLine(text)?.status === 'waiting' ? 'IDLE: its background command ended with nothing more said' : text, false, 'success');
}
function turnEnded(s, text, isError, subtype) {
  const p = providerOf(s), reset = !p && parseReset(text); if (reset) limitHit(reset);
  const limited = !p && limit.until && (reset || isError);
  if (!p && limit.until && !limited) limitLifted(); // a Claude turn went through: that, not the stated reset, ends it
  const st = subtype === 'provider_limit' ? { status: 'idle', note: `${p} usage limit; next wake tries again` }
    : subtype === 'capacity' ? { status: 'waiting', note: `model at capacity, retrying at ${hhmm(R(s.id).capAt)} (try ${R(s.id).capTries} of 3)` }
    : limited ? { status: 'idle', note: `session limit (stated reset ${hhmm(limit.until)}); next wake tries again` }
    : subtype === 'interrupted' ? { status: 'idle', note: 'stopped' }
    : subtype === 'error_max_turns' ? { status: 'error', note: `hit the turn cap (${s.maxTurns ?? 40}); ${lastSaved(s)}; fresh process next wake` }
    : isError ? { status: 'error', note: failNote(text) } : statusLine(text) || { status: 'idle', note: '' };
  // A BLOCKED report naming the user isn't a status they read: it ends idle and says where requests go.
  Object.assign(st, blockedReport(st, CONFIG.userName));
  const mate = st.status === 'blocked' && blockedTo(s, st.note);
  if (mate) Object.assign(st, { status: 'waiting', note: `on ${loadSquiggle(mate).name}: ${st.note}`, ask: st.note });
  // WAITING needs a wait the harness checks, an ask or pick the user answers, or a background run or subagent of its own the CLI wakes it from.
  if (st.status === 'waiting' && !mate && subtype !== 'capacity') { const asked = blockedOn(st.note, listSquiggles(), s.id); let on = asked && askedLately(s.id, asked) ? asked : ''; try { on ||= waitingOn({ by: s.id, since: R(s.id).lastWake, waits: waits.list({ all: true, by: s.id }), asks: asks.list(), picks: picks.list({ all: true }) }); } catch {} if (!on && !ownRuns(R(s.id))) Object.assign(st, { status: 'blocked', note: `said WAITING but filed no wait: ${st.note}` }); }
  R(s.id).lastEnd = now();
  // What the next scheduled wake compares against (quiet.mjs). Only a turn that ended on its own status line counts.
  Object.assign(R(s.id), { endStatus: ownEnd(isError, subtype, limited) ? st.status : '', quietSig: quietSigOf(s) });
  charterAtEnd(s);
  { const r = R(s.id), u = r.usage || {}, m = r.usageMark || {};
    const sp = r.spent || (r.usageMark ? { in: (u.in || 0) - (m.in || 0), out: (u.out || 0) - (m.out || 0) } : {}); // no mark yet: tokens so far are all-time
    r.usageMark = { ...u }; delete r.spent;
    if (sp.in || sp.out || sp.cost) try { ledger.add({ id: s.id, wake: r.lastWake, provider: p || 'claude', model: modelFor(s), ...sp }); } catch {} }
  answered(s, text, isError);
  const own = st.status === 'done' && !s.lead ? ownTasks(s.id, R(s.id).lastWake) : [];
  emit(s.id, { k: 'end', status: st.status, note: st.note, ...(own.length && { proactive: own }) });
  setStatus(s.id, st.status, st.note, own);
  if (mate) askTeammate(s, mate, st.ask);
  if (!s.lead && st.status !== 'idle' && st.status !== 'waiting') {
    if (st.status !== 'blocked' || blockedNew(s, 'lead', st.note)) inbox.push(`[${s.name} · ${own.length ? `PROACTIVE (${own.join(', ')}, its own idea)` : st.status.toUpperCase()}] ${R(s.id).priv?.length ? PRIVATE_NOTE(s, R(s.id).priv) : st.note}`);
    flushInbox();
  }
  if (s.lead) flushInbox();
  if (!R(s.id).after?.length) compactNow(s, st.status, ownEnd(isError, subtype, limited));
  drainSlots();
  setTimeout(maybeRestart, 1000);
}
// Compact the conversation while its cache is warm, when the next wake will find it expired (compact.mjs).
function compactNow(s, endStatus, own) {
  const r = R(s.id);
  let nextDue = null;
  try { const w = s.wakes && parseWakes(s.wakes), last = Date.parse(r.lastWake || 0) || 0;
    nextDue = w ? wakeDue(w, { last, lastEnd: Date.parse(r.lastEnd || 0) || 0, endStatus, now: Date.now() }) : s.every > 0 ? dueAt(s.id, s.every, last) : null; } catch {}
  if (!compactAtEnd({ claude: !providerOf(s), lead: s.lead, alive: !!r.proc?.stdin?.writable, own, endStatus, ctx: r.ctx, nextDue })) return;
  r.compacting = true;
  emit(s.id, { k: 'log', text: `compacting ${Math.round(r.ctx / 1000)}k tokens while the cache is warm` });
  try { r.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: COMPACT_PROMPT } }) + '\n'); } catch { r.compacting = false; }
}
function flushInbox() {
  const lead = listSquiggles().find((x) => x.lead);
  saveState();
  if (!lead || !inbox.length || R(lead.id).status === 'working') return;
  // The user is talking with the lead; the batch goes once they've been quiet 15 minutes. Away 30 minutes: once an hour.
  const userAt = R(lead.id).userAt, wait = reportHoldMs(userAt, Date.now(), persisted['*reportsAt']);
  if (wait) { clearTimeout(flushInbox.t); flushInbox.t = setTimeout(flushInbox, wait + 1000); return; }
  persisted['*reportsAt'] = Date.now();
  send(lead.id, reportsText(inbox.splice(0), USER, away(userAt)), 'harness');
}

// Session limit: display info only (the stated reset is guidance the user can change; never schedule around it).
// Nothing waits on it or times off it: a limited turn just ends, the next wake tries again, and the banner clears when a Claude
// turn next succeeds. Not persisted.
const limit = { until: 0, reported: 0 }; delete persisted['*limit'];
const hhmm = (t) => (t - Date.now() > 20 * 3600000 ? new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ' ' : '') + new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function parseReset(text) {
  const m = /session limit[^\n]*?resets\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text || ''); if (!m) return 0;
  let h = Number(m[1]) % 12; if ((m[3] || '').toLowerCase() === 'pm') h += 12;
  const d = new Date(); d.setHours(h, Number(m[2] || 0), 0, 0);
  if (d.getTime() < Date.now() - 3600000) d.setDate(d.getDate() + 1);
  return d.getTime();
}
function limitHit(resetsAt) {
  const first = !limit.until; limit.until = resetsAt;
  broadcast('*room', { k: 'room', action: 'limit', value: resetsAt });
  if (first) inbox.push(`[Harness · LIMIT] Session limit hit at ${hhmm(Date.now())}; stated reset ${hhmm(resetsAt)}. Wakes carry on.`);
}
function limitLifted() { limit.until = 0; broadcast('*room', { k: 'room', action: 'limit', value: 0 }); }

// Clears what the chat window shows. The agent keeps its session and remembers everything.
function clearChat(id) { emit(id, { k: 'cleared' }); return 'cleared'; }

// Removing a squiggle archives its folder; nothing is deleted.
function removeSquiggle(id) {
  const s = loadSquiggle(id);
  if (!s) throw new Error(`no squiggle ${id}`);
  if (s.lead) throw new Error('the lead cannot be removed');
  const r = R(id);
  if (r.proc) { r.proc.removeAllListeners('exit'); r.proc.kill('SIGTERM'); }
  if (r.cx) { r.cx.on = null; r.cx.proc.kill('SIGTERM'); }
  rt.delete(id); saveState();
  fs.mkdirSync(path.join(SQ, '.archive'), { recursive: true });
  fs.renameSync(sqDir(id), path.join(SQ, '.archive', `${id}-${Date.now()}`));
  broadcast('*room', { k: 'removed', id });
  return `${s.name} removed (archived in squiggles/.archive)`;
}
// POST /api/room broadcasts only these actions and fields, as strings: no forged events, nothing that breaks the page.
const ROOM_FIELDS = { radio: [], volume: [], voices: [], chatter: [], theme: [], reactions: [], burn: [], uploads: [], autowake: [], characters: [], view: ['id'], fold: [], unfold: [], chat: ['text'], lock: [], reload: [] };
const roomEvent = (raw) => {
  const action = raw?.action;
  if (action === 'react') return { error: 'reactions go through /api/react' };
  if (typeof action !== 'string' || !Object.hasOwn(ROOM_FIELDS, action)) return { error: `room actions: ${Object.keys(ROOM_FIELDS).join(', ')}` };
  const ev = { action };
  for (const f of ['value', ...ROOM_FIELDS[action]]) {
    const v = raw[f];
    if (v == null) continue;
    if (!['string', 'number', 'boolean'].includes(typeof v)) return { error: `${f} must be text` };
    ev[f] = String(v);
  }
  return ev;
};
// A private squiggle's events skip pages opened by another squiggle (the lead excepted), as its transcript does.
function broadcast(id, ev) {
  const line = `data: ${JSON.stringify({ id, ev: maskEvent(ev) })}\n\n`, owner = eventOwner(id, ev);
  let closed;
  for (const res of clients) {
    if (res.caller && res.caller !== owner && !res.lead && (closed ??= loadSquiggle(owner)?.private === true)) continue;
    if (!ev.priv) { res.write(line); continue; }
    const e = shownTo(id, ev, res.who); if (e) res.write(`data: ${JSON.stringify({ id, ev: maskEvent(e) })}\n\n`); // a stamped line: only its readers
  }
}

// Restart without killing anyone mid-turn: wait until nobody is working, then exit; the login item starts the server again.
// Started by hand (no login item), start the replacement ourselves; it waits for this one to free the port.
let restartPending = false, quitting = false, restartBy = '';
// Server code and config as loaded: a restart with neither changed would only hold the user's chat.
const CODE_EXTRA = [path.join(DATA, 'config.json')], CODE0 = codeStamp(ROOT, CODE_EXTRA);
const hold = holdGate();
// The user's chat held past the cap: send everything held, then hold nothing for a while; the restart stays due.
function capHold() {
  if (!restartPending || !persisted['*held']?.length) return;
  hold.release(); console.log('restart hold capped: held turns sent, restart still due'); releaseHeld();
}
// With a page open, a due restart counts down 10s there (Restart now / Not yet). Not yet lets turns run again until
// the page reports the user idle 2 min, or they press Restart. No page open: restart as before.
let gate = null; // { phase: 'asking', until } | { phase: 'later', at }; gateOk skips the countdown once
let gateOk = false;
const restartState = () => ({ pending: restartPending, working: working(), ...(gate ? { phase: gate.phase, ...(gate.until ? { until: gate.until } : {}), ...(gate.at ? { at: gate.at } : {}) } : {}), by: restartBy });
function restartOp(op, by) {
  if (op === 'now') { hold.reset(); clearTimeout(gate?.t); gate = null; gateOk = true; restartBy = whoAsked(by) || restartBy || 'owner'; restartPending = true; setTimeout(maybeRestart, 100); return 'restarting as soon as nobody is mid-turn, no countdown'; }
  if (op === 'later') {
    if (!restartPending && gate?.phase !== 'later') return 'no restart is due';
    clearTimeout(gate?.t); gate = { phase: 'later', at: Date.now() }; restartPending = false; hold.reset(); releaseHeld();
    broadcast('*room', { k: 'room', action: 'restartLater' }); return `restart postponed until ${USER} is idle on the page`;
  }
  if (op === 'ready') { if (gate?.phase !== 'later') return 'nothing postponed'; gate = null; restartPending = true; setTimeout(maybeRestart, 100); return 'restart due again'; }
  throw new Error('op must be now, later or ready');
}
// Self-reported, so one short line: no control chars to forge log lines.
const whoAsked = (by) => String(by || '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 40);
const supervised = process.env.XPC_SERVICE_NAME === 'local.squiggles.server';
const working = () => [...rt.values()].filter((r) => (r.status === 'working' || r.compacting) && (r.proc || r.cx)).length;
function maybeRestart() {
  if (!restartPending || working()) return;
  if (quitting) return quitNow();
  if (!gateOk && clients.size) {
    if (gate?.phase !== 'asking') {
      gate = { phase: 'asking', until: Date.now() + 10000 };
      gate.t = setTimeout(() => { if (gate?.phase === 'asking') { gate = null; gateOk = true; maybeRestart(); } }, 10000);
      broadcast('*room', { k: 'room', action: 'restartAsk', until: gate.until });
    }
    return;
  }
  broadcast('*room', { k: 'room', action: 'restarting' });
  if (!supervised) spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'inherit', env: { ...process.env, SQUIGGLES_RESPAWN: '1' } }).unref();
  const fresh = supervised && plistChanged(Date.now() - process.uptime() * 1000); // a changed login item counts only once loaded again
  shutdown(0, false, `restart by ${restartBy || 'unknown'}${supervised ? (fresh ? ', login item loaded afresh' : '') : ', replacement started'}`);
  if (fresh) reloadItem();
}
// Quit: every squiggle process and the server end, and the login item stays off until Squiggles.app is opened
// (it deletes runs/quit, then starts the job). Held turns go out on the next start, like a restart's.
const QUIT = path.join(RUNS, 'quit');
function quit(now, by) {
  restartBy = whoAsked(by); restartPending = quitting = true;
  if (now || !working()) { quitNow(); return 'quitting now'; }
  return `quitting when ${working()} working turn${working() > 1 ? 's' : ''} finish${working() > 1 ? '' : 'es'}`;
}
function quitNow() {
  fs.writeFileSync(QUIT, new Date().toISOString() + '\n');
  broadcast('*room', { k: 'room', action: 'quit' });
  shutdown(0, true, `quit by ${restartBy || 'unknown'}`);
}
// Turns held by a pending restart go out once the new server is up, or when the user postpones it.
function releaseHeld() {
  const held = persisted['*held'] || []; delete persisted['*held']; saveState();
  const leadId = listSquiggles().find((x) => x.lead)?.id;
  for (const h of held) try { const lines = h.id === leadId && h.from === 'harness' && reportLines(h.text, USER); if (lines) { inbox.push(...lines); flushInbox(); continue; } send(h.id, h.text, h.from, { replay: true, human: h.human, images: h.images || [], ch: h.ch, context: h.context || '', priv: h.priv }); } catch (e) { console.error('held', h.id, e.message); }
}
const BOOTED = Date.now();
setTimeout(() => {
  releaseHeld(); flushInbox(); for (const x of listSquiggles()) drainAfter(x.id);
  // Asks the old server was running when it stopped.
  for (const a of asks.interrupted(BOOTED)) {
    try { send(a.by, `Your ask ${a.id} was cut off: the server restarted while it ran${a.stillRunning ? ` (pid ${a.pid} still running)` : ''}. Its output is lost. Check what it did before filing it again:\n$ ${a.cmd}`, 'harness'); } catch (e) { console.error('ask interrupted', a.id, e.message); }
  }
  broadcast('*room', { k: 'room', action: 'asks' });
}, 3000);
function shutdown(code, unload, cause) {
  logExit(cause || 'shutdown, cause not recorded');
  for (const r of rt.values()) { if (r.proc) r.proc.kill('SIGTERM'); if (r.cx) r.cx.proc.kill('SIGTERM'); if (r.caff) r.caff.kill(); }
  nightHold.stop(); kokoro.shutdown(); saveState(); tunnel?.stop();
  // KeepAlive would start a quit server again; unloading the job (which also ends this process) keeps it off.
  setTimeout(() => { if (unload && LAUNCHD) execFile('launchctl', ['bootout', `gui/${process.getuid()}/local.squiggles.server`], () => process.exit(code)); else process.exit(code); }, 300);
}

function stop(id) {
  const r = R(id);
  if (r.proc) r.proc.kill('SIGTERM');
  if (persisted['*slots'] && leave(persisted['*slots'], id)) { saveState(); broadcast('*room', { k: 'room', action: 'slots' }); }
  setStatus(id, 'idle', 'stopped');
}

// ---------- provider slots: at most N turns at once per provider (slots.mjs) ----------
const slotsBusy = (key) => listSquiggles().filter((x) => slotKey(providerOf(x)) === key && R(x.id).status === 'working').length;
const slotWaiting = (id) => !!persisted['*slots']?.some((x) => x.id === id);
function drainSlots() {
  const line = persisted['*slots']; if (!line?.length) return;
  const cfg = roomCfg(), n = line.length;
  const started = drain(line, {
    limit: (key) => limitOf(cfg, key), busy: slotsBusy,
    keyOf: (e) => { const s = loadSquiggle(e.id); return s && slotKey(providerOf(s)); },
    gone: (e) => { const s = loadSquiggle(e.id); return !s || (s.paused && e.from === 'harness'); },
    start: (e) => { saveState(); try { send(e.id, e.text, e.from, { replay: true, slot: true, human: e.human, images: e.images || [], asker: e.asker, ch: e.ch, context: e.context || '', priv: e.priv }); } catch (err) { console.error('slot', e.id, err.message); } },
  });
  if (!line.length) delete persisted['*slots'];
  if (started.length || line.length !== n) { saveState(); broadcast('*room', { k: 'room', action: 'slots' }); }
}
const slotsState = () => {
  const cfg = roomCfg(), busy = {};
  for (const x of listSquiggles()) { const k = slotKey(providerOf(x)); if (R(x.id).status === 'working') busy[k] = (busy[k] || 0) + 1; }
  return { keys: KEYS.filter((k) => (k !== 'pi' || modelsOf('pi').length) && (k !== 'cursor' || modelsOf('cursor').length) && (k !== 'muse' || modelsOf('muse').length)), limits: cfg.slots || {}, defaults: DEFAULT_SLOTS, busy, waiting: (persisted['*slots'] || []).map(({ id, key, from, at }) => ({ id, key, from, at })) };
};
function setSlots(b) {
  const slots = { ...(roomCfg().slots || {}), ...checkSlots(b) };
  for (const k of Object.keys(slots)) if (slots[k] == null) delete slots[k]; // 0 stays: no cap, over the default
  fs.writeFileSync(ROOMCFG, JSON.stringify({ ...roomCfg(), slots }, null, 2) + '\n');
  drainSlots(); return slotsState();
}

// ---------- scheduler: squiggles wake themselves on their cadence ----------
// Paused while the session limit is hit. Staggered per provider: no two squiggles on the same provider start within 2 minutes of each other. Jittered: schedule.mjs.
const dueAt = createSchedule();
const bootAt = Date.now();
function continueTasks(all) {
  if (restartPending || quitting) return;
  const tasks = board.view(), goals = board.goals();
  const busy = (s) => {
    const r = R(s.id);
    return r.status === 'working' || r.queue?.length || r.retry || r.prechecking || slotWaiting(s.id);
  };
  for (const s of all) {
    if (s.lead || s.paused || busy(s)) continue;
    const r = R(s.id);
    if (Date.now() - (Date.parse(r.lastEnd || 0) || 0) < 5000) continue;
    const next = keepGoing(r, { id: s.id, status: r.endStatus, tasks, goals, sig: quietSigOf(s) });
    if (!next) continue;
    saveState();
    if (next.start) wake(s.id, nextText(next.start));
    else tellLead(s.id, 'STALLED', r.priv?.length ? PRIVATE_NOTE(s, r.priv) : `Ended twice without moving task ${next.stalled.id}. Re-brief, split or drop it.`);
  }
  const lead = all.find((s) => s.lead && !s.paused);
  if (!lead || busy(lead)) return;
  const r = R(lead.id), sig = crypto.createHash('sha256').update(JSON.stringify([goals, tasks])).digest('hex');
  if (!beatDue(r, { sig, bootAt, working: all.some((s) => s.id !== lead.id && !s.paused && busy(s)) })) return;
  r.beat = sig;
  saveState();
  send(lead.id, BEAT_TEXT + leadStuck(), 'harness');
}
const TICK = Number(process.env.SQUIGGLES_SCHED_MS) || 30000; // tests only shorten it
setInterval(() => {
  const all = listSquiggles(), cfg = roomCfg();
  const newest = {};
  for (const s of all) { const t = Date.parse(R(s.id).lastWake || 0) || 0; const p = providerOf(s); if (!(newest[p] > t)) newest[p] = t; }
  drainSlots(); // a raised cap, or a turn that ended without turnEnded (its process died)
  const started = new Set();
  for (const s of all) {
    if (s.paused || restartPending || slotWaiting(s.id) || providerOf(s) !== 'codex') continue;
    const retry = nextRetry(R(s.id));
    if (retry) send(s.id, RETRY_TEXT, 'harness', { priv: retry.readers });
  }
  // Task continuation and heartbeat are event-driven, so cadence stagger and pre-check apply only to scheduled wakes.
  if (autoWakeEnabled(cfg)) try { continueTasks(all); } catch (e) { console.error('task continuation', e.message); }
  for (const s of all) {
    if (s.lead || s.paused || !(s.every > 0 || s.wakes) || slotWaiting(s.id)) continue;
    const p = providerOf(s), r = R(s.id);
    // Burn mode skips the stagger, the quiet skip and the pre-check; due a tick or two after the last wake (burn.mjs).
    if (burns(cfg, s, p)) { if (r.status !== 'working' && !r.prechecking && Date.now() >= burnDue(r.lastWake, 2 * TICK)) timed(`wake ${s.id}`, () => wake(s.id, 'burn')); continue; }
    if (started.has(p) || Date.now() - (newest[p] || 0) < 2 * 60000) continue;
    const last = Math.max(Date.parse(r.lastWake || 0) || 0, Date.parse(r.skipAt || 0) || 0);
    let due; try { const w = s.wakes && parseWakes(s.wakes); due = w ? wakeDue(w, { last, lastEnd: Date.parse(r.lastEnd || 0) || 0, endStatus: r.endStatus, now: Date.now() }) : null; } catch { due = null; }
    if (due == null) { if (!(s.every > 0)) continue; due = dueAt(s.id, s.every, last); }
    // Nothing new since an IDLE or WAITING end, so this wake would only re-read its context. Skip it (quiet.mjs).
    // Claude only; alwaysWake squiggles watch outside state (logs, servers, an inbox) and always run.
    // A due dream runs even when quiet; it checks notes, not news.
    const dreaming = r.status !== 'working' && Date.now() >= due && dreamDue(r, s.id);
    if (!dreaming && r.status !== 'working' && Date.now() >= due && !providerOf(s) && !alwaysWakes(s) && skipWake(r, quietSigOf(s))) { r.skipAt = new Date().toISOString(); emit(s.id, { k: 'log', text: `scheduled wake skipped: nothing new since ${r.endStatus.toUpperCase()}` }); saveState(); continue; }
    if (r.prechecking) continue;
    // After an IDLE or WAITING end, a cheap Sonnet session decides first; DEFER skips the full wake (precheck.mjs).
    if (!dreaming && r.status !== 'working' && Date.now() >= due && wantsPrecheck(r, Date.now(), p)) { started.add(p); precheck(s, r, due); continue; }
    if (r.status !== 'working' && Date.now() >= due && timed(`wake ${s.id}`, () => wake(s.id, 'scheduled', '', due))) started.add(p);
  }
}, TICK);

function precheck(s, r, due) {
  r.prechecking = true;
  const rd = (f) => readText(path.join(sqDir(s.id), f), '');
  let notes = ''; try { notes = board.view().filter((t) => t.owner === s.id && !['done', 'dropped'].includes(t.status)).map((t) => `- ${t.id} [${t.status}] ${t.title}${t.note ? `\n  ${String(t.note).slice(-400)}` : ''}`).join('\n'); } catch {}
  const mins = Math.round((Date.now() - (Date.parse(r.lastWake || 0) || 0)) / 60000);
  const prompt = precheckPrompt({ s, user: USER, charter: rd('charter.md'), journal: rd('journal.md'), notes, lastEnd: `${String(r.endStatus).toUpperCase()}${r.note ? `: ${r.note}` : ''}`, sinceWake: mins >= 120 ? `${Math.round(mins / 60)} hours` : `${mins} minutes` });
  let own = {}; try { own = JSON.parse(rd('settings.json') || '{}'); } catch {}
  runPrecheck({ prompt, settings: JSON.stringify(claudeFence(own)), cwd: home(s.cwd), env: { ...process.env, ...buildEnv(), AGENTS_ID: s.id, AGENTS_NODE: process.execPath, CLAUDE_ENV_FILE: path.join(ROOT, 'bin', 'squiggle-env.sh') } }).then((v) => {
    r.prechecking = false;
    try { ledger.add({ id: s.id, precheck: true, provider: 'claude', model: PRECHECK_MODEL, in: v.in, out: v.out, cost: v.cost }); } catch {}
    if (!v.wake) { r.skipAt = new Date().toISOString(); emit(s.id, { k: 'log', text: `scheduled wake deferred by pre-check ($${v.cost.toFixed(2)}): ${v.why}` }); saveState(); return; }
    emit(s.id, { k: 'log', text: `pre-check ($${v.cost.toFixed(2)}) woke it: ${v.why}` });
    if (!s.paused && R(s.id).status !== 'working') timed(`wake ${s.id}`, () => wake(s.id, 'scheduled', '', due, v.why));
  });
}

// ---------- waits: the harness checks a squiggle's long job and wakes it when it's over (waits.mjs) ----------
let waitTick = false;
setInterval(async () => {
  if (waitTick) return; waitTick = true;
  try {
    let st; const taskStatus = (id) => (st ??= new Map(board.view().map((t) => [t.id, t.status]))).get(id); // read once per pass
    const ended = await waits.tick({ taskStatus, skip: (id) => !!loadSquiggle(id)?.paused });
    for (const w of ended) try {
      const how = { done: 'is over', timedout: 'timed out', failed: 'could not be checked' }[w.status] || w.status;
      send(w.by, `Wait (${w.id} ${how}), ${new Date().toLocaleString()}: ${w.what}${w.task ? ` [${w.task}]` : ''}\n${w.result}\n\nPick it up from here, journal it and end with a status line.`, 'harness');
    } catch (e) { console.error('wait', w.id, e.message); }
    if (ended.length) broadcast('*room', { k: 'room', action: 'waits' });
  } catch (e) { console.error('waits', e.message); } finally { waitTick = false; }
}, 30000);

// ---------- watches: approved read-only checks; the owner wakes only when the output changes (watches.mjs) ----------
// No reentry guard: tick runs due watches side by side and skips any still running.
setInterval(async () => {
  try {
    await watches.tick({ skip: (id) => !!loadSquiggle(id)?.paused, onRunning: (n) => { watchesRunning = n; holdAwake(); }, onWake: (w) => {
      try { send(w.owner, `${w.prompt}${w.task ? `\n[${w.task}]` : ''}\n\nPick it up from here, journal it and end with a status line.`, 'harness'); } catch (e) { console.error('watch', w.id, e.message); }
      broadcast('*room', { k: 'room', action: 'watches' });
    } });
  } catch (e) { console.error('watches', e.message); }
}, 60000);

// ---------- meetings: at the start time, wake the attendees with the agenda and open the meeting view ----------
// One meeting at a time; it closes at its end time (or `meeting end`). Started occurrences are remembered so a restart doesn't repeat them.
const meetingNow = () => persisted['*meeting'] || null;
// Deferred questions: a blocked note saying "for review <meeting id or title>" joins that meeting's agenda.
function withDeferred(m) {
  let ts = []; try { ts = board.view(); } catch {}
  const keys = [m.id, m.title].filter(Boolean).map((k) => `for review ${String(k).toLowerCase()}`);
  const d = ts.filter((t) => t.status === 'blocked' && keys.some((k) => (t.note || '').toLowerCase().includes(k)));
  if (!d.length) return m;
  return { ...m, agenda: `${m.agenda ? `${m.agenda}\n` : ''}Deferred here:\n${d.map((t) => `- ${t.id} ${t.title}${t.owner ? ` (${t.owner})` : ''}`).join('\n')}` };
}
function startMeeting(m, by = 'calendar') {
  m = withDeferred(m);
  if (meetingNow()) throw new Error(`${meetingNow().title} is still on: end it first`);
  const names = m.attendees.map((id) => loadSquiggle(id)?.name || id), pres = (m.presenters || []).filter((id) => m.attendees.includes(id));
  const showtell = pres.length && meetings.all().find((x) => x.id === m.id)?.showtell;
  const cur = { id: m.id, title: m.title, agenda: m.agenda || '', attendees: m.attendees, ...(pres.length ? { presenters: pres, turn: 0 } : {}), ...(showtell ? { since: lastShow(m) } : {}), start: m.start, end: m.end, key: `${m.id}@${m.start}`, by, at: Date.now() };
  persisted['*meeting'] = cur; persisted['*started'] = [...(persisted['*started'] || []), cur.key].slice(-100); saveState();
  broadcast('*room', { k: 'room', action: 'meeting', value: cur });
  if (by === 'calendar') macAlert(`Meeting now: ${m.title}`, `${m.title} has started with ${names.join(', ')}. Join it in the room?`, true);
  const head = `Meeting now: ${m.title}, ${m.start.slice(11)} to ${m.end.slice(11)}, with ${USER} and ${names.join(', ')}.${m.agenda ? `\nAgenda:\n${m.agenda}` : ''}\n`;
  const order = pres.map((id) => loadSquiggle(id)?.name || id).join(', then ');
  for (const id of m.attendees) {
    if (!loadSquiggle(id)) continue;
    if (pres[0] === id) send(id, head + presentPrompt(cur, id), 'harness');
    else if (pres.length) send(id, head + `Presenters take turns: ${order}, then ${USER}'s questions. It isn't your turn yet: post nothing now. `
      + `Read what bears on the agenda so you're ready. You'll get a message when it's your turn. The meeting is one shared thread: you hear only what ${USER} addresses to you; answer that briefly.`, 'harness');
    else send(id, head + `${User} runs it from the meeting view: one shared thread with everyone's messages. Check your board and journal for what bears on the agenda, `
      + `then post a short brief: what you did, what you need from ${USER}. Answer questions in your chat until the meeting ends. Keep it brief; journal any decisions.`, 'harness');
  }
  return cur;
}
// Meet now: an unscheduled meeting that starts at once, 30 minutes unless said otherwise.
// Presenters: given order, else the attendees in the order given; one presenter at a time.
function meetNow({ attendees, presenters, topic = '', agenda, minutes = 30, by = 'owner' } = {}) {
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
  const ids = list(attendees), pres = list(presenters);
  if (!ids.length) throw new Error('pick at least one attendee');
  const bad = [...ids, ...pres].filter((id) => !loadSquiggle(id)); if (bad.length) throw new Error(`no squiggle ${bad.join(', ')}`);
  for (const id of pres) if (!ids.includes(id)) ids.push(id);
  const s = new Date(), e = new Date(s.getTime() + (Number(minutes) || 30) * 60000), t = String(topic).trim();
  return startMeeting({ id: `now-${s.getTime().toString(36)}`, title: t || 'Meet now', agenda: agenda ?? t, attendees: ids, presenters: pres.length ? pres : ids, start: local(s), end: local(e) }, by);
}
// Merge review now: squiggles with branches in review present them, urgent or prod first, then security, then most commits and oldest; at most 5.
async function mergeMeeting(by = 'owner') {
  const hot = (x) => /\burgent\b|\bprod\b|outage|hotfix/i.test(x.title), sec = (x) => x.owner === 'security' || /secur|vuln|cve|secret/i.test(x.title);
  const per = {};
  for (const x of await board.merges()) if (x.owner && loadSquiggle(x.owner)) (per[x.owner] = per[x.owner] || []).push(x);
  const score = (xs) => [xs.some(hot) ? 1 : 0, xs.some(sec) ? 1 : 0, xs.reduce((n, x) => n + (x.ahead || 0), 0), Math.max(...xs.map((x) => x.age || 0))];
  const ids = Object.keys(per).sort((a, b) => { const A = score(per[a]), B = score(per[b]); for (let i = 0; i < 4; i++) if (A[i] !== B[i]) return B[i] - A[i]; return 0; }).slice(0, 5);
  if (!ids.length) throw new Error('nothing is in review');
  const line = (x) => `- ${x.id} ${String(x.title).slice(0, 90)} (${path.basename(x.repo || '')}:${x.branch}, ${x.ahead ?? '?'} ahead${x.stale ? ', stale' : ''}) diff: http://localhost:${PORT}/?view=merge&diff=${x.id}${x.compare ? ` compare: ${x.compare}` : ''}`;
  const agenda = `Merge review. Each presenter walks ${USER} through their branches: what each changes for them, how it was tested, the risk. ${User} merges or sends back.\n`
    + ids.map((id) => `${loadSquiggle(id)?.name || id}:\n${per[id].map(line).join('\n')}`).join('\n');
  return meetNow({ attendees: ids, presenters: ids, topic: 'Merge review', agenda, by });
}
// Show and tell: since the last time this meeting ran (else a week ago); a presenter's agenda is their notes done or in review since then.
function lastShow(m) {
  const prev = (persisted['*started'] || []).filter((k) => k.startsWith(`${m.id}@`)).map((k) => k.slice(m.id.length + 1)).filter((s) => s < m.start).sort().pop();
  return (prev || local(new Date(new Date(m.start).getTime() - 7 * 864e5))).slice(0, 10);
}
function showItems(id, since) {
  let ts = []; try { ts = board.view(); } catch {}
  return ts.filter((t) => t.owner === id && ((t.status === 'done' && (t.finished || '') >= since) || (t.status === 'review' && (t.reviewed || '') >= since)))
    .slice(-12).map((t) => `- ${t.id} ${String(t.title).slice(0, 110)}${t.status === 'review' ? ' (in review)' : ''}`);
}
// A presenter's turn: one spoken summary (the room reads it aloud), visuals through tools (shown on the shared screen), then questions.
function presentPrompt(cur, id) {
  const n = cur.presenters.length, i = cur.presenters.indexOf(id);
  const items = cur.since ? showItems(id, cur.since) : null;
  const own = !items ? '' : items.length ? `Your agenda is your work since ${cur.since}:\n${items.join('\n')}\nShow what each one changed for ${USER}, not how. ` : `You have no notes done or in review since ${cur.since}: say so in one line and what you're on now. `;
  return own + `Your turn to present (${i + 1} of ${n}). Present your part of the agenda now in one chat message ${USER} can hear in about 60 seconds: `
    + `about 150 words, plain words, no tables or code. If a diagram, file or page helps, open it with a tool (Read an image or file, run a command): the room shows your tool output on the shared screen while you present. `
    + `Then stop and answer ${USER}'s questions in the meeting thread, briefly, until they move on to the next presenter. Journal any decisions.`;
}
// The user moves the floor on: the next presenter gets their turn; after the last, open questions.
function nextTurn() {
  const cur = meetingNow(); if (!cur) throw new Error('no meeting is on');
  if (!cur.presenters?.length) throw new Error(`${cur.title} has no presenters`);
  if (cur.turn >= cur.presenters.length) throw new Error('every presenter has had a turn');
  cur.turn += 1; saveState();
  broadcast('*room', { k: 'room', action: 'meeting', value: cur });
  const id = cur.presenters[cur.turn];
  if (id && loadSquiggle(id)) send(id, `${cur.title}: ${presentPrompt(cur, id)}`, 'harness');
  return cur;
}
function endMeeting() {
  const cur = meetingNow(); if (!cur) throw new Error('no meeting is on');
  delete persisted['*meeting']; saveState();
  broadcast('*room', { k: 'room', action: 'meeting', value: null });
  // Notes: the whole conversation to runs/meetings.log, what the user asked each attendee to their journal.
  try {
    const logs = {}, names = {};
    for (const id of cur.attendees) {
      names[id] = loadSquiggle(id)?.name || id;
      logs[id] = parseLines(readText(path.join(RUNS, `${id}.jsonl`))).filter((e) => audience.open(e.priv, 'owner')).map(shown);
    }
    const n = meetingNotes(cur, logs, names, Date.now(), USER);
    fs.appendFileSync(path.join(RUNS, 'meetings.log'), n.log);
    for (const id of cur.attendees) if (loadSquiggle(id)) fs.appendFileSync(path.join(sqDir(id), 'journal.md'), n.journal[id]);
  } catch (e) { console.error('meeting notes:', e.message); }
  return { ...cur, ended: true };
}
// Meeting alerts on the Mac, 5 minutes before and at the start, only when no page is open here: an open page chimes and opens the meeting view itself.
// At the start a dialog offers Join, which opens the room on the meeting view.
const pageOpenHere = () => [...clients].some((c) => c.local);
const asStr = (s) => `"${String(s).replace(/[\x00-\x1f]/g, ' ').replace(/[\\"]/g, '\\$&')}"`;
function macAlert(title, text, join, always = false) {
  if (!always && pageOpenHere()) return false;
  const script = join
    ? `display dialog ${asStr(text)} with title ${asStr(title)} buttons {"Later", "Join"} default button "Join" giving up after 120`
    : `display notification ${asStr(text)} with title ${asStr(title)} sound name "Glass"`;
  execFile('osascript', ['-e', script], (e, out) => {
    if (e) return console.error('mac alert:', e.message);
    if (join && /button returned:Join/.test(out)) execFile('open', [`http://localhost:${PORT}/?view=meeting`]);
  });
  return true;
}
// Serious alerts: one still open 2 hours after filing leads Review and pops one Mac notification, open page or not.
// Each alert once; the list is remembered across restarts.
function alertEscalate() {
  const seen = new Set(persisted['*alerted'] || []), fresh = needsList({ tasks: board.view() }).filter((n) => n.kind === 'alert' && !seen.has(n.id));
  if (!fresh.length) return;
  persisted['*alerted'] = [...seen, ...fresh.map((n) => n.id)].slice(-200); saveState();
  for (const n of fresh) macAlert(`Serious alert: ${loadSquiggle(n.by)?.name || n.by || 'unowned'}`, `${n.text} (${n.id}). Open 2 hours. In the Review tab.`, false, true);
}
setInterval(() => { try { alertEscalate(); } catch (e) { console.error('alerts', e.message); } }, 60000);
setInterval(() => { try { if (picks.wake().length) broadcast('*room', { k: 'room', action: 'picks' }); } catch (e) { console.error('picks later:', e.message); } }, 60000); // picks set for later come back
setInterval(ideasDigest, 600000); // weekly big-ideas digest, checked every 10 minutes
function meetingSoon(now) {
  const warned = new Set(persisted['*warned'] || []);
  for (const m of meetings.upcoming(new Date(now + 4 * 60000), new Date(now + 5 * 60000 + 30000))) {
    const key = `${m.id}@${m.start}`; if (warned.has(key)) continue;
    persisted['*warned'] = [...warned, key].slice(-100); saveState();
    broadcast('*room', { k: 'room', action: 'meetingSoon', value: m }); // open pages alert themselves
    macAlert(`In 5 minutes: ${m.title}`, `${m.start.slice(11)} to ${m.end.slice(11)} with ${m.attendees.map((id) => loadSquiggle(id)?.name || id).join(', ')}`);
  }
}
function meetingTick() {
  const now = Date.now(), cur = meetingNow();
  meetingSoon(now);
  if (cur && new Date(cur.end).getTime() <= now) endMeeting();
  if (meetingNow()) return;
  // Start anything that began in the last 2 minutes and hasn't been started yet.
  const done = new Set(persisted['*started'] || []);
  const due = meetings.upcoming(new Date(now - 2 * 60000), new Date(now + 1000)).find((m) => !done.has(`${m.id}@${m.start}`));
  if (due) startMeeting(due);
}
setInterval(() => { try { timed('meetings', meetingTick); } catch (e) { console.error('meetings:', e.message); } }, 20000);
// Orphan worktrees: hourly, the lead's one note is refreshed (or closed when none are left).
setInterval(() => board.orphanNotes().catch((e) => console.error('worktrees:', e.message)), 3600000);

// ---------- inbox: text files the user drops in <data>/inbox wake the lead, then move to inbox/read/ ----------
const drop = createInbox(path.join(DATA, 'inbox'));
setInterval(() => {
  try {
    const lead = listSquiggles().find((x) => x.lead);
    if (!lead || R(lead.id).status === 'working') return; // files wait in inbox/ until the lead can take them
    const notes = timed('inbox', () => drop.take()); if (!notes.length) return;
    send(lead.id, `${User} dropped ${notes.length > 1 ? `${notes.length} notes` : 'a note'} in the inbox:\n\n${notes.map((n) => `--- ${n.name} ---\n${n.text.trim()}`).join('\n\n')}\n\nTreat ${notes.length > 1 ? 'these' : 'it'} as a message from ${USER}. Moved to inbox/read/.`, 'inbox');
  } catch (e) { console.error('inbox:', e.message); }
}, 5000);

// ---------- share on the tailnet: `tailscale serve` proxies https://<this mac>.<tailnet>.ts.net/ to this server. No ACL: the tailnet is trusted. ----------
// SQUIGGLES_TAILSCALE: another binary, so a test's stub stands in for the real tailnet.
const TS = process.env.SQUIGGLES_TAILSCALE || (fs.existsSync('/Applications/Tailscale.app/Contents/MacOS/Tailscale') ? '/Applications/Tailscale.app/Contents/MacOS/Tailscale' : 'tailscale');
// Without a terminal the app binary tries to start its GUI ('The Tailscale GUI failed to start'); TAILSCALE_BE_CLI keeps it a CLI.
const tsRun = (args) => new Promise((ok, no) => execFile(TS, args, { timeout: 15000, env: { ...process.env, TAILSCALE_BE_CLI: '1' } }, (e, out, err) => e ? no(Object.assign(new Error(String(err || e.message).trim().split('\n').pop()), { code: e.code })) : ok(out)));
// The serve entry pointing at this port, if any: {on, url}.
function shareFrom(status, port = PORT) {
  for (const [host, w] of Object.entries(status?.Web || {}))
    for (const [p, h] of Object.entries(w.Handlers || {}))
      if (new RegExp(`^https?://(127\\.0\\.0\\.1|localhost):${port}/?$`).test(h.Proxy || '')) return { on: true, url: `https://${host.replace(/:443$/, '')}${p}` };
  return { on: false, url: '' };
}
// on/url: the tailnet. cloudflare: the tunnel (tunnel.mjs), or {off} when config.json has no "cloudflare": true. off: neither offered.
const cfStatus = () => (tunnel ? tunnel.status() : { on: false, url: '', off: true });
const tailnetStatus = async () => {
  if (!CONFIG.tailnet) return { on: false, url: '', tailnetOff: true };
  const out = (await tsRun(['serve', 'status', '--json'])).trim();
  try { return shareFrom(JSON.parse(out || '{}')); } catch { throw new Error(out.split('\n').pop()); }
};
const shareStatus = async () => ({ ...(await tailnetStatus()), cloudflare: cfStatus(), ...(!CONFIG.tailnet && !tunnel && { off: true }) });
const shareChanged = async () => broadcast('*room', { k: 'room', action: 'share', value: await shareStatus().catch(() => ({ cloudflare: cfStatus() })) });
async function share(on) {
  if (!CONFIG.tailnet) throw new Error('tailnet sharing is off: set "tailnet": true in config.json');
  if (on && !shareReady()) throw new Error(`Set a room passcode of ${MIN_CODE}+ characters first (Settings > Security): anyone on the tailnet reaches the lock screen`);
  if (on) await tsRun(['serve', '--bg', String(PORT)]); else if ((await tailnetStatus()).on) await tsRun(['serve', '--https=443', 'off']);
  const st = await shareStatus(); broadcast('*room', { k: 'room', action: 'share', value: st }); return st;
}
// Off if it was on; true when it was. No Tailscale on this computer means nothing to turn off.
async function shareOff() {
  try { if (!(await tailnetStatus()).on) return false; await share(false); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
// Cloudflare quick tunnel: public, so a passcode of MIN_CODE+ characters first (its length is kept when set). Remembered in room.json so a restart reopens it, at a new URL.
const CF_PID = path.join(RUNS, 'cloudflared.pid');
killStale(CF_PID);
const tunnel = CONFIG.cloudflare ? createTunnel({ port: PORT, pidFile: CF_PID, onChange: () => shareChanged() }) : null;
process.on('exit', () => tunnel?.stop()); // the public link goes with the server, however it exits
const shareReady = () => pass.codeLen() >= MIN_CODE;
async function shareCloudflare(on) {
  if (!tunnel) throw new Error('Cloudflare sharing is off: set "cloudflare": true in config.json');
  if (on && !shareReady()) throw new Error(`Set a room passcode of ${MIN_CODE}+ characters first (Settings > Security): the link is on the public internet`);
  setRoom('cloudflare', !!on);
  if (on) { if (!(await tunnel.start()).on) setRoom('cloudflare', false); } else tunnel.stop(); // a failed start isn't reopened on boot
  return shareStatus();
}

// ---------- voice ----------
const VOICE_POOL = kokoro.voices().filter((v) => v.locale.startsWith('en'));
function voiceFor(id) {
  const s = loadSquiggle(id);
  if (s?.voice) return s.voice;
  const h = parseInt(crypto.createHash('md5').update(id).digest('hex').slice(0, 6), 16);
  return VOICE_POOL[h % VOICE_POOL.length].name;
}
const ttsJobs = new Map();
function tts(text, voice) {
  text = String(text).slice(0, 1500);
  const key = crypto.createHash('sha1').update(voice + '|' + text).digest('hex');
  const file = path.join(TTS_DIR, key + '.wav');
  if (fs.existsSync(file)) return Promise.resolve(used(file));
  if (!ttsJobs.has(key)) {
    const tmp = file + '.part.wav';
    ttsJobs.set(key, kokoro.synth(text, voice, 1.08, tmp).then(() => { fs.renameSync(tmp, file); return file; }).finally(() => ttsJobs.delete(key)));
  }
  return ttsJobs.get(key);
}
kokoro.warm();

// ---------- http ----------
// ---------- the lead in a call (~/claude-in-call) ----------
// Detached, with its pid in runs/call.json, so a server restart neither hangs it up nor loses track of it.
const CALL = path.join(RUNS, 'call.json'), CALL_LOG = path.join(RUNS, 'call.log'), CALL_DIR = home('~/claude-in-call');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
function callStatus() {
  const c = JSON.parse(readText(CALL, 'null'));
  if (!c) return { live: false };
  const log = readText(CALL_LOG).split('\n').filter(Boolean).slice(-12);
  return { ...c, live: alive(c.pid), log };
}
function callPrompt() {
  const lead = listSquiggles().find((s) => s.lead) || {};
  const g = board.goals(), line = (x) => `- ${x.title}${x.owner ? ` (owner ${x.owner})` : ''}${x.due ? `, due ${x.due}` : ''}${x.note ? `: ${x.note}` : ''}`;
  const open = board.view().filter((t) => t.status === 'doing' || t.status === 'blocked' || t.status === 'review');
  return `You are ${lead.name || 'Lead'}, the lead of ${USER}'s agent team, joining this call on their behalf. ${User} is in the call. Answer as the lead, with the team's context below. Your workspace is ${ROOT}; \`node bin/agents.mjs\` there shows the live team and board (list, goals, tasks, tail <id>). Do not wake, tell or change squiggles from the call unless ${USER} asks.

Your responsibility:
${readText(path.join(sqDir(lead.id || 'lead'), 'charter.md')).trim()}

The team:
${TEAM()}

Active goals:
${(g.active || []).map(line).join('\n') || '- none'}
Next up:
${(g.todo || []).map(line).join('\n') || '- none'}

In flight (${open.length}): ${open.slice(0, 30).map((t) => `${t.id} ${t.status} ${t.title.slice(0, 70)}${t.owner ? ` @${t.owner}` : ''}`).join('; ')}`;
}
// The squiggle's room avatar as its call face: idle, talking and open-mouth SVGs from ui/cast.js, for claude-in-call's --face=avatar:<dir>.
// Room-wide settings that outlive a page: { characters: <default generator> }.
// ui/cast.js and the generators in ui/gen (parts before renderers) in a sandbox, with the room's default generator applied.
function castCtx() {
  const ctx = vm.createContext({}), gen = path.join(ROOT, 'ui', 'gen');
  const files = fs.readdirSync(gen).filter((f) => f.endsWith('.js')).sort((a, b) => b.endsWith('-parts.js') - a.endsWith('-parts.js') || a.localeCompare(b));
  for (const f of [path.join(ROOT, 'ui', 'cast.js'), ...files.map((f) => path.join(gen, f))]) vm.runInContext(readText(f), ctx);
  ctx.roomGen(roomCfg().characters || 'cast'); return ctx;
}
function callFace(s) {
  try {
    const ctx = castCtx();
    const p = ctx.persona(s), dir = path.join(RUNS, 'call-face'); fs.mkdirSync(dir, { recursive: true });
    for (const [k, m] of [['idle', 0], ['talk', 1], ['open', 2]]) fs.writeFileSync(path.join(dir, `${k}.svg`), ctx.avatarSVG(p, { m }, 'cf_'));
    return dir;
  } catch (e) { console.error('call face:', e.message); return null; }
}
// When the call should end, so claude-in-call leaves 5 min after it: given (`until`), else the Calendar meeting on now, else one starting within 15 min either side.
function callEnds(until) {
  if (until) return parseWhen(until);
  if (meetingNow()) return meetingNow().end;
  const near = meetings.upcoming(new Date(Date.now() - 15 * 60000), new Date(Date.now() + 15 * 60000))[0];
  return near ? near.end : '';
}
function callJoin(url, until) {
  if (!fs.existsSync(CALL_DIR)) throw new Error('calls need ~/claude-in-call, which is not installed');
  if (!/^https:\/\/(([\w-]+\.)*(teams\.microsoft\.com|teams\.live\.com)|meet\.google\.com)\//.test(String(url || ''))) throw new Error('give a meeting link (https://teams.microsoft.com/..., teams.live.com/... or meet.google.com/...)');
  const c = callStatus(); if (c.live) throw new Error(`already in a call (pid ${c.pid}): call leave first`);
  const lead = listSquiggles().find((s) => s.lead) || { id: 'lead', name: 'Lead', lead: true }, face = callFace(lead), ends = callEnds(until);
  const promptFile = path.join(RUNS, 'call-prompt.md'); fs.writeFileSync(promptFile, callPrompt());
  const out = fs.openSync(CALL_LOG, 'w');
  const env = { ...process.env }; delete env.CLAUDECODE;
  const p = spawn(process.execPath, ['src/call.js', url, lead.name || 'Lead', `--workspace=${ROOT}`, '--model=claude-opus-5-5', `--prompt-file=${promptFile}`, ...(face ? [`--face=avatar:${face}`] : []), ...(ends ? [`--ends=${ends}`] : [])],
    { cwd: CALL_DIR, detached: true, stdio: ['ignore', out, out], env });
  p.unref(); fs.closeSync(out);
  const rec = { pid: p.pid, url, name: lead.name || 'Lead', started: now(), ...(ends ? { ends } : {}) };
  fs.writeFileSync(CALL, JSON.stringify(rec, null, 2)); broadcast('*room', { k: 'room', action: 'call', value: 'joined' });
  return rec;
}
async function callLeave() {
  const c = callStatus(); if (!c.live) return 'not in a call';
  process.kill(c.pid, 'SIGINT'); // call.js hangs up first, then closes its browser
  for (let i = 0; i < 20 && alive(c.pid); i++) await new Promise((r) => setTimeout(r, 250));
  if (alive(c.pid)) process.kill(c.pid, 'SIGTERM');
  broadcast('*room', { k: 'room', action: 'call', value: 'left' });
  return 'left the call';
}

// Request bodies stop at 200 MB: past it the client gets 413 and the handler never runs.
const BODY_MAX = 200 * 1024 * 1024;
function body(req, res, max = BODY_MAX) {
  return new Promise((resolve) => {
    const parts = []; let n = 0, over = Number(req.headers['content-length'] || 0) > max;
    const refuse = () => { over = true; parts.length = 0; if (res && !res.headersSent) { res.setHeader('connection', 'close'); json(res, { error: `too large (${max === BODY_MAX ? '200 MB' : `${max} bytes`} max)` }, 413); } };
    if (over) refuse();
    req.on('data', (c) => { if (over) return; n += c.length; if (n > max) refuse(); else parts.push(c); });
    req.on('end', () => { if (over) return; const d = Buffer.concat(parts).toString('utf8'); let b = {}; try { b = d ? JSON.parse(d) : {}; } catch {} if (req.flight && typeof b?.op === 'string') req.flight.what += ` ${b.op.slice(0, 20)}${typeof b.id === 'string' ? ` ${b.id.slice(0, 20)}` : ''}`; resolve(b); });
  });
}
const json = sendJson;
// CSP: the UI runs only its own scripts and can't be framed; dropped files and media are sandboxed so an HTML or SVG never runs as this origin.
const UI_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: https://icecast.radiofrance.fr; connect-src 'self'; frame-src http: https:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const FILE_CSP = 'sandbox allow-scripts allow-forms allow-popups';
// Pages revalidate every file: no-cache plus an ETag from size and mtime, so an upgrade never runs a stale cast.js and unchanged files cost a 304.
// The page's own files go out in brotli at its best setting, a sixth smaller than gzip. Squeezed once per version, off the main thread.
const squeezed = new Map();
function brotli(file, etag) {
  const was = squeezed.get(file); if (was?.etag === etag) return was.buf;
  const buf = fs.promises.readFile(file).then((b) => new Promise((ok, no) => zlib.brotliCompress(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length } }, (e, z) => (e ? no(e) : ok(z)))));
  squeezed.set(file, { etag, buf }); buf.catch(() => squeezed.delete(file));
  return buf;
}
function serveFile(res, file, csp = FILE_CSP) {
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (!st?.isFile()) return json(res, { error: 'not found' }, 404);
  const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`, head = { 'cache-control': 'no-cache', etag, 'content-security-policy': csp, 'x-content-type-options': 'nosniff' };
  if (res.req?.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
  const type = mimeFor(file, csp === UI_CSP), zip = zips(res.req, type, st.size);
  if (zip && csp === UI_CSP && /\bbr\b/.test(String(res.req.headers['accept-encoding']))) return brotli(file, etag).then((b) => {
    res.writeHead(200, { 'content-type': type, ...head, 'content-encoding': 'br', vary: 'accept-encoding', 'content-length': b.length }); res.end(b);
  }).catch(() => res.destroy());
  const from = fs.createReadStream(file).on('error', () => res.destroy());
  res.writeHead(200, { 'content-type': type, ...head, ...(zip && { 'content-encoding': 'gzip', vary: 'accept-encoding' }) });
  (zip ? from.pipe(zlib.createGzip()) : from).pipe(res);
}
// who: the person or squiggle asking; what a private turn left on the row is for its channel's people.
const view = (s, who = '') => {
  const { proc, caff, cx, cxThread, cxLast, sig, mid, held, heldT, board0, charterAt, queue, after, relay, priv, notePriv, bgP, blockedLog, ...r } = R(s.id); // board0 and charterAt: turn bookkeeping no page reads, megabytes of it
  const sees = (p) => who === s.id || audience.sees(p, who);
  if (!sees(priv)) { r.step = null; delete r.proactive; }
  if (r.subs) r.subs = Object.fromEntries(Object.entries(r.subs).filter(([, x]) => sees(x.priv)).map(([k, { priv: _, ...x }]) => [k, x]));
  if (r.note) r.note = sees(notePriv) ? maskText(r.note) : ''; // saved before the mask
  return { ...s, ...r, alwaysWakes: alwaysWakes(s), compactAt: compactAt(s), voice: voiceFor(s.id), charter: readText(path.join(sqDir(s.id), 'charter.md')) };
};
// A history's last TAIL_KEEP events, kept parsed and topped up from the bytes appended since: Chat's sidebar
// reads every history on each list load, and re-reading whole files took seconds. Any other change rereads the file.
const TAIL_KEEP = 5000, tails = new Map();
function tailParsed(id) {
  const file = path.join(RUNS, `${id}.jsonl`); let st; try { st = fs.statSync(file); } catch { tails.delete(id); return []; }
  const t = tails.get(id);
  if (t && t.size === st.size && t.mtime === st.mtimeMs) return t.ev;
  let ev, tail = '';
  if (t && st.size > t.size) {
    const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(st.size - t.size);
    try { fs.readSync(fd, buf, 0, buf.length, t.size); } finally { fs.closeSync(fd); }
    const text = t.tail + buf.toString('utf8'), cut = text.lastIndexOf('\n');
    tail = text.slice(cut + 1); ev = t.ev.concat(parseLines(text.slice(0, cut + 1)));
  } else { const text = readText(file), cut = text.lastIndexOf('\n'); tail = text.slice(cut + 1); ev = parseLines(text.slice(0, cut + 1)); }
  if (ev.length > TAIL_KEEP) ev = ev.slice(-TAIL_KEEP);
  tails.set(id, { size: st.size, mtime: st.mtimeMs, tail, ev });
  return tail.trim() ? ev.concat(parseLines(tail)) : ev; // a last line still being written counts once it parses
}
const parseLines = (text) => text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
// Lines saved before this release still hold what was printed, so every read masks them: once per event, and only those asked for.
const masked = new WeakMap();
const shown = (e) => { if (!e || typeof e !== 'object') return e; let m = masked.get(e); if (!m) { m = maskEvent(e); masked.set(e, m); } return m; };
// The last n events, unmasked; a joined Mac's squiggle's are what it sent the hub.
function rawTail(id, n) {
  let m = null; try { m = machines.eventsOf(id); } catch {}
  if (m) return m.slice(-n);
  const lines = n > TAIL_KEEP ? parseLines(readText(path.join(RUNS, `${id}.jsonl`))) : tailParsed(id);
  const live = liveScreen.get(id);
  return lines.slice(-n).map((e) => (e.k === 'screen' && e.gone && live?.ts === e.ts ? { ...live, ...(e.priv && { priv: e.priv }) } : e));
}
function tailEvents(id, n = 400) { return rawTail(id, n).map(shown); }
// A history as one person or squiggle may read it. A squiggle reads all of its own.
const shownTo = (id, ev, who) => audience.shownTo(ev, who, who === id);
// Walks back from the newest and masks only what it keeps: masking every kept line of every squiggle froze the room after a restart.
function eventsFor(id, n, who) {
  const evs = tailEvents(id, n); if (!evs.some((e) => e.priv)) return evs;
  const raw = rawTail(id, Math.max(n, TAIL_KEEP)), out = [];
  for (let i = raw.length - 1; i >= 0 && out.length < n; i--) { const e = shownTo(id, shown(raw[i]), who); if (e) out.push(e); }
  return out.reverse();
}
// Who is reading, for those: the squiggle whose process asks, else the page's person. Unknown processes are no one.
async function viewer(req, human, caller) {
  const w = await whoSent(req, human, caller);
  return w.from === 'owner' ? w.human || 'owner' : w.caller || '';
}

// Tailnet sharing off: only the local names are allowed, and tailscale is never asked.
const tailnet = CONFIG.tailnet ? tailnetName(TS) : { get: () => '', seen: () => {} };
const refuse = makeGuard(PORT, tailnet.get, () => tunnel?.host() || '');
// Optional room passcode: the page and its files always load (the lock screen asks); everything else needs it.
const pass = makePasscode({ read: () => roomCfg().passcode, write: (v) => { const c = roomCfg(); if (v) c.passcode = v; else delete c.passcode; fs.writeFileSync(ROOMCFG, JSON.stringify(c, null, 2) + '\n'); }, localBrowser: browserCaller, known: (id) => humans.all().some((h) => h.id === id) });
// A session that ended stops its live stream too, not only its next request.
const endStreams = () => { for (const c of [...clients]) if (!pass.ok(c.req)) c.end(); };
// Gated merges: the user or the lead, never another squiggle. A squiggle sets `by` and AGENTS_ID itself; it can't
// choose whose child its shell is, so a caller whose process chain runs through a squiggle's claude process is that squiggle.
// Anyone else needs a browser session unlocked with the room passcode, so gated merges need one set. Unknown callers are
// refused: a squiggle's detached process looks like the user's terminal.
// Process tree before the cookie: a squiggle holding a session cookie is still a squiggle.
const realRoots = () => Object.fromEntries(Object.entries(files.SOURCES).map(([k, d]) => { try { return [k, fs.realpathSync(d)]; } catch { return [k, d]; } }).filter(([k, d]) => d !== files.SOURCES[k]));
async function callerSquiggle(req) {
  if (req.machine) return req.machine.squiggle; // a joined Mac's call: the squiggle it named, never a local process
  // The turn process, and a Codex app-server (per squiggle, cleared on exit) so its background children count between turns.
  const procs = new Map([...rt].flatMap(([id, r]) => [r.proc?.pid, r.cx?.proc?.pid].filter(Boolean).map((p) => [p, id])));
  return (await callerChain(req)).map((p) => procs.get(p)).find(Boolean) || '';
}
// The squiggle whose ask the owner approved, for a request from under that ask's shell while the shell runs. The shell is the
// server's child, so it is in no squiggle's tree; a child that outlives it gets ''. Only /api/push asks this.
const askShells = new Map(); // shell pid -> filer
async function askFiler(req) {
  if (!askShells.size) return '';
  const by = (await callerChain(req)).map((p) => askShells.get(p)).find(Boolean) || '';
  return by && loadSquiggle(by) ? by : '';
}
// Who a route's request is: the process tree first, then a person's page, never `from` or `human` in the body.
// caller: pass one already found, to skip a second process-tree walk.
async function whoSent(req, human, caller) {
  caller ??= await callerSquiggle(req);
  return { caller, ...sender({ caller, page: await pass.page(req), human, person: pass.who(req), people: humans.all() }) };
}
// Reactions in a private chat are its own and the lead's, like its transcript. Keys are `chat:ts`.
async function reactionsFor(req) {
  const c = await callerSquiggle(req), lead = !!(c && loadSquiggle(c)?.lead);
  const shut = (chat) => !!peerRefusal({ owner: chat, closed: loadSquiggle(chat)?.private === true, caller: c, lead });
  return Object.fromEntries(Object.entries(reactions.all()).filter(([k]) => !shut(k.slice(0, k.lastIndexOf(':')))));
}
async function merger(req, b, what = 'merge gated work', press = 'Merge') {
  const id = await callerSquiggle(req);
  if (id) return loadSquiggle(id)?.lead ? { by: id } : { error: `${id} can't ${what}: ${USER} presses ${press} on the Review tab` };
  let why; try { pass.session(req); return { by: String(b.by || 'owner').slice(0, 40) }; } catch (e) { why = e; }
  if (!/Mozilla\//.test(req.headers['user-agent'] || '')) return { error: `Only ${USER} and the lead can ${what}: ${USER} presses ${press} on the Review tab` };
  return { error: why.message, ...(why.unlock && { unlock: true }) };
}
const peers = createPeers(path.join(DATA, 'peers.json'));
// Off until the user turns it on (room.json peers: true). Off, nothing arrives and nothing pairs.
const peersOn = () => roomCfg().peers === true;
const setRoom = (k, v) => { const c = roomCfg(); if (v == null) delete c[k]; else c[k] = v; fs.writeFileSync(ROOMCFG, JSON.stringify(c, null, 2) + '\n'); };
// How the other room names and reaches this one: the name the user picked (default this Mac's), and the shared tailnet URL.
const peerSelf = async () => {
  const name = roomCfg().peerName || os.hostname().replace(/\.local$/, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'room';
  const url = process.env.PEER_SELF_URL || await shareStatus().then((s) => s.on ? new URL(s.url).origin : '', () => '');
  return { name, url };
};
const NEED_SHARE = 'Turn on Share the room first: they need to reach this Mac.';
async function peersOp(b) {
  if (b.op === 'on' || b.op === 'off') { setRoom('peers', b.op === 'on' || null); return { on: peersOn() }; }
  if (b.op === 'remove') return peers.remove(b.name);
  if (b.op === 'cancel') return peers.cancel();
  if (!peersOn()) throw new Error('peers are off: peer on');
  if (b.op === 'send') return await peers.send(b.name, String(b.text || ''));
  if (b.op === 'add') { const p = peers.add(b.name, b.url, b.key); const f = path.join(RUNS, `peer-${p.name}.key`); fs.writeFileSync(f, p.key + '\n', { mode: 0o600 }); return { name: p.name, url: p.url, keyFile: f }; }
  const self = await peerSelf();
  if (!self.url) throw new Error(NEED_SHARE);
  if (b.op === 'invite') { const name = b.name ? checkName(b.name) : self.name; if (b.name) setRoom('peerName', name); return peers.invite(name, self.url); }
  if (b.op === 'join') return await peers.join(b.code, self.name, self.url);
  throw new Error('op: invite, join, cancel, add, remove, send, on or off');
}
// Another room's lead: its key is the only pass, so this sits before the passcode. Reaches us only from this Mac or
// through tailscale serve (the server listens on 127.0.0.1); never from Funnel or a Cloudflare tunnel, the public internet.
async function peerMessage(req, res) {
  const via = publicVia(req); if (via) return json(res, { error: `not over ${via}` }, 403);
  if (!peersOn()) return json(res, { error: 'peers are off' }, 403);
  const b = await body(req, res, 32 * 1024); if (res.headersSent) return;
  const r = peers.receive(req.headers.authorization, b.text);
  if (r.error) return json(res, { error: r.error }, r.code);
  const lead = listSquiggles().find((x) => x.lead);
  if (!lead) return json(res, { error: 'no lead here' }, 503);
  send(lead.id, fence(r.peer, b.text), `peer:${r.peer}`);
  return json(res, { ok: true });
}
// Another room spends our pairing code. Same footing as a message: tailnet only, before the passcode.
async function peerJoin(req, res) {
  const via = publicVia(req); if (via) return json(res, { error: `not over ${via}` }, 403);
  if (!peersOn()) return json(res, { error: 'peers are off' }, 403);
  const b = await body(req, res, 4 * 1024); if (res.headersSent) return;
  const r = peers.redeem(req.headers.authorization, b);
  if (r.error) return json(res, { error: r.error }, r.code);
  broadcast('*room', { k: 'room', action: 'peers' });
  return json(res, r);
}
// Machines: other Macs that run squiggles for this room. This room is the hub for machines.json; hub.json names the hub this Mac answers to.
const machines = createMachines({ hubFile: path.join(DATA, 'machines.json'), hostFile: path.join(DATA, 'hub.json'), whois: async (ip) => parseWhois(await tsRun(['whois', '--json', ip])) });
async function machinesOp(b) {
  if (b.op === 'remove') return machines.remove(b.name);
  if (b.op === 'cancel') return machines.cancel();
  if (b.op === 'leave') return machines.leave();
  const self = await peerSelf();
  if (b.op === 'join') { const r = await machines.join(b.code, b.name ? checkName(b.name) : self.name); pushState(); return r; }
  if (b.op === 'code') { if (!self.url) throw new Error(NEED_SHARE); return machines.code(self.name, self.url); }
  throw new Error('op: code, cancel, remove, join or leave');
}
// A host spends our code. Before the passcode like a peer join: the one-time code is the pass, and the hub asks Tailscale which device it is.
async function machineJoin(req, res) {
  const via = publicVia(req); if (via) return json(res, { error: `not over ${via}` }, 403);
  const b = await body(req, res, 4 * 1024); if (res.headersSent) return;
  const r = await machines.redeem(req.headers.authorization, b, callerAddr(req));
  if (r.error) return json(res, { error: r.error }, r.code);
  broadcast('*room', { k: 'room', action: 'machines' });
  return json(res, r);
}
// Where a host's review branch may sit on this hub: its goal's repos only, the one it names if it names one.
function hostBranch(b) {
  const t = board.tasks().find((x) => x.id === b.id); if (!t) return { error: `no task ${b.id}` };
  const spec = String(b.branch || (t.repo ? `${t.repo}:${t.branch}` : t.branch || '')).trim(), m = /^(.*?):([^:]+)$/.exec(spec), branch = (m ? m[2] : spec).trim();
  if (!branch) return { error: 'review needs a branch: task move <id> review [repo:]<branch> ["<test result>"]' };
  const goal = board.TIERS.flatMap((x) => board.goals()[x]).find((g) => g.id === t.goal), repos = goal?.repos || [], real = (r) => realRepo(r);
  if (!m?.[1]) return { branch, repos };
  const pick = repos.find((x) => x === m[1] || path.basename(x) === m[1] || real(x) === real(m[1]));
  return pick ? { branch, repos: [pick] } : { error: `${m[1]} isn't one of ${t.goal}'s repos: ${repos.join(' ') || 'it has none'}` };
}
// A joined Mac's squiggles' status: its machine key, before the passcode like the join. Changes reach open pages as state events.
async function machineState(req, res) {
  const via = publicVia(req); if (via) return json(res, { error: `not over ${via}` }, 403);
  const m = machines.who(req.headers.authorization); if (m.error) return json(res, { error: m.error }, m.code);
  const b = await body(req, res, 256 * 1024); if (res.headersSent) return;
  const r = machines.report(m.machine, maskEvent(b.squiggles), (id) => !!loadSquiggle(id), b.url, maskEvent(b.events));
  if (r.error) return json(res, { error: r.error }, 400);
  for (const [id, ev] of r.added) broadcast(id, ev); // its chat, mirrored
  for (const x of r.changed) broadcast(x.id, { ts: Date.now(), k: 'state', status: x.status || 'idle', note: x.note || '' });
  if (r.gone.length) broadcast('*room', { k: 'room', action: 'squiggles' });
  return json(res, { ok: true, took: r.changed.length, have: r.have });
}
// Who sent a wake or message the hub passed on: the owner (or a person), a terminal there, or one of its squiggles,
// labelled with its name and the hub's. Never one of ours: the hub can't speak as this Mac's squiggles.
function viaHub(v = {}) {
  const from = String(v.from || ''), human = forwardedSquiggle(v.human) || undefined;
  if (from === 'owner') return { from, human };
  if (from === 'terminal' || !from) return { from: 'terminal' };
  if (!forwardedSquiggle(from)) return { error: 'bad via' };
  if (loadSquiggle(from)) return { error: `${from} lives on this Mac` };
  const clip = (x) => String(x || '').replace(/[^\w .'-]/g, '').slice(0, 40);
  return { from, via: `${clip(v.name) || from} (on ${clip(v.hub) || 'the hub'})` };
}
// Joined to a hub: tell it our squiggles' status every 15 s, and soon after any change.
let pushTimer = null;
function pushState(soon) {
  try { if (!machines.hub()) return; } catch { return; } // setStatus can run before machines exists
  if (soon) { if (!pushTimer) pushTimer = setTimeout(() => { pushTimer = null; pushState(); }, 500); return; }
  const list = listSquiggles(), have = hubHave, events = {}; let room = EVENTS_PUSH_MAX;
  for (const s of list) { // what the hub lacks of each squiggle's events, newest kept within the budget
    if (!(s.id in have)) continue;
    const evs = tailEvents(s.id, MIRROR_KEEP).filter((e) => audience.open(e.priv, 'owner') && e.ts >= have[s.id] && e.k !== 'screen' && JSON.stringify(e).length <= EVENT_MAX);
    if (!evs.some((e) => e.ts > have[s.id])) continue;
    const keep = []; for (let i = evs.length - 1; i >= 0; i--) { const n = JSON.stringify(evs[i]).length; if (n > room) break; room -= n; keep.unshift(evs[i]); }
    if (keep.length) events[s.id] = keep;
  }
  peerSelf().then((me) => machines.pushState(list.map((s) => view(s)), me.url, Object.keys(events).length ? events : null)).then((r) => {
    const h = r?.body?.have; if (!h || typeof h !== 'object') return;
    hubHave = h;
    // First word from the hub: send what it lacks now, not in 15 s.
    if (list.some((s) => s.id in h && !(s.id in have) && (tailEvents(s.id, 1)[0]?.ts || 0) > h[s.id])) pushState(true);
  }).catch(() => {});
}
// Each of our squiggles' newest event the hub holds, from its last answer. Unknown until it answers.
let hubHave = {};
const EVENTS_PUSH_MAX = 150 * 1024;
setInterval(() => pushState(), Number(process.env.SQUIGGLES_PUSH_MS) || 15000).unref(); // tests only shorten it
// The page's list keeps only the two charter lines its cards show; the whole charter comes when the sheet or a Team search asks.
const leanSquiggle = (s) => ({ ...s, cut: true, charter: String(s.charter || '').split('\n').filter((l) => /What you (care about|guard):/i.test(l)).join('\n') });
// Event-loop stalls over 1s, and any timed sync work over 200ms: logged to runs/stalls.jsonl with the requests in flight, so slow ops can be found and moved off the loop.
// cpu: our CPU time over the gap. Near ms means our code ran; near 0 means the process was paused (App Nap, sleep, swap), not our code.
// syncMs, spawnMs: what timed sync calls and starting children took of it. other: how late a second thread was (slow.mjs): near ms, the Mac starved the process; near 0, our loop was blocked.
countSpawns(); const otherLate = otherClock();
const inflight = new Map(); let reqN = 0, tick = Date.now(), cpu0 = process.cpuUsage();
setInterval(() => {
  const now = Date.now(), ms = now - tick - 250, sync = slowSync.splice(0), held = takeHeld(), other = otherLate(), c = process.cpuUsage(cpu0); tick = now; cpu0 = process.cpuUsage(); if (ms < 1000 && !sync.length) return; // sync over 200ms is logged even without a 1s stall
  const cpu = Math.round((c.user + c.system) / 1000);
  const ops = [...inflight.values()].map((o) => `${o.what} ${now - o.at}ms`);
  fs.appendFile(path.join(RUNS, 'stalls.jsonl'), JSON.stringify({ ts: now, ms, cpu, other, ...held, ops, ...(sync.length ? { sync } : {}) }) + '\n', () => {});
}, 250).unref();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/api/stream') { const n = ++reqN; inflight.set(n, req.flight = { what: `${req.method} ${url.pathname}`, at: Date.now() }); res.on('close', () => inflight.delete(n)); }
  const p = url.pathname.split('/').filter(Boolean);
  tailnet.seen(req.headers.host);
  const why = refuse(req);
  if (why) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end(`refused: ${why}`); }
  try {
    const gone = goneRefusal({ path: url.pathname, person: pass.who(req), people: humans.all() });
    if (gone) { pass.endFor(pass.who(req)); endStreams(); if (!gone.page) return json(res, { error: gone.error }, gone.status); }
    const shut = personRefusal({ method: req.method, path: url.pathname, person: pass.who(req) });
    if (shut) return json(res, { error: shut.error }, shut.status);
    // A joined Mac's board or chat call: its machine key, on those routes only. The squiggle it names must not be one of ours or another Mac's.
    if (hubRoute(req.method, url.pathname) && /^Bearer\s/i.test(req.headers.authorization || '')) {
      const via = publicVia(req); if (via) return json(res, { error: `not over ${via}` }, 403);
      const m = machines.who(req.headers.authorization); if (m.error) return json(res, { error: m.error }, m.code);
      const sq = forwardedSquiggle(req.headers['x-squiggle']);
      if (sq === null) return json(res, { error: 'bad x-squiggle' }, 400);
      if (sq && loadSquiggle(sq)) return json(res, { error: `${sq} lives on this hub, not on ${m.machine}` }, 403);
      const home = sq && machines.hostOf(sq); if (home && home !== m.machine) return json(res, { error: `${sq} lives on ${home}, not on ${m.machine}` }, 403);
      req.machine = { name: m.machine, squiggle: sq };
    }
    if (url.pathname === '/api/peer/message' && req.method === 'POST') return await peerMessage(req, res);
    if (url.pathname === '/api/peer/join' && req.method === 'POST') return await peerJoin(req, res);
    if (url.pathname === '/api/machine/join' && req.method === 'POST') return await machineJoin(req, res);
    if (url.pathname === '/api/machine/state' && req.method === 'POST') return await machineState(req, res);
    if (url.pathname === '/api/passcode') {
      if (req.method === 'GET') return json(res, pass.status(req));
      const b = req.method === 'POST' ? await body(req, res) : {}, c = ['set', 'clear', 'local'].includes(b.op) && await callerSquiggle(req);
      const no = personOpRefusal({ op: b.op, person: pass.who(req) }) || (PERSON_CODE_OPS.includes(b.op) && personCodeRefusal({ caller: await callerSquiggle(req), page: await pass.page(req) }));
      if (no) return json(res, { error: no.error }, no.status);
      if (c) return json(res, { error: `${c} can't change the room passcode: ${USER} does, in Settings > Security` }, 403);
      if (['unlock', 'confirm'].includes(b.op) && (await callerSquiggle(req))) return json(res, { error: `Squiggles can't unlock: the passcode is ${USER}'s` }, 403);
      // While the room is on the public internet, the passcode can't go: stop sharing on Cloudflare first.
      if (tunnel && roomCfg().cloudflare && b.op === 'clear') return json(res, { error: 'The room is shared on Cloudflare: stop that first (Settings > Sharing)' }, 409);
      try {
        // Sharing goes first: if it can't be turned off, the passcode stays.
        let off = false; await pass.prove(req);
        if (b.op === 'clear') { pass.allowed(req, b); try { off = await shareOff(); } catch (e) { throw Object.assign(new Error(`Sharing couldn't be turned off, so the passcode stays: ${e.message}`), { code: 409 }); } }
        const r = pass.op(req, b); if (r.cookie) res.setHeader('set-cookie', r.cookie); endStreams(); return json(res, off ? { ...r.body, sharingOff: true } : r.body);
      } catch (e) { return json(res, { error: e.message }, e.code || 400); }
    }
    // A joined Mac takes wakes, messages and asks from itself or its hub only.
    if (hostOnly(req.method, url.pathname) && machines.hub()) {
      const g = await machines.fromHub(callerAddr(req), req.headers[HUB_TAG]); if (g.error) return json(res, { error: g.error }, 403);
      if (g.hub) req.fromHub = true;
    }
    if (!(url.pathname === '/' || p[0] === 'ui') && !req.machine && !req.fromHub && !pass.ok(req)) return json(res, { error: 'locked' }, 401);
    if (url.pathname === '/api/machine/bundle' && req.method === 'POST') { // the hub fetches a review branch from here
      if (!req.fromHub) return json(res, { error: 'only the hub this Mac joined can fetch its branches' }, 403);
      const r = await bundleOf(os.homedir(), await body(req, res, 256 * 1024)); if (res.headersSent) return;
      if (r.error) return json(res, { error: r.error }, r.code);
      if (!r.bundle) return json(res, { tip: r.tip });
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-tip': r.tip, 'content-length': r.bundle.length }); return res.end(r.bundle);
    }
    // Joined to a hub: the board and chat live there, so this Mac's calls go to it.
    if (!req.machine && hubRoute(req.method, url.pathname) && machines.hub()) {
      const b = req.method === 'GET' ? undefined : await body(req, res); if (res.headersSent) return;
      const r = await machines.forward(req.method, url.pathname + url.search, b, await callerSquiggle(req));
      return json(res, r.body, r.status);
    }
    if (url.pathname === '/') return serveFile(res, path.join(ROOT, 'ui', 'index.html'), UI_CSP);
    // UI seam: <data>/local.css loads after room.css; empty when absent.
    if (url.pathname === '/local.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(readText(path.join(DATA, 'local.css'))); }
    if (p[0] === 'ui' && p[1] === 'gen') return serveFile(res, path.join(ROOT, 'ui', 'gen', path.basename(p[2] || '')), UI_CSP);
    if (p[0] === 'ui' && p[1] === 'emoji') return serveFile(res, path.join(ROOT, 'ui', 'emoji', path.basename(p[2] || '')), UI_CSP);
    if (p[0] === 'ui' && ICON_FILES.includes(p[1]) && fs.existsSync(path.join(ICONS, p[1]))) return serveFile(res, path.join(ICONS, p[1]), UI_CSP); // drawn from the lead's look
    if (p[0] === 'ui') return serveFile(res, path.join(ROOT, 'ui', path.basename(p[1] || '')), UI_CSP);
    if (p[0] === 'media') return serveFile(res, path.join(MEDIA, path.basename(p[1] || '')));
    if (p[0] === 'files' && (p[1] || '').startsWith('@')) { const f = files.resolve(decodeURIComponent(p[1].slice(1)), p.slice(2).map(decodeURIComponent).join('/')); return f ? serveFile(res, f) : json(res, { error: 'not found' }, 404); }
    if (p[0] === 'files') { const f = path.basename(decodeURIComponent(p[1] || '')); return f.startsWith('.') ? json(res, { error: 'not found' }, 404) : serveFile(res, path.join(FILES, f)); }
    if (url.pathname === '/api/stream') {
      res.caller = await callerSquiggle(req); res.lead = !!(res.caller && loadSquiggle(res.caller)?.lead);
      res.who = await viewer(req, url.searchParams.get('human'), res.caller);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(': hi\n\n');
      // A page on this Mac (not proxied by tailscale serve, which adds x-forwarded-for): meeting alerts are left to it.
      res.local = !req.headers['x-forwarded-for'];
      clients.add(res);
      req.on('close', () => { clients.delete(res); if (gate?.phase === 'later' && !clients.size) restartOp('ready'); }); // last page gone: restart as before
      return;
    }
    if (url.pathname === '/api/squiggles' && req.method === 'GET') {
      // Who asks matters, and costs a process walk, only while some row holds something private.
      const who = [...rt.values()].some((r) => r.priv?.length || r.notePriv || Object.values(r.subs || {}).some((x) => x.priv)) ? await viewer(req, url.searchParams.get('human')) : '';
      const l = listSquiggles().map((s) => view(s, who));
      return json(res, (url.searchParams.has('lean') ? l.map(leanSquiggle) : l).concat(machines.remote())); // ours, then joined Macs'
    }
    if (url.pathname === '/api/squiggles' && req.method === 'POST') {
      const b = await body(req, res), c = await callerSquiggle(req), owner = () => { try { return pass.session(req); } catch { return false; } };
      const no = createRefusal(b, { caller: c, callerLead: !!(c && loadSquiggle(c)?.lead), owner, passcode: !!roomCfg().passcode?.hash, user: USER });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      return json(res, view(createSquiggle(b)));
    }
    if (url.pathname === '/api/tts') {
      const file = await tts(url.searchParams.get('text') || '', voiceFor(url.searchParams.get('id') || ''));
      return serveFile(res, file);
    }
    // The CLI's screen verbs run the helper here, with a one-use token; the helper spends it at /api/screen/token.
    if (url.pathname === '/api/screen/reader' && req.method === 'POST') {
      const b = await body(req, res), caller = await callerSquiggle(req), cs = caller && loadSquiggle(caller);
      const no = readerRefusal({ local: pass.isLocal(req), caller, claude: !!cs && !providerOf(cs) });
      if (no) return json(res, { error: no.error }, no.status);
      return json(res, JSON.parse(await reader.run(readerArgs(b.argv))));
    }
    if (url.pathname === '/api/screen/token' && req.method === 'POST') {
      const b = await body(req, res), ok = pass.isLocal(req) && reader.spend(b.token);
      return json(res, ok ? { ok } : { error: 'no such screen reader token' }, ok ? 200 : 403);
    }
    if (url.pathname === '/api/call' && req.method === 'GET') return json(res, callStatus());
    if (url.pathname === '/api/call' && req.method === 'POST') { const b = await body(req, res); return json(res, b.op === 'leave' ? await callLeave() : callJoin(b.url, b.until)); }
    if (url.pathname === '/api/health') return json(res, 'ok');
    if (url.pathname === '/api/peers' && req.method === 'GET') return json(res, { on: peersOn(), self: await peerSelf(), pending: peers.invited(), peers: peers.list() });
    if (url.pathname === '/api/peers' && req.method === 'POST') {
      const b = await body(req, res), pc = await callerSquiggle(req);
      const no = peersRefusal({ caller: pc, lead: !!(pc && loadSquiggle(pc)?.lead), page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      try { const r = await peersOp(b); broadcast('*room', { k: 'room', action: 'peers' }); return json(res, r); }
      catch (e) { return json(res, { error: e.message, ...(e.kind ? { kind: e.kind } : {}) }, 400); }
    }
    if (url.pathname === '/api/machines' && req.method === 'GET') return json(res, { self: await peerSelf(), hub: machines.hub(), pending: machines.invited(), machines: machines.list() });
    if (url.pathname === '/api/machines' && req.method === 'POST') {
      const b = await body(req, res), pc = await callerSquiggle(req);
      const no = machinesRefusal({ caller: pc, lead: !!(pc && loadSquiggle(pc)?.lead), page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      try { const r = await machinesOp(b); broadcast('*room', { k: 'room', action: 'machines' }); return json(res, r); }
      catch (e) { return json(res, { error: e.message, ...(e.kind ? { kind: e.kind } : {}) }, 400); }
    }
    if (url.pathname === '/api/humans') {
      if (req.method !== 'POST') return json(res, { humans: humans.all() });
      const b = await body(req, res), c = await callerSquiggle(req);
      const no = humansRefusal({ id: b.id, caller: c, lead: !!(c && loadSquiggle(c)?.lead), page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      const r = humans.op(b);
      if (b.op === 'remove') { pass.forget(b.id); endStreams(); }
      return json(res, r);
    }
    // Read-only update check: fetch, compare, pull nothing. CLI: upgrade check.
    if (url.pathname === '/api/update') return json(res, await (await import('./bin/upgrade.mjs')).checkUpdate());
    if (url.pathname === '/api/config') { const { userName, model, codex, tailnet } = CONFIG; return json(res, { userName, model, codex, tailnet, call: fs.existsSync(CALL_DIR), version: VERSION, schema: CONFIG.schema }); }
    if (url.pathname === '/api/share' && req.method === 'POST') {
      const b = await body(req, res), cf = b.via === 'cloudflare';
      const sc = await callerSquiggle(req), owner = () => { try { return pass.session(req); } catch { return false; } };
      const no = b.on ? (cf ? tunnel : CONFIG.tailnet) && shareReady() && shareRefusal({ caller: sc, owner, user: USER, where: cf ? 'on the internet' : 'on the tailnet' })
        : unshareRefusal({ caller: sc, callerLead: !!(sc && loadSquiggle(sc)?.lead), owner, passcode: !!roomCfg().passcode?.hash, user: USER });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      return json(res, await (cf ? shareCloudflare : share)(!!b.on));
    }
    if (url.pathname === '/api/share') return json(res, await shareStatus());
    if (url.pathname === '/api/inbox') return json(res, { ...drop.list(), dir: path.join(DATA, 'inbox').replace(os.homedir(), '~') });
    if (url.pathname === '/api/limit') return json(res, { until: limit.until });
    // The user's load: reads every chat log, so one minute's cache per day count.
    if (url.pathname === '/api/load') { const n = Math.max(1, Math.min(90, +url.searchParams.get('days') || 7)), c = loadCache[n];
      return json(res, c && Date.now() - c.at < 60e3 ? c.v : (loadCache[n] = { at: Date.now(), v: ownerLoad({ root: DATA, days: n }) }).v); }
    if (url.pathname === '/api/usage/providers') return json(res, await providerReadings());
    if (url.pathname === '/api/usage') { const n = Math.max(1, Math.min(28, +url.searchParams.get('days') || 7)), c = usageCache[n];
      const usage = await (c && Date.now() - c.at < 60e3 ? c.v : (usageCache[n] = { at: Date.now(), v: usageReport({ root: DATA, days: n }) }).v);
      if (url.searchParams.get('providers') === '0') return json(res, usage);
      return json(res, { ...usage, providers: await providerReadings() }); }
    if (url.pathname === '/api/cost') return json(res, ledger.summary(Math.max(1, Math.min(90, +url.searchParams.get('days') || 1))));
    if (url.pathname === '/api/quit' && req.method === 'POST') { // the lead or the unlocked page; `by` from the process tree, not the body
      const b = await body(req, res), c = await callerSquiggle(req), passcode = !!roomCfg().passcode?.hash, owner = () => { try { return pass.session(req); } catch { return false; } };
      const no = quitRefusal({ caller: c, callerLead: !!(c && loadSquiggle(c)?.lead), owner, passcode, user: USER });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      return json(res, quit(!!b.now, c || 'owner'));
    }
    if (url.pathname === '/api/providers') { // POST looks again now
      if (req.method === 'POST') { await body(req, res); await lookAgain(); }
      return json(res, foundView());
    }
    if (url.pathname === '/api/slots' && req.method === 'POST') { // the lead or the unlocked page: a squiggle can't lift its own cap
      const b = await body(req, res), c = await callerSquiggle(req), passcode = !!roomCfg().passcode?.hash, owner = () => { try { return pass.session(req); } catch { return false; } };
      const no = slotsRefusal({ caller: c, callerLead: !!(c && loadSquiggle(c)?.lead), owner, passcode, user: USER });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      return json(res, setSlots(b));
    }
    if (url.pathname === '/api/slots') return json(res, slotsState());
    if (url.pathname === '/api/restart' && req.method === 'GET') return json(res, restartState());
    if (url.pathname === '/api/restart' && req.method === 'POST') {
      const b = await body(req, res), c = await callerSquiggle(req);
      b.by = c || (!roomCfg().passcode?.hash || (() => { try { return pass.session(req); } catch { return false; } })() ? 'owner' : 'unknown caller'); // not the body's word
      if (b.op) { try { return json(res, restartOp(b.op, b.by)); } catch (e) { return json(res, { error: e.message }, 400); } }
      if (!b.force && !codeChanged(ROOT, CODE0, CODE_EXTRA).length) return json(res, 'no server code or config changed since this server started: no restart needed. UI changes: room reload. Prompts: next wake. To restart anyway: restart force');
      if (gate?.phase === 'later') return json(res, `${User} postponed the restart; it runs once they are idle on the page (restart now skips that)`);
      restartBy = whoAsked(b.by) || 'owner'; restartPending = true; setTimeout(maybeRestart, 500);
      return json(res, `restarting as soon as nobody is mid-turn${clients.size ? `, after a 10s countdown on ${USER}'s page` : ''}`);
    }
    if (url.pathname === '/api/voice') return json(res, kokoro.status());
    // Room controls (radio, voices, chatter, tabs, chat windows) so the lead can do whatever the user can.
    if (url.pathname === '/api/room' && req.method === 'POST') {
      const raw = await body(req, res), rc = await callerSquiggle(req);
      const no = roomRefusal({ action: raw?.action, caller: rc, lead: !!(rc && loadSquiggle(rc)?.lead), page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      const b = roomEvent(raw);
      if (b.error) return json(res, { error: b.error }, 400);
      if (['burn', 'uploads', 'autowake'].includes(b.action)) {
        const v = String(b.value || '').toLowerCase();
        if (!['on', 'off'].includes(v)) return json(res, { error: `${b.action} on|off` }, 400);
        setRoom(b.action, v === 'on' ? 'on' : null); b.value = v;
      }
      if (b.action === 'reactions') { // on or off for the whole room. Stored reactions stay, so off then on brings them back.
        const v = String(b.value || '').toLowerCase();
        if (!['on', 'off'].includes(v)) return json(res, { error: 'room reactions on|off' }, 400);
        fs.writeFileSync(ROOMCFG, JSON.stringify({ ...roomCfg(), reactions: v }, null, 2) + '\n'); b.value = v;
      }
      if (b.action === 'characters') {   // the room's default character generator, saved so every page agrees
        const gens = Object.keys(castCtx().GENS), g = String(b.value || '').toLowerCase();
        if (!gens.includes(g)) return json(res, { error: `generators: ${gens.join(', ')}` }, 400);
        fs.writeFileSync(ROOMCFG, JSON.stringify({ ...roomCfg(), characters: g }, null, 2) + '\n'); b.value = g; drawIcons();
      }
      broadcast('*room', { ...b, k: 'room' }); return json(res, 'ok');
    }
    if (url.pathname === '/api/react' && req.method === 'POST') { // `by` is the process tree first; only a person's page names itself
      const b = await body(req, res), w = await whoSent(req, b.human), c = w.caller, chat = String(b.chat || ''), s = loadSquiggle(chat);
      if (roomCfg().reactions === 'off') return json(res, { error: 'Reactions are off' }, 409);
      if (!s) return json(res, { error: 'no such chat' }, 404);
      const no = peerRefusal({ owner: chat, closed: s.private === true, caller: c, lead: !!(c && loadSquiggle(c)?.lead) });
      if (no) return json(res, { error: no.error }, no.status);
      // Only a message that is there: a made-up ts would pin a reaction no page shows.
      const evs = eventsFor(chat, 400, await viewer(req, b.human, c)), ts = b.ts != null ? evs.find((e) => String(e.ts) === String(b.ts))?.ts : findMessage(evs, b.match)?.ts;
      if (ts == null) return json(res, { error: b.ts != null ? `no message in ${chat} at ${b.ts}` : b.match ? `no recent message in ${chat} says "${b.match}"` : `no messages in ${chat}` }, 404);
      const by = c || w.human || 'owner', r = reactions.toggle({ chat, ts, emoji: b.emoji, by });
      if (r.error) return json(res, { error: r.error }, 400);
      broadcast('*room', { k: 'room', action: 'react', chat, ts, list: r.list });
      return json(res, { chat, ts, list: r.list });
    }
    if (url.pathname === '/api/react') return json(res, { on: roomCfg().reactions !== 'off', items: await reactionsFor(req), pack: packNames() });
    if (url.pathname === '/api/defaults' && req.method === 'POST') {
      const d = setDefaults(await body(req, res)); broadcast('*room', { k: 'room', action: 'defaults' }); return json(res, d);
    }
    if (url.pathname === '/api/defaults') return json(res, teamDefaults());
    if (url.pathname === '/api/room') { const { passcode, ...c } = roomCfg(); return json(res, { ...c, fileRoots: files.SOURCES, fileReal: realRoots(), home: os.homedir(), models: Object.fromEntries(['codex', 'cursor', 'pi', 'muse'].map((p) => [p, modelsOf(p).map((id) => ({ id, name: CONFIG.found[p]?.models?.find((m) => m.id === id)?.name || id }))])), found: foundView() }); } // never the passcode hash; fileRoots: chat images; fileReal: the same behind symlinks (CLI paths are realpaths)
    // Chat view: channel list, a channel's messages, and a post that wakes only who it routes to (chat.mjs).
    if (url.pathname.startsWith('/api/chat/')) {
      const c = await callerSquiggle(req), lead = !!(c && loadSquiggle(c)?.lead), all = listSquiggles().map((s) => view(s)).concat(machines.remote());
      const visible = (id) => !peerRefusal({ owner: id, closed: all.find((x) => x.id === id)?.private === true, caller: c, lead });
      const seen = all.filter((x) => visible(x.id)), goals = board.goals().active || [], ctx = { goals, squiggles: seen, humans: humans.all() };
      // whoSent, with the caller already found above: one process-tree walk and one page check per request.
      const sentBy = new Map(), sent = (h) => { if (!sentBy.has(h)) sentBy.set(h, whoSent(req, h, c)); return sentBy.get(h); };
      const listOf = async (h) => (await sent(h)).human || 'owner'; // whose sidebar
      // Custom channels: a squiggle sees and acts as itself, anyone else as the person whose list it is.
      const actor = async (h) => c || await listOf(h);
      const nameOf = (id) => humans.all().find((h) => h.id === id)?.name || all.find((x) => x.id === id)?.name || id;
      const peopleIds = new Set(humans.all().map((h) => h.id).concat('owner'));
      const roomsFor = (who) => chatRooms.list(who);
      const idOf = (s, who) => chatId(s, goals, roomsFor(who));
      // Messages between two people: only a signed-in page reads or posts, as the person its session proves. A name
      // the page sends is never enough, and a squiggle, the terminal and anything with no session is nobody ('').
      const signedIn = () => { try { return pass.signed(req); } catch { return false; } }; // 'this computer skips the passcode' isn't a session
      const person = async () => { const w = await sent(); return w.from === 'owner' && signedIn() ? w.human || 'owner' : ''; };
      const isPersonDm = (ch) => personDm(ch, all);
      const peoplePair = async (ch, claim) => {
        const me = await person(), other = ch.slice(3);
        if (!me) { if ((await sent()).from === 'owner') pass.signed(req, 'messaging a person'); throw new Error('messages between two people open only on their own signed-in pages'); }
        if (claim && claim !== me) throw new Error(`this page is signed in as ${nameOf(me)}: sign in as ${nameOf(claim)} to message ${nameOf(other)}`);
        if (!peopleIds.has(other)) throw new Error(`no one called ${other}`);
        return [me, other];
      };
      const seeRoom = (ch, who) => { const r = chatRooms.get(ch); if (!r || !chatRooms.canSee(r, who)) throw new Error(`no channel ${ch.replace(/^ch:/, '#')}`); return r; };
      try {
        if (url.pathname === '/api/chat/channels' && req.method === 'GET') {
          const h = url.searchParams.get('human'), who = await actor(h), reader = await viewer(req, h, c), all2 = chatChannels({ ...ctx, rooms: roomsFor(who) });
          const shaped = url.searchParams.get('all') ? all2 : shapeFor(all2, chatLists.get(await listOf(h)));
          // Unread: each channel's newest lines by someone else; the browser counts those after its own read mark.
          const ids = [...new Set([...all2.channels, ...all2.dms].map((r) => r.id))], me = await person();
          const rowsOf = (x) => (!isPersonDm(x) ? chatRooms.rows(x, 50) : me && x !== `dm:${me}` ? chatPeople.rows(me, x.slice(3), 50) : []);
          return json(res, { ...shaped, recent: chatRecent(ids, { ...ctx, squiggles: all, tasks: board.view(), visible, who, events: (id) => eventsFor(id, 400, reader), roomRows: rowsOf }) });
        }
        if (url.pathname === '/api/chat/browse' && req.method === 'GET') { // Browse channels
          const h = url.searchParams.get('human'), rooms = roomsFor(await actor(h));
          return json(res, { channels: chatBrowse(chatChannels({ ...ctx, rooms }), chatLists.get(await listOf(h)).joined, rooms) });
        }
        if (url.pathname === '/api/chat/list' && req.method === 'POST') {
          const b = await body(req, res); if (!LIST_OPS.includes(b.op)) return json(res, { error: `op is one of ${LIST_OPS.join(', ')}` }, 400);
          const who = await listOf(b.human), me = await actor(b.human), ch = idOf(b.ch, me);
          if (ch.startsWith('ch:')) { seeRoom(ch, me); if (b.op === 'join') chatRooms.join(ch, me); if (b.op === 'leave') chatRooms.leave(ch, me); }
          const l = chatLists.op(who, b.op, ch); chatListsChanged(); return json(res, l);
        }
        if (url.pathname === '/api/chat/read' && req.method === 'GET') {
          const raw = String(url.searchParams.get('ch') || ''), plain = /^(goal|dm):|^@|^#?(team|lead)$/.test(raw.trim()); // only a custom channel needs the reader's identity
          const who = plain ? c : await actor(url.searchParams.get('human')), ch = idOf(raw, who), reader = await viewer(req, url.searchParams.get('human'), c), n = Math.min(Number(url.searchParams.get('n')) || 200, 1000);
          if (ch.startsWith('ch:')) seeRoom(ch, who);
          const two = isPersonDm(ch) && await peoplePair(ch);
          return json(res, { ch, messages: chatStream(ch, { ...ctx, squiggles: all, tasks: board.view(), visible, n, events: (id) => eventsFor(id, 400, reader), roomRows: (x) => (two ? chatPeople.rows(...two, n) : chatRooms.rows(x, n)) }) });
        }
        if (url.pathname.startsWith('/api/chat/file/') && req.method === 'GET') { // an attachment in a message between two people
          const [other, name] = url.pathname.slice('/api/chat/file/'.length).split('/').map(decodeURIComponent), me = await person();
          const f = me && me !== other && chatPeople.file(me, other, name || '');
          if (!f) return json(res, { error: 'no such file' }, 404);
          res.writeHead(200, { 'content-type': f.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' }); return res.end(f.body);
        }
        if (url.pathname === '/api/chat/post' && req.method === 'POST') {
          const b = await body(req, res), who = await actor(b.human), ch = idOf(b.ch, who), text = String(b.text || '').trim(), imgs = Array.isArray(b.images) ? b.images.slice(0, 8) : [];
          if (!text && !imgs.length) return json(res, { error: 'nothing to post' }, 400);
          if (ch.startsWith('ch:')) seeRoom(ch, who);
          const r = chatRoute(ch, text, { ...ctx, toLead: b.toLead === true });
          // A private channel wakes only people in it: anyone else would get its last lines. Refused before anything is saved.
          if (ch.startsWith('ch:')) chatRooms.mayName(ch, r.to.filter((x) => x !== c), { nameOf });
          if (r.ask) return json(res, { ask: r.ask, error: 'No one named. Send to Lead? (post again with toLead, or @name someone)' }, 409);
          if (isPersonDm(ch)) {
            const [me, other] = await peoplePair(ch, b.human);
            chatPeople.post(me, other, text, { images: imgs, asked: r.to });
            for (const [a, z] of [[me, other], [other, me]]) chatLists.touch(a, `dm:${z}`);
            chatListsChanged();
            // An @named squiggle gets this one line and nothing else from the thread; only then do its pictures go to files/.
            const images = r.to.length ? imgs.map(saveImage) : [];
            for (const id of r.to) send(id, text, 'owner', { human: me, ch, images, context: `\n\n(From a direct message between ${nameOf(me)} and ${nameOf(other)}. You see only this line, and your answer stays in your own chat.)` });
            return json(res, { ch, to: r.to });
          }
          const w = await sent(b.human);
          // Images are saved once and go to everyone the post wakes, as the 1:1's do.
          const images = imgs.map(saveImage);
          // A custom channel keeps its own log; whoever it wakes gets its last 20 lines, since the post alone lacks the thread.
          let context = '';
          if (ch.startsWith('ch:')) {
            const before = chatStream(ch, { ...ctx, squiggles: all, tasks: board.view(), visible, n: 20, events: (id) => tailEvents(id, 400).filter((e) => [who, ...r.to].every((x) => audience.sees(e.priv, x))).map((e) => audience.shownTo(e, who)), roomRows: (x) => chatRooms.rows(x, 20) });
            chatRooms.join(ch, who);
            chatRooms.post(ch, { kind: c ? 'squiggle' : 'human', id: who }, text, { imgs: images.map((f) => `/files/${f}`) });
            if (before.length) context = `\n\n(Posted in ${ch.replace(/^ch:/, '#')}. Its last ${before.length} lines, oldest first:\n${before.map((m) => `${nameOf(m.from.id)}: ${String(m.kind === 'status' ? `${m.status.toUpperCase()} ${m.text}` : m.text).replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}\nAnswer in the channel with: node ${ROOT}/bin/agents.mjs post ${ch.replace(/^ch:/, '#')} "<text>")`;
            chatListsChanged();
          }
          for (const id of r.to.filter((x) => x !== c)) send(id, text, w.from, { human: w.human, ch, images, context });
          if (w.from === 'owner' && chatLists.touch(w.human || 'owner', ch).changed) chatListsChanged();
          return json(res, { ch, to: r.to.filter((x) => x !== c) });
        }
        // Make and fill channels: create, add, remove, purpose, rename, archive.
        if (url.pathname === '/api/chat/channel' && req.method === 'POST') {
          const b = await body(req, res), who = await actor(b.human), taken = (x) => goals.some((g) => g.id === x);
          const ids = (l) => (Array.isArray(l) ? l : String(l || '').split(/[\s,]+/)).map((x) => String(x).replace(/^@/, '').toLowerCase()).filter(Boolean);
          const known = (l) => { for (const x of l) if (!peopleIds.has(x) && !all.some((s) => s.id === x)) throw new Error(`no one called ${x}`); return l; };
          const joinPeople = (ch, l) => { for (const x of l) if (peopleIds.has(x)) chatLists.op(x, 'join', ch); };
          let out;
          if (b.op === 'create') {
            const m = known(ids(b.members));
            out = chatRooms.create({ name: b.name, purpose: b.purpose, private: b.private === true, by: who, members: m, taken, nameOf });
            joinPeople(`ch:${out.slug}`, [who, ...out.added]);
          } else {
            const ch = idOf(b.ch, who); if (!ch.startsWith('ch:')) throw new Error(`${b.ch || 'that'} isn't a channel people made: #team, #lead and goal channels can't be changed here`);
            seeRoom(ch, who);
            if (b.op === 'add') { out = chatRooms.add(ch, known(ids(b.members)), who, { nameOf }); joinPeople(ch, out.added); }
            else if (b.op === 'remove') { const [x] = ids(b.id || b.members); out = chatRooms.remove(ch, x, who, { nameOf }); if (peopleIds.has(x)) chatLists.op(x, 'leave', ch); }
            else if (['purpose', 'rename', 'archive'].includes(b.op)) out = chatRooms.edit(ch, who, b.op === 'rename' ? 'name' : b.op, b.value, { nameOf, taken });
            else return json(res, { error: 'op is one of create, add, remove, purpose, rename, archive' }, 400);
          }
          chatListsChanged();
          return json(res, { ch: `ch:${out.slug}`, ...out });
        }
      } catch (e) { return json(res, { error: e.message, ...(e.unlock && { unlock: true }) }, e.unlock ? 403 : 400); }
      return json(res, { error: 'no such chat route' }, 404);
    }
    if (url.pathname === '/api/board') return json(res, feed.reply(url.searchParams)); // whole by default; a page asks for parts
    if (url.pathname === '/api/goals' && req.method === 'POST') {
      const gb = await body(req, res), gc = await callerSquiggle(req), no = goalsRefusal({ caller: gc, lead: !!(gc && loadSquiggle(gc)?.lead), page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      const out = board.goalOp(gb);
      // Whoever creates a goal on the page joins its channel.
      if (gb.op === 'add' && out?.id) { const w = await whoSent(req, gb.human); if (w.from === 'owner' && chatLists.touch(w.human || 'owner', 'goal:' + out.id).changed) chatListsChanged(); }
      return json(res, out);
    }
    if (url.pathname === '/api/tasks' && req.method === 'POST') {
      const b = await body(req, res);
      if (writesNote(b)) {
        const c = await callerSquiggle(req), cs = c && loadSquiggle(c), isLow = (x) => !x.lead && trustOf(x) === 'low';
        const ws = !c && !req.machine && loadSquiggle(watches.watchOf(await callerChain(req)));
        const no = noteRefusal({ b, caller: c, low: !!cs && isLow(cs), lowInRoom: listSquiggles().some(isLow), page: !c && await pass.page(req), marked: !!board.view().find((t) => t.id === b.id)?.split, passcode: !!roomCfg().passcode?.hash, watch: !!ws && !isLow(ws) });
        if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      }
      // Filed in a turn the user or the lead started: their ask, not the squiggle's own idea (Proactive).
      // Low trust: that squiggle suggests, never files its own ideas (a note for the user's or the lead's ask is fine).
      if (b.op === 'add') { const c = await callerSquiggle(req), cs = c && loadSquiggle(c); if (cs && !b.asked && R(c).asked?.length) b.asked = R(c).asked[0]; if (cs && !b.asked) b.idea = true; else delete b.idea; if (cs && !cs.lead && !b.asked && trustOf(cs) === 'low') return json(res, { error: `${cs.name}'s trust is Low: suggest it instead` }, 403); if (cs && !cs.lead && trustOf(cs) === 'low' && !askSeen({ claim: b.asked, turn: R(c).asked, seen: R(c).askedBy, leadId: listSquiggles().find((x) => x.lead)?.id, peers: listSquiggles().map((x) => x.id) })) return json(res, { error: `${cs.name}'s trust is Low and ${b.asked} hasn't asked lately: suggest it instead` }, 403); }
      // A squiggle's review needs an ask the user can read cold; the user and the UI aren't held to it.
      b.bySquiggle = b.op === 'move' && !!(await callerSquiggle(req)); b.needAsk = b.bySquiggle && b.status === 'review';
      if (b.op === 'ship') { const s = shipBy({ ...await whoSent(req, b.human), claimed: b.by, squiggle: (id) => !!loadSquiggle(id) }); if (s.error) return json(res, { error: s.error }, s.status); b.by = s.by; }
      const wasDone = b.act === 'done' && !!board.view().find((t) => t.id === b.id)?.[b.op]?.[Number(b.n) - 1]?.done;
      // A squiggle's note blocked on a teammate waits on them and asks them now; naming nobody, the lead hears.
      const bc = b.bySquiggle && b.status === 'blocked' && b.note && !namesUser(b.note, CONFIG.userName) && !forReview(b.note) && loadSquiggle(await callerSquiggle(req));
      const ask = bc && !bc.lead && { note: String(b.note), to: blockedTo(bc, b.note) };
      if (ask?.to) Object.assign(b, { status: 'waiting', note: `on ${loadSquiggle(ask.to).name}: ${ask.note}` });
      // A host squiggle's review branch sits on its Mac: fetch it here first, so the Merge tab has it like any local branch.
      delete b.host;
      if (b.op === 'move' && b.status === 'review' && req.machine) {
        const p = hostBranch(b); if (p.error) return json(res, { error: p.error }, 400);
        const got = await pullBranch(p.repos, p.branch, (q) => machines.bundleFrom(req.machine.name, q), undefined, board.hostedBy(req.machine.name));
        if (got.error) return json(res, { error: `${req.machine.name}'s branch didn't reach the hub: ${got.error}` }, 409);
        b.branch = `${got.repo}:${p.branch}`; b.host = req.machine.name;
      }
      await board.warmBase(b);
      delete b.gate; const stepOp = b.op === 'needs' || b.op === 'after';
      if (stepOp) b.gate = await leadGate(req);
      if (stepOp && ['pass', 'back'].includes(b.act) && !b.gate.free) return json(res, { error: `only the lead or ${USER} passes a step or sends it back`, ...(!b.gate.by && { unlock: true }) }, b.gate.by ? 403 : 401);
      const wtBy = b.op === 'worktree' && await callerSquiggle(req);
      let r; try { r = await board.taskOp(b); } catch (e) { if (e.unlock) return json(res, { error: e.message, unlock: true }, e.code); throw e; }
      // A sandboxed CLI's writable folders are fixed when its turn starts. One made outside them opens up on the next turn, queued here.
      if (wtBy && providerOf(loadSquiggle(wtBy)) && R(wtBy).status === 'working' && !(R(wtBy).roots || []).includes(r.path)) {
        r.later = true; const q = R(wtBy).queue ||= [], text = `The worktree for ${r.id} is writable now: ${r.path}. Carry on there.`;
        if (!q.includes(text)) { q.push(text); saveState(); }
      }
      if (stepOp) {
        const n = b.act === 'add' ? r[b.op]?.length : Number(b.n), x = r[b.op]?.[n - 1], on = `${r.id} "${String(r.title).slice(0, 80)}"`;
        if (['add', 'tag', 'edit', 'more'].includes(b.act) && x?.lead === 'pending') tellLead(b.gate.by, 'STEP FOR THE OWNER', `${on} ${b.op} ${n}: ${x.t}${x.more ? `\nmore: ${x.more}` : ''}\ntried: ${x.tried || 'not said'}\nasked: ${x.asked || 'not said'}\n${User} can't see it until you run: task ${b.op} ${r.id} pass ${n}. Or send it back: task ${b.op} ${r.id} back ${n} "<squiggle>: <what to do>"`);
        if (b.act === 'back') for (const id of new Set([r.owner, x.who])) tellSquiggle(id, `The step for ${USER} on ${on} came back: ${id === x.who ? 'you do it' : `${loadSquiggle(x.who)?.name || x.who} does it`}. ${x.t}\nWhen done: task ${b.op} ${r.id} done ${n}. Journal it and end with a status line.`);
      }
      if (ask?.to) askTeammate(bc, ask.to, ask.note, r);
      else if (ask && blockedNew(bc, 'lead', ask.note)) { inbox.push(`[${bc.name} · BLOCKED] ${r.id} ${r.title}: ${ask.note}`); flushInbox(); }
      // The user's step on a waiting task got done: its owner carries on now, not at its next scheduled wake.
      const did = !wasDone && stepDone({ ...b, by: await callerSquiggle(req) }, r, USER), ow = did && loadSquiggle(r.owner);
      if (ow && !ow.paused) try { send(r.owner, did, 'harness'); } catch (e) { console.error('step wake', r.id, e.message); }
      if (b.op === 'add' && r.alert === 'serious' && r.owner && loadSquiggle(r.owner) && !loadSquiggle(r.owner).paused) try { send(r.owner, alertWake(r, (r.by && loadSquiggle(r.by)?.name) || r.by, USER), 'harness'); } catch (e) { console.error('alert wake', r.id, e.message); }
      // A new suggestion rides along with the next team report to the lead; it never wakes anyone on its own.
      // A big idea waits for the team's voices and the weekly digest instead.
      if (b.op === 'suggest' && !r.dup && r.size !== 'big') inbox.push(`[${(r.by && loadSquiggle(r.by)?.name) || r.by || 'Someone'} · SUGGESTION] ${r.id} ${r.title}${r.evidence ? ` (evidence: ${r.evidence})` : ''}`);
      return json(res, r);
    }
    // Command approvals. The filer is the calling squiggle's process tree, never a body field. Deny: a squiggle withdraws
    // its own; anyone else's needs the owner's unlocked session. Run: never a squiggle, only pass.runner (this computer or
    // the tailnet, live cookie, and from the tailnet the code typed just now), id + the sha the page showed; the output (masked) goes back to the filer.
    if (url.pathname === '/api/asks' && req.method === 'GET') return json(res, asks.list({ all: url.searchParams.get('all') === '1', lead: url.searchParams.get('lead') === '1' }));
    // Whether this browser may Run: the page shows Run only where the server would take it. The server still decides.
    if (url.pathname === '/api/asks/can' && req.method === 'GET') {
      const at = { local: pass.isLocal(req), port: PORT };
      try { pass.runner(req); return json(res, { run: true, ...at }); } catch (e) { return json(res, { run: false, unlock: e.code === 401, why: e.message, ...at }); }
    }
    if (p[1] === 'asks' && p[2] && req.method === 'GET') { try { return json(res, asks.get(p[2])); } catch (e) { return json(res, { error: e.message }, e.code || 400); } }
    if (url.pathname === '/api/asks' && req.method === 'POST') {
      const b = await body(req, res), who = await callerSquiggle(req);
      try {
        if (b.op === 'file') {
          const s = who && loadSquiggle(who);
          if (who && !plainAsk(b.why)) return json(res, { error: `the why needs ${ASK_WORDS}+ plain words ${User} can read cold: what the command does and why you need it` }, 400);
          const lead = !!who && !(await leadGate(req)).free;
          const gap = lead && triedGap({ tried: b.tried, asked: b.asked, by: who, whoIs: squiggleNamed, user: USER }, 'ask run "<command>" "<why>"');
          if (gap) return json(res, { error: gap }, 400);
          const a = asks.file({ by: who, cwd: b.cwd ? path.resolve(home(String(b.cwd))) : home(s?.cwd || '~'), cmd: b.cmd, why: b.why, lead, tried: b.tried, asked: b.asked });
          if (lead) tellLead(who, 'ASK FOR THE OWNER', `${a.id}: ${a.why}\ncwd ${a.cwd}\n$ ${a.cmd}\ntried: ${a.tried}\nasked: ${a.asked}\n${User} can't see it until you run: ask pass ${a.id}. Or send it back: ask back ${a.id} "<squiggle>: <what to do>"`);
          broadcast('*room', { k: 'room', action: 'asks' }); return json(res, a);
        }
        if (b.op === 'deny') {
          let owner = false;
          if (!who) { try { pass.session(req, "denying another squiggle's ask"); owner = true; } catch (e) { return json(res, { error: e.message, ...(e.unlock && { unlock: true }) }, e.code || 403); } }
          const a = asks.deny(String(b.id || ''), { by: who, owner, note: b.note }); broadcast('*room', { k: 'room', action: 'asks' }); return json(res, a);
        }
        if (b.op === 'pass' || b.op === 'back') {
          const g = await leadGate(req);
          if (!g.free) return json(res, { error: `only the lead or ${USER} passes an ask or sends it back`, ...(!who && { unlock: true }) }, who ? 403 : 401);
          const id = String(b.id || ''), by = who || 'owner', to = String(b.note || '').trim().match(/^@?([\w-]+)\s*:\s*\S/), doer = to && squiggleNamed(to[1]);
          if (b.op === 'back' && (!doer || doer === 'owner')) return json(res, { error: `say who should do it: ask back ${id} "<squiggle>: <what to do>"` }, 400);
          const a = b.op === 'pass' ? asks.pass(id, by) : asks.back(id, by, b.note); broadcast('*room', { k: 'room', action: 'asks' });
          if (b.op === 'back') tellSquiggle(a.by, `Your ask ${a.id} came back, ${USER} won't see it. ${a.note}\n$ ${a.cmd}\nCarry on that way, journal it and end with a status line.`);
          return json(res, a);
        }
        if (b.op === 'run') {
          if (who) return json(res, { error: `only ${USER} runs an ask, with Run on the page` }, 403);
          try { pass.runner(req); pass.fresh(req); } catch (e) { return json(res, { error: e.message, ...(e.unlock && { unlock: true }), ...(e.stepUp && { stepUp: true }) }, e.code || 401); }
          const a = asks.claim(String(b.id || ''), b.sha, 'owner'); broadcast('*room', { k: 'room', action: 'asks' });
          runAsk(a, { onSpawn: (n) => { if (n) askShells.set(n, a.by); asks.pid(a.id, n); }, onExit: (n) => askShells.delete(n) }).then((r) => {
            const f = asks.finish(a.id, r); broadcast('*room', { k: 'room', action: 'asks' });
            try { send(a.by, `${User} ran your ask ${a.id} (exit ${r.exit}, ${Math.round(r.ms / 1000)}s):\n$ ${a.cmd}\n${(r.out.length > 16e3 ? `${r.out.slice(0, 16e3)}\n[first 16 KB; all of it: ask show ${a.id}]` : r.out).trim() || '(no output)'}`, 'harness'); } catch (e) { console.error('ask result', a.id, e.message); }
            return f;
          }).catch((e) => console.error('ask run', a.id, e));
          return json(res, a);
        }
        return json(res, { error: 'op must be file, pass, back, deny or run' }, 400);
      } catch (e) { return json(res, { error: e.message }, e.code || 400); }
    }
    // Picks: the asker is the calling squiggle's process tree. The owner (unlocked page) or the lead relaying their word
    // picks; the asker, the lead or the owner drops. The answer goes back to the asker.
    // Waits: a squiggle files its own; it, the lead or the user drops one.
    if (url.pathname === '/api/waits' && req.method === 'GET') return json(res, waits.list({ all: url.searchParams.get('all') === '1', by: url.searchParams.get('by') || undefined }));
    if (url.pathname === '/api/waits' && req.method === 'POST') {
      const b = await body(req, res), who = await callerSquiggle(req);
      try {
        if (b.op === 'add') { if (b.state && !board.view().some((t) => t.id === b.task)) return json(res, { error: `no task ${b.task}` }, 404); const squiggle = who && loadSquiggle(who); const provider = who && (R(who).proc?.provider || (squiggle && providerOf(squiggle))); const w = waits.add({ ...b, by: who, provider }); broadcast('*room', { k: 'room', action: 'waits' }); return json(res, w); }
        if (b.op === 'drop') {
          const boss = !who || !!loadSquiggle(who)?.lead; // the page is past the room gate already; a drop reaches nothing outside
          const w = waits.drop(String(b.id || ''), { by: who || 'owner', boss }); broadcast('*room', { k: 'room', action: 'waits' }); return json(res, w);
        }
        return json(res, { error: 'op must be add or drop' }, 400);
      } catch (e) { return json(res, { error: e.message }, e.code || 400); }
    }
    // Watches: a squiggle files its own (pending until the owner approves); it, the lead or the owner drops one.
    if (url.pathname === '/api/watches' && req.method === 'GET') return json(res, watches.list({ all: url.searchParams.get('all') === '1', owner: url.searchParams.get('owner') || undefined }));
    if (url.pathname === '/api/watches' && req.method === 'POST') {
      const b = await body(req, res), who = await callerSquiggle(req);
      try {
        if (b.op === 'add') {
          if (!who) return json(res, { error: 'a squiggle files its own watch' }, 403);
          if (b.task && !board.view().some((t) => t.id === b.task)) return json(res, { error: `no task ${b.task}` }, 404);
          const w = watches.add({ owner: who, cmd: b.cmd, cwd: b.cwd ? path.resolve(home(String(b.cwd))) : home(loadSquiggle(who)?.cwd || '~'), every: b.every, ignore: b.ignore, task: b.task, timeout: b.timeout, added: !!b.added });
          broadcast('*room', { k: 'room', action: 'watches' }); return json(res, w);
        }
        if (b.op === 'drop') { if (!who) { try { pass.session(req, "dropping a squiggle's watch"); } catch (e) { return json(res, { error: e.message, ...(e.unlock && { unlock: true }) }, e.code || 403); } } const boss = !who || !!loadSquiggle(who)?.lead; const w = watches.drop(String(b.id || ''), { by: who || 'owner', boss }); broadcast('*room', { k: 'room', action: 'watches' }); return json(res, w); }
        // Approving runs a command unattended: the owner only, where Run works and behind the same gate (a fresh code off this computer).
        if (b.op === 'approve') {
          if (who) return json(res, { error: `only ${USER} approves a watch, on the Review tab` }, 403);
          try { pass.runner(req, 'approving a watch'); pass.fresh(req, 'approving a watch'); } catch (e) { return json(res, { error: e.message, ...(e.unlock && { unlock: true }), ...(e.stepUp && { stepUp: true }) }, e.code || 401); }
          const w = watches.approve(String(b.id || ''), String(b.hash || '')); broadcast('*room', { k: 'room', action: 'watches' }); return json(res, w);
        }
        return json(res, { error: 'op must be add, approve or drop' }, 400);
      } catch (e) { return json(res, { error: e.message }, e.code || 400); }
    }
    if (url.pathname === '/api/stuck' && req.method === 'GET') return json(res, stuckNow());
    if (url.pathname === '/api/needs' && url.searchParams.get('lead') === '1' && req.method === 'GET') return json(res, leadList({ asks: asks.list({ lead: true }), tasks: board.view(), holds: (board.goals().hold || []).map((g) => g.id) }));
    if (url.pathname === '/api/needs' && req.method === 'GET') return json(res, needsList({ asks: asks.list({}), picks: picks.list({}), merges: url.searchParams.get('merges') === '0' ? [] : await board.merges().catch(() => []), tasks: board.view(), holds: (board.goals().hold || []).map((g) => g.id), watches: watches.list({}) }));
    if (url.pathname === '/api/picks' && req.method === 'GET') return json(res, picks.list({ all: url.searchParams.get('all') === '1', later: url.searchParams.get('later') === '1' }));
    if (url.pathname === '/api/picks' && req.method === 'POST') {
      const b = await body(req, res), who = await callerSquiggle(req), lead = !!(who && loadSquiggle(who)?.lead);
      const owner = () => { pass.session(req, 'answering a pick'); return 'owner'; };
      try {
        if (b.op === 'ask') {
          if (!who) return json(res, { error: 'squiggles file picks: pick ask "<question>" "<option>" "<option>"' }, 403);
          if (!plainAsk(`${b.question || ''} ${b.why || ''}`)) return json(res, { error: `a pick needs ${ASK_WORDS}+ words ${User} can read cold: say what it is and why in the question, or add --why "<context>"` }, 400);
          const p = picks.ask({ by: who, question: b.question, options: b.options, task: b.task, why: b.why });
          broadcast('*room', { k: 'room', action: 'picks' }); return json(res, p);
        }
        if (b.op === 'pick' || b.op === 'drop' || b.op === 'later') {
          let by = who;
          if (!who) { try { by = owner(); } catch (e) { return json(res, { error: e.message, ...(e.unlock && { unlock: true }) }, e.code || 403); } }
          const cur = picks.list({ all: true }).find((x) => x.id === String(b.id || ''));
          if (who && !lead && (b.op !== 'drop' || cur?.by !== who)) return json(res, { error: b.op === 'pick' ? `${User} picks, in the Review tab` : b.op === 'later' ? `${User} sets a pick for later, in the Review tab` : `${b.id} isn't yours to drop` }, 403);
          const p = b.op === 'pick' ? picks.pick(String(b.id || ''), b.option, { by }) : b.op === 'later' ? picks.later(String(b.id || ''), b.when, { by }) : picks.drop(String(b.id || ''), { by });
          broadcast('*room', { k: 'room', action: 'picks' });
          if (p.status === 'picked') try { send(p.by, `${User} picked "${p.answer}" for ${p.id}${p.task ? ` (${p.task})` : ''}: ${p.question}`, 'harness'); } catch (e) { console.error('pick answer', p.id, e.message); }
          return json(res, p);
        }
        return json(res, { error: 'op must be ask, pick, later or drop' }, 400);
      } catch (e) { return json(res, { error: e.message }, e.code || 400); }
    }
    // shot: a full-page PNG of an HTML file or URL, rendered here because a squiggle's sandbox can't start Chrome.
    if (url.pathname === '/api/shot' && req.method === 'POST') {
      const b = await body(req, res), by = (await callerSquiggle(req)) || ((() => { try { return pass.session(req, 'a screenshot'); } catch { return false; } })() ? 'owner' : '');
      if (!by) return json(res, { error: 'a squiggle or an unlocked page only', unlock: true }, 403);
      try { return json(res, { ...(await shot({ src: b.src, out: b.out, width: b.width, files: FILES, roots: [FILES, path.join(DATA, 'research')] })), by }); }
      catch (e) { return json(res, { error: e.message }, e instanceof ShotRefused ? 400 : 500); }
    }
    if (url.pathname === '/api/files' && req.method === 'GET') return json(res, { files: files.list(url.searchParams.get('q') || '') });
    if (url.pathname === '/api/files' && req.method === 'POST') {
      const b = await body(req, res), c = await callerSquiggle(req);
      if (b.op === 'rm') {
        const no = fileRmRefusal({ caller: c, uploader: files.uploader(b.name), owner: () => { try { return pass.session(req); } catch { return false; } }, passcode: !!roomCfg().passcode?.hash, user: USER });
        if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
        return json(res, files.rm(b.name));
      }
      if (b.op !== 'add') return json(res, { error: 'op must be add or rm' }, 400);
      if (b.for && !loadSquiggle(b.for)) return json(res, { error: `no squiggle ${b.for}` }, 400);
      const by = fileBy(c, b.by, ['owner', ...humans.all().map((h) => h.id)]);
      const f = files.add({ name: b.name, data: b.data, by });
      // for <squiggle>: a note on its pile pointing at the file.
      if (b.for) { const t = board.taskOp({ op: 'add', title: `Shared file for you: ${f.name}`, owner: b.for, by, note: f.path }); files.setTask(f.name, t.id); f.task = t.id; }
      return json(res, f);
    }
    if (url.pathname === '/api/meetings' && req.method === 'GET') {
      const days = Math.min(366, Number(url.searchParams.get('days')) || 7), from = url.searchParams.get('from') ? new Date(url.searchParams.get('from')) : new Date();
      return json(res, { meetings: meetings.all(), upcoming: markPast(meetings.upcoming(from, new Date(from.getTime() + days * 864e5)), new Set(persisted['*started'] || []), readText(path.join(RUNS, 'meetings.log'))).map((m) => (m.past ? m : withDeferred(m))), current: meetingNow() });
    }
    if (url.pathname === '/api/meetings' && req.method === 'POST') {
      const b = await body(req, res);
      if (b.op === 'end') return json(res, endMeeting());
      if (b.op === 'next') return json(res, nextTurn());
      if (b.op === 'now') return json(res, meetNow(b));
      if (b.op === 'merges') return json(res, await mergeMeeting(b.by));
      if (b.op === 'start') {
        // Start now, ahead of time: today's (or the next) occurrence, keeping its length.
        const m = meetings.all().find((x) => x.id === b.id); if (!m) throw new Error(`no meeting ${b.id}`);
        const next = meetings.upcoming(new Date(Date.now() - 864e5), new Date(Date.now() + 366 * 864e5)).find((o) => o.id === m.id && new Date(o.end) > new Date());
        const s = new Date(), e = new Date(s.getTime() + (m.minutes || 30) * 60000);
        const cur = startMeeting({ id: m.id, title: m.title, agenda: m.agenda, attendees: m.attendees, presenters: m.presenters, start: local(s), end: local(e) }, 'owner');
        if (next && new Date(next.start).toDateString() === s.toDateString()) { persisted['*started'].push(`${m.id}@${next.start}`); saveState(); }
        return json(res, cur);
      }
      return json(res, meetings.op(b));
    }
    // Push: one branch to its GitHub origin, fast-forward only, with every check in push.mjs. `by` is the caller.
    if (url.pathname === '/api/push' && req.method === 'POST') {
      const b = await body(req, res), c = (await callerSquiggle(req)) || (await askFiler(req));
      const no = pushRefusal({ caller: c, page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
      if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      try { return json(res, await pusher.push({ repo: b.repo, branch: b.branch, by: c || 'owner' })); }
      catch (e) { return json(res, { error: e.message }, e instanceof PushRefused ? 403 : 500); }
    }
    if (url.pathname === '/api/uploads' && req.method === 'GET') return json(res, await uploads.list());
    if (url.pathname === '/api/merges' && req.method === 'GET') return json(res, await board.merges());
    if (url.pathname === '/api/worktrees' && req.method === 'GET') return json(res, await board.worktrees());
    if (url.pathname === '/api/worktrees' && req.method === 'POST') return json(res, { note: await board.orphanNotes(), worktrees: await board.worktrees() });
    if (p[1] === 'merges' && p[2] && p[3] === 'diff') return json(res, await board.mergeDiff(p[2]));
    if (url.pathname === '/api/merges' && req.method === 'POST') {
      const b = await body(req, res);
      if (b.op === 'merge') {
        if (!board.gated(b.id)) return json(res, await mergeAndUpload(b.id, b.by, false));
        const m = await merger(req, b); if (m.error) return json(res, m, 403);
        return json(res, await mergeAndUpload(b.id, m.by, true));
      }
      // Retry an upload that didn't go through: the user or the lead, and only a repo on the list.
      if (b.op === 'upload') {
        const m = await merger(req, b, 'upload main', 'Retry'); if (m.error) return json(res, m, 403);
        return json(res, await uploads.retry(b.repo, m.by));
      }
      if (b.op === 'back') return json(res, board.mergeBack(b.id, b.note, b.by));
      if (b.op === 'refresh') { const closed = await board.mergeSweep(); return json(res, { closed, merges: await board.merges() }); }
      return json(res, { error: 'op must be merge, upload, back or refresh' }, 400);
    }
    if (p[0] === 'api' && p[1] === 'squiggles' && p[2]) {
      const id = p[2], s = loadSquiggle(id);
      // A squiggle on a joined Mac: its history is what it sent here; a wake, message, stop or clear goes there, saying who sent it.
      if (!s && p[3] === 'events' && req.method === 'GET' && machines.hostOf(id)) {
        const c = await callerSquiggle(req), no = peerRefusal({ owner: id, closed: machines.remote().find((x) => x.id === id)?.private === true, caller: c, lead: !!(c && loadSquiggle(c)?.lead) });
        if (no) return json(res, { error: no.error }, no.status);
        return json(res, eventsFor(id, Number(url.searchParams.get('n') || 400), await viewer(req, url.searchParams.get('human'), c)));
      }
      if (!s && req.method === 'POST' && ['send', 'wake', 'stop', 'clear'].includes(p[3]) && machines.hostOf(id)) {
        const b = await body(req, res); if (res.headersSent) return;
        if (p[3] === 'stop' || p[3] === 'clear') { // this Mac's own gate first; the host takes the hub's word
          const c = await callerSquiggle(req), no = squiggleRefusal({ id, action: p[3], caller: c, lead: !!(c && loadSquiggle(c)?.lead), page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
          if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
          const r = await machines.toHost(id, p[3], {}); return json(res, r.body, r.status);
        }
        if (b.pins?.length) return json(res, { error: "pins point at this Mac's shared screen, not the other Mac's: send the picture" }, 400);
        // Pictures: saved here too, under the name the host is asked to use, so this chat shows them.
        const images = (b.images || []).slice(0, 8); let names;
        try { names = images.map((x) => saveImage(x)); } catch (e) { return json(res, { error: e.message }, 400); }
        const w = await whoSent(req, b.human), cs = w.from !== 'owner' && w.from !== 'terminal' && loadSquiggle(w.from);
        const via = { from: w.from, ...(w.human && { human: w.human }), ...(cs && { name: cs.name || w.from }), hub: (await peerSelf()).name };
        const r = await machines.toHost(id, p[3], p[3] === 'send' ? { text: String(b.text || ''), via, ...(images.length && { images, names }) } : { why: String(b.why || 'asked'), via });
        return json(res, r.body, r.status);
      }
      if (!s) return json(res, { error: 'no such squiggle' }, 404);
      if ((p[3] === 'frame' || p[3] === 'live') && req.method === 'GET') { // a live window's newest frame, and whether it moved
        const c = await callerSquiggle(req), cs = c && loadSquiggle(c);
        const no = peerRefusal({ owner: id, closed: s.private === true, caller: c, lead: !!cs?.lead }) || liveViewRefusal({ caller: c, claude: !!cs && !providerOf(cs) });
        if (no) return json(res, { error: no.error }, no.status);
        const f = liveFeeds.get(id);
        if (p[3] === 'live') return json(res, f ? await f.tick() : { done: true });
        const png = f?.png(); if (!png) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); return res.end(png);
      }
      if (p[3] === 'media' && req.method === 'GET') return serveMedia(req, res, liveScreen.get(id)?.kind === 'video' ? mediaFile.get(id) : null);
      if (!['events', 'journal'].includes(p[3]) && req.method !== 'POST') return json(res, { error: 'POST only' }, 405);
      const b = req.method === 'POST' ? await body(req, res) : {};
      if (['stop', 'clear', 'remove'].includes(p[3]) && !(req.fromHub && p[3] !== 'remove')) { // a stop or clear the hub passed on was gated there
        const c = await callerSquiggle(req);
        const no = squiggleRefusal({ id, action: p[3], caller: c, lead: !!(c && loadSquiggle(c)?.lead), page: await pass.page(req), passcode: !!roomCfg().passcode?.hash });
        if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
      }
      switch (p[3]) {
        case 'events': case 'journal': {
          const c = await callerSquiggle(req), no = peerRefusal({ owner: id, closed: s.private === true, caller: c, lead: !!(c && loadSquiggle(c)?.lead) });
          if (no) return json(res, { error: no.error }, no.status);
          return json(res, p[3] === 'events' ? eventsFor(id, Number(url.searchParams.get('n') || 400), await viewer(req, url.searchParams.get('human'), c)) : readText(path.join(sqDir(id), 'journal.md')));
        }
        case 'send': {
          const w = req.fromHub ? viaHub(b.via) : await whoSent(req, b.human); let text = b.text || '', images = (b.images || []).slice(0, 8);
          if (w.error) return json(res, { error: w.error }, 403);
          // Pins point at the picture on this squiggle's shared screen: the line and that picture go with the message.
          if (b.pins?.length) {
            const sc = liveScreen.get(id); if (sc?.kind !== 'image') return json(res, { error: 'pins need a picture on the shared screen' }, 400);
            let line; try { line = pinsLine(b.pins, sc.title); } catch (e) { return json(res, { error: e.message }, 400); }
            text = text.trim() ? `${text}\n${line}` : line; images = [sc.live ? `data:image/png;base64,${liveFeeds.get(id)?.png()?.toString('base64') || ''}` : sc.url, ...images].slice(0, 8); // the frame that was pinned
          }
          const names = req.fromHub && Array.isArray(b.names) ? b.names : [];
          send(id, text, w.from, { human: w.human, images: images.map((x, i) => saveImage(x, names[i])), via: w.via });
          if (w.from === 'owner' && chatLists.touch(w.human || 'owner', s.lead ? 'lead' : `dm:${id}`).changed) chatListsChanged(); // a 1:1 message opens the DM in Chat
          relayMentions(id, b.text || '', w.from, w.human); return json(res, 'ok');
        }
        case 'wake': { const w = req.fromHub ? viaHub(b.via) : await whoSent(req); if (w.error) return json(res, { error: w.error }, 403); return json(res, wake(id, b.why || 'asked', askerOf(w.from, w.human, id))); }
        case 'stop': stop(id); return json(res, 'ok');
        case 'clear': return json(res, clearChat(id));
        case 'screen': {
          const w = await whoSent(req, b.by), cs = w.caller && loadSquiggle(w.caller);
          // Before screen() touches the path, so a refusal can't tell whether a fenced file exists.
          const no = screenRefusal({ id, kind: b.kind === 'annotate' ? 'file' : b.kind, file: path.resolve(home(String(b.arg || ''))), caller: w.caller, lead: !!cs?.lead, claude: !!cs && !providerOf(cs), ownerClaude: !providerOf(s), config: ROOMCFG }, { dir: DATA });
          if (no) return json(res, { error: no.error }, no.status);
          return json(res, await screen(id, { ...b, by: w.human || w.from }));
        }
        case 'remove': return json(res, removeSquiggle(id));
        case 'update': {
          const { charter, ...meta } = b;
          checkModelEffort(meta, extraModels()); // only allowed models and efforts reach squiggle.json and the launch args
          if ('trust' in meta) meta.trust = trustLevel(meta.trust) ?? undefined; // the user or the lead sets it, never the squiggle itself
          const c = await callerSquiggle(req), owner = () => { try { return pass.session(req); } catch { return false; } };
          const leadId = listSquiggles().find((x) => x.lead)?.id || '';
          const no = updateRefusal(meta, s, { caller: c, callerLead: !!(c && loadSquiggle(c)?.lead), askers: (c && R(c).asked) || [], leadId, charter: charter != null, owner, passcode: !!roomCfg().passcode?.hash, user: USER });
          if (no) return json(res, { error: no.error, ...(no.unlock && { unlock: true }) }, no.status);
          // A task's worktree is deleted at merge, and a squiggle whose folder is gone can't start.
          if (meta.cwd && (path.resolve(home(meta.cwd)) + path.sep).startsWith(WT + path.sep)) return json(res, { error: `${meta.cwd} is a task's worktree and goes away at merge: keep ${s.name} in the repo; it can write its tasks' worktrees from there` }, 400);
          saveSquiggle({ ...s, ...meta, id });
          if (s.lead && ('look' in meta || 'lookSeed' in meta)) drawIcons();
          if (charter != null) {
            const f = path.join(sqDir(id), 'charter.md'), before = readText(f);
            fs.writeFileSync(f, charter.trim() + '\n'); R(id).charterAt = charter.trim() + '\n'; saveState();
            // The lead sees every charter a squiggle rewrote for itself, and who asked.
            if (c === id && id !== leadId && before.trim() !== charter.trim()) { inbox.push(`[${s.name} · CHARTER] rewrote its own charter (asked by ${R(c).asked.join(', ')}):\n${charterDiff(before, charter)}`); flushInbox(); }
          }
          emit(id, { k: 'meta' });
          return json(res, view(loadSquiggle(id)));
        }
      }
    }
    json(res, { error: 'not found' }, 404);
  } catch (e) {
    json(res, { error: String(e.message || e) }, 500);
  }
});

let portTries = process.env.SQUIGGLES_RESPAWN ? 40 : 0; // a respawn waits up to 10s for the old server to exit
server.on('error', (e) => { if (e.code === 'EADDRINUSE' && portTries-- > 0) setTimeout(() => server.listen(PORT, '127.0.0.1'), 250); else throw e; });
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Squiggles ${VERSION} on http://127.0.0.1:${PORT}`);
  // Shared on Cloudflare before the restart: open it again (a new URL), only while the passcode still qualifies.
  if (tunnel && roomCfg().cloudflare && shareReady()) tunnel.start().then((st) => console.log(st.url ? `Shared on ${st.url}` : `Cloudflare: ${st.error}`));
  // tailscale serve outlives this server: a room with no passcode doesn't stay shared. After listen, so it's only ever this port's own room.
  // A shorter old code stays shared behind its lock: this asks for any passcode, not a long one.
  if (CONFIG.tailnet && !pass.status({ headers: {}, socket: {} }).set) shareOff().catch((e) => console.error(`share off: ${e.message}`));
  // Squiggles commit only their own work: a checkout two squiggles share gets bin/hooks/pre-commit (commit-guard.mjs). Not from a temp workspace.
  if (!tempWorkspace(DATA)) {
    const byCwd = new Map(); for (const x of listSquiggles()) { const c = home(x.cwd); if (c && c !== ROOT) byCwd.set(c, (byCwd.get(c) || 0) + 1); }
    for (const [c, n] of byCwd) if (n > 1) installHook(c, path.join(ROOT, 'bin', 'hooks'), (set) => set && console.log(`commit guard hook: ${c}`));
  }
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => shutdown(0, false, `${sig}, parent ${process.ppid}`));
