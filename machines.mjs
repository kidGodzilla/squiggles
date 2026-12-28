// Machines: other Macs that run squiggles for this room, the hub.
// Hub: machines.json (0600, in the data folder) holds [{ name, hash, joined, lastSeen? }]; only a sha256 of each key, never the key.
// Host: hub.json (0600) holds { name, url, key }: the hub it answers to.
// Joining: the hub makes a one-time code (10 min); the host spends it at /api/machine/join and gets back a fresh key.
// The hub asks Tailscale who is calling and refuses tagged devices (servers, shared nodes): only your own Macs join.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { checkName, checkUrl } from './peers.mjs';
import { BUNDLE_MAX } from './branches.mjs';

export const CODE_PREFIX = 'squiggles-machine1.';
const TTL = 10 * 60 * 1000, BAD_MAX = 10, WINDOW = 10 * 60 * 1000;
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));
const hashOf = (k) => digest(k).toString('hex');
const newKey = () => crypto.randomBytes(32).toString('base64url');
const bearer = (auth) => /^Bearer\s+(.+)$/i.exec(String(auth || ''))?.[1]?.trim();
const fail = (msg, kind) => Object.assign(new Error(msg), { kind });
// The hub's proof on a call to a joined host: derived from the host key's hash, which the hub keeps and the host can
// compute. A process on the host can forge x-forwarded-for; it can't make this without reading hub.json.
export const HUB_TAG = 'x-hub-tag';
export const hubTag = (hash) => crypto.createHmac('sha256', Buffer.from(String(hash), 'hex')).update('squiggles hub call').digest('base64url');

export function decodeCode(code) {
  const s = String(code || '').trim();
  if (!s.startsWith(CODE_PREFIX)) return null;
  try {
    const c = JSON.parse(Buffer.from(s.slice(CODE_PREFIX.length), 'base64url').toString('utf8'));
    return { name: checkName(c.name), url: checkUrl(c.url), key: String(c.key || ''), exp: Number(c.exp) || 0 };
  } catch { return null; }
}

// The tailnet address that called, as tailscale serve reports it. The server listens on 127.0.0.1, so the socket is always
// loopback; serve appends the real caller to x-forwarded-for, so the last entry is the one serve wrote (a client can only
// prepend). No header at all: a caller on this Mac. Anything else (a socket that isn't loopback) is refused.
export function callerAddr(req) {
  const sock = String(req.socket?.remoteAddress || '');
  if (!/^(127\.|::1$|::ffff:127\.)/.test(sock)) return { error: 'not through tailscale serve' };
  const xff = req.headers['x-forwarded-for'];
  if (!xff) return { local: true };
  const ip = String(xff).split(',').pop().trim();
  return ip ? { ip } : { error: 'no caller address' };
}

// whois(ip) -> { tags: [] , host } from `tailscale whois --json`. Fails closed: no answer, no join.
export function parseWhois(out) {
  const w = JSON.parse(out);
  const n = w?.Node || {}, dns = String(n.Name || '').replace(/\.$/, '').toLowerCase(), addrs = (Array.isArray(n.Addresses) ? n.Addresses : []).map((x) => String(x).split('/')[0]);
  return { tags: Array.isArray(n.Tags) ? n.Tags : [], host: String(n.ComputedName || n.Name || ''), ...(dns && { dns }), ...(addrs.length && { addrs }) };
}

// The board and chat calls a joined host sends to its hub, and the only routes where the hub takes a machine key.
export const hubRoute = (method, p) => (method === 'GET' && p === '/api/board') || (method === 'POST' && (p === '/api/tasks' || p === '/api/goals')) || p.startsWith('/api/chat/');
// What only this Mac or its hub may do on a joined host: wake, message or stop a squiggle, file or run an ask.
export const hostOnly = (method, p) => method === 'POST' && (p === '/api/asks' || p === '/api/machine/bundle' || /^\/api\/squiggles\/[^/]+\/(send|wake|stop|clear)$/.test(p));
// The squiggle a host says is calling: a plain id or nothing.
export const forwardedSquiggle = (h) => { const s = String(h || ''); return !s ? '' : /^[a-z0-9][a-z0-9-]{0,39}$/.test(s) ? s : null; };

export function createMachines({ hubFile, hostFile, now = Date.now, fetchFn = globalThis.fetch, whois = async () => { throw new Error('no whois'); } }) {
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const write = (f, v) => { fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', { mode: 0o600 }); fs.chmodSync(f, 0o600); };
  const load = () => { const v = read(hubFile, []); return Array.isArray(v) ? v : []; };
  const iso = () => new Date(now()).toISOString();
  const bad = [];
  const recent = () => { const t = now(); while (bad.length && t - bad[0] > WINDOW) bad.shift(); return bad; };
  const guess = () => { if (recent().length >= BAD_MAX) return { error: 'too many bad keys, try later', code: 429 }; bad.push(now()); return { error: 'unknown key', code: 401 }; };
  let pending = null; const spent = [];

  // ----- hub -----
  const list = () => load().map(({ hash, ...m }) => m);
  const invited = () => pending && pending.exp > now() ? { expires: new Date(pending.exp).toISOString() } : null;
  function code(hubName, hubUrl) {
    const name = checkName(hubName), url = checkUrl(hubUrl);
    pending = { key: newKey(), exp: now() + TTL };
    return { code: CODE_PREFIX + Buffer.from(JSON.stringify({ name, url, key: pending.key, exp: pending.exp })).toString('base64url'), expires: new Date(pending.exp).toISOString() };
  }
  function cancel() { const had = !!invited(); pending = null; return had ? 'code cancelled' : 'no code open'; }
  function remove(name) {
    const v = load(), n = v.filter((m) => m.name !== String(name || '').toLowerCase());
    if (n.length === v.length) throw new Error(`no machine ${name}`);
    write(hubFile, n); return `removed ${name}`;
  }
  // Which machine holds this key? Every hash is compared so timing says nothing. Stamps lastSeen (at most once a minute).
  function who(auth) {
    const key = bearer(auth); if (!key) return guess();
    const h = hashOf(key), v = load(); let found = null;
    for (const m of v) if (same(h, m.hash) && !found) found = m;
    if (!found) return guess();
    if (!found.lastSeen || now() - Date.parse(found.lastSeen) > 60000) { found.lastSeen = iso(); write(hubFile, v); }
    return { machine: found.name };
  }
  // A host spends our code: { name, key } or { error, code }. caller: callerAddr(req).
  async function redeem(auth, them = {}, caller = {}) {
    const key = bearer(auth);
    if (key && spent.some((d) => same(key, d))) return { error: 'code already used', code: 409 };
    if (!key || !pending || !same(key, pending.key)) return guess();
    if (pending.exp <= now()) { pending = null; return { error: 'code expired', code: 410 }; }
    let name; try { name = checkName(them.name); } catch (e) { return { error: e.message, code: 400 }; }
    if (caller.error) return { error: caller.error, code: 403 };
    let dns = ''; // the host's tailnet name: the only place the hub sends its wakes
    if (!caller.local) {
      let w; try { w = await whois(caller.ip); } catch { return { error: "can't tell which device this is (tailscale whois failed)", code: 403 }; }
      if (w.tags.length) return { error: `tagged devices can't join (${w.tags.join(', ')})`, code: 403 };
      dns = w.dns || '';
    }
    if (load().some((m) => m.name === name)) return { error: `${name} is already a machine here`, code: 409 };
    spent.push(pending.key); pending = null;
    const k = newKey();
    write(hubFile, [...load(), { name, hash: hashOf(k), joined: iso(), ...(dns ? { dns } : caller.local ? { local: true } : {}) }]);
    return { name, key: k };
  }

  // ----- host -----
  const hub = () => { const h = read(hostFile, null); return h && h.key ? { name: h.name, url: h.url, joined: h.joined } : null; };
  const hubKey = () => read(hostFile, null)?.key || '';
  function leave() { if (!hub()) return 'not joined to a hub'; fs.rmSync(hostFile, { force: true }); return 'left the hub'; }
  async function join(c0, selfName) {
    const c = decodeCode(c0);
    if (!c) throw fail("That isn't a machine code.", 'code');
    if (hub()) throw fail(`Already joined to ${hub().name}. Leave first.`, 'exists');
    if (c.exp <= now()) throw fail('That code has expired. Make a new one on the hub.', 'expired');
    const name = checkName(selfName);
    // No redirects: a 30x would carry the code to wherever it points.
    const r = await fetchFn(`${c.url}/api/machine/join`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', authorization: `Bearer ${c.key}` }, body: JSON.stringify({ name }), signal: AbortSignal.timeout(15000) })
      .catch((e) => { throw fail(`Can't reach ${c.name}: ${e.cause?.code || e.message}. Both Macs must be on the tailnet.`, 'unreachable'); });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 410) throw fail('That code has expired. Make a new one on the hub.', 'expired');
      if (r.status === 409 && /used/.test(out.error || '')) throw fail('That code was already used. Make a new one on the hub.', 'used');
      if (r.status === 401) throw fail('That code was cancelled or replaced. Make a new one on the hub.', 'used');
      throw fail(`${c.name} refused: ${out.error || r.status}`, 'refused');
    }
    if (!out.key || String(out.key).length < 32) throw fail(`${c.name} sent no key`, 'refused');
    write(hostFile, { name: c.name, url: c.url, key: out.key, joined: iso() });
    return { name: c.name, url: c.url };
  }
  // May this caller (callerAddr) do a hostOnly call here? This Mac, or the hub: its tag (hubTag) and its own device by tailscale whois (its ts.net
  // name or address in the hub URL, untagged). Any other tailnet device, your phone included, is refused: the page lives
  // on the hub. Not joined: { open } and the usual rules apply. -> { local } | { hub } | { open } | { error }
  async function fromHub(caller = {}, tag = '') {
    if (caller.error) return { error: caller.error };
    if (caller.local) return { local: true };
    const h = hub(); if (!h) return { open: true };
    if (!tag || !same(String(tag), hubTag(hashOf(hubKey())))) return { error: `only ${h.name} can wake, message or run asks on this Mac` };
    let w; try { w = await whois(caller.ip); } catch { return { error: "can't tell which device this is (tailscale whois failed)" }; }
    const at = new URL(h.url).hostname.toLowerCase();
    if (!w.tags.length && (w.dns === at || (w.addrs || []).includes(at))) return { hub: true };
    return { error: `only ${h.name} can wake, message or run asks on this Mac` };
  }
  // Send one board or chat call to the hub with this Mac's key and the calling squiggle's id. Never a cookie or a person:
  // the hub treats it as that squiggle, or as a terminal when no squiggle called. -> { status, body }
  async function forward(method, pathAndQuery, b, squiggle = '') {
    const h = read(hostFile, null); if (!h?.key) throw new Error('not joined to a hub');
    const r = await fetchFn(`${h.url}${pathAndQuery}`, { method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${h.key}`, ...(squiggle && { 'x-squiggle': squiggle }) }, ...(method === 'GET' ? {} : { body: JSON.stringify(b ?? {}) }) })
      .catch((e) => ({ status: 502, err: `Can't reach the hub ${h.name}: ${e.cause?.code || e.message}. The board and chat live there.` }));
    if (r.err) return { status: r.status, body: { error: r.err } };
    const out = await r.json().catch(() => ({ error: `${h.name} sent no JSON (${r.status})` }));
    if (r.status === 401 && !(out && out.unlock)) return { status: 401, body: { error: `${h.name} refused this Mac's key (${out?.error || 'unknown key'}). If it was removed there: machine leave, then join with a new code.` } };
    return { status: r.status, body: out };
  }
  // Host -> hub status: this Mac's squiggles, safe fields only, so the hub's Room and Chat can show them.
  // url: where the hub reaches this Mac's room, for wakes and messages. events: { id: [event] } the hub said it lacks.
  const pushState = (squiggles, url = '', events = null) => forward('POST', '/api/machine/state', { squiggles: squiggles.map(safeState), ...(url && { url }), ...(events && { events }) });

  // ----- hub: what joined Macs last reported. Memory only; a report older than STATE_TTL is gone. -----
  const reports = new Map(); // machine -> { at, squiggles, url }
  // A host squiggle's recent events, as its host pushed them: the hub's chat and Room read these. Memory only.
  // Private-channel events and other people's 1:1s never cross: the host leaves them out and the hub drops any that come.
  // The owner's own 1:1 crosses with its stamp, so the hub shows it to the owner and squiggles only.
  const mirror = new Map(); // id -> [event]
  const ownersOnly = (priv) => Array.isArray(priv) && priv.every((c) => c === 'person:owner');
  function takeEvents(id, evs) {
    if (!mirror.has(id)) mirror.set(id, []);
    if (!Array.isArray(evs)) return [];
    const have = mirror.get(id) || [], last = have.at(-1)?.ts || 0, same = new Set(have.filter((e) => e.ts === last).map((e) => JSON.stringify(e)));
    const add = [];
    for (const e of evs.slice(-MIRROR_KEEP)) {
      if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.ts !== 'number' || typeof e.k !== 'string' || e.k === 'screen' || (e.priv && !ownersOnly(e.priv)) || e.ts < last) continue;
      const j = JSON.stringify(e); if (j.length > EVENT_MAX || (e.ts === last && same.has(j))) continue;
      add.push(e);
    }
    if (add.length) mirror.set(id, have.concat(add).slice(-MIRROR_KEEP));
    return add;
  }
  const eventsOf = (id) => mirror.get(id) || null;
  // The URL a host says it answers on, kept only if it's that host: its tailnet name from the join, or this Mac when it joined from here.
  function hostUrl(machine, u) {
    const m = load().find((x) => x.name === machine); if (!m || !u) return '';
    let x; try { x = new URL(String(u)); } catch { return ''; }
    if (!/^https?:$/.test(x.protocol) || x.username || x.password) return '';
    const h = x.hostname.toLowerCase();
    return (m.dns ? h === m.dns : m.local && ['127.0.0.1', 'localhost', '[::1]'].includes(h)) ? x.origin : '';
  }
  // -> { added, have, changed, gone } | { error }. isOurs(id): a squiggle living on this hub, which a host can't claim.
  function report(machine, list, isOurs = () => false, url = '', events = null) {
    if (!Array.isArray(list) || list.length > 200) return { error: 'squiggles: a list of at most 200' };
    const taken = new Set([...reports].filter(([m]) => m !== machine).flatMap(([, r]) => r.squiggles.map((x) => x.id)));
    const out = [], seen = new Set();
    for (const s0 of list) {
      const id = forwardedSquiggle(s0?.id); if (!id || seen.has(id) || isOurs(id) || taken.has(id)) continue;
      seen.add(id); out.push({ ...safeState(s0), id, host: machine });
    }
    const before = new Map((reports.get(machine)?.squiggles || []).map((x) => [x.id, x]));
    reports.set(machine, { at: now(), squiggles: out, url: hostUrl(machine, url) });
    for (const id of before.keys()) if (!seen.has(id)) mirror.delete(id);
    const added = [], have = {};
    for (const x of out) {
      for (const e of takeEvents(x.id, events && typeof events === 'object' ? events[x.id] : null)) added.push([x.id, e]);
      have[x.id] = mirror.get(x.id)?.at(-1)?.ts || 0;
    }
    return { added, have, changed: out.filter((x) => { const b = before.get(x.id); return !b || b.status !== x.status || b.note !== x.note; }), gone: [...before.keys()].filter((id) => !seen.has(id)) };
  }
  // Every live host squiggle, each with its host's name. A removed Mac's report goes with it.
  function remote() {
    const live = new Set(list().map((m) => m.name)), t = now();
    for (const [m, r] of reports) if (!live.has(m) || t - r.at > STATE_TTL) { for (const x of r.squiggles) mirror.delete(x.id); reports.delete(m); }
    return [...reports.values()].flatMap((r) => r.squiggles);
  }
  const hostOf = (id) => remote().find((x) => x.id === id)?.host || '';
  // Hub -> host: wake, message, stop or clear a squiggle living on a joined Mac. The host lets it in by the hub's tailnet
  // identity and its tag (fromHub); b.via names who sent it here. -> { status, body }
  const tagFor = (machine) => { const m = load().find((x) => x.name === machine); return m ? { [HUB_TAG]: hubTag(m.hash) } : {}; };
  async function toHost(id, action, b) {
    const m = hostOf(id), url = m && reports.get(m)?.url;
    if (!m) return { status: 404, body: { error: 'no such squiggle' } };
    if (!url) return { status: 503, body: { error: `${m} hasn't said where to reach it: turn on Share the room there` } };
    const r = await fetchFn(`${url}/api/squiggles/${id}/${action}`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(b.images ? 120000 : 15000), headers: { 'content-type': 'application/json', ...tagFor(m) }, body: JSON.stringify(b) })
      .catch((e) => ({ err: `Can't reach ${m}: ${e.cause?.code || e.message}` }));
    if (r.err) return { status: 502, body: { error: r.err } };
    return { status: r.status, body: await r.json().catch(() => ({ error: `${m} sent no JSON (${r.status})` })) };
  }
  // Hub -> host: a review branch's commits the hub lacks, as a git bundle. q: { repo, branch, have }.
  // -> { status, tip, bundle? } | { status, error }
  async function bundleFrom(machine, q) {
    const url = reports.get(machine)?.url;
    if (!url) return { status: 503, error: `${machine} hasn't said where to reach it: turn on Share the room there` };
    const r = await fetchFn(`${url}/api/machine/bundle`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(300000), headers: { 'content-type': 'application/json', ...tagFor(machine) }, body: JSON.stringify(q) })
      .catch((e) => ({ err: `Can't reach ${machine}: ${e.cause?.code || e.message}` }));
    if (r.err) return { status: 502, error: r.err };
    if (r.status === 200 && /octet-stream/.test(r.headers.get('content-type') || '')) {
      // Read no more than BUNDLE_MAX: a host can't fill the hub's memory or disk.
      const big = { status: 413, error: `${machine} sent over ${BUNDLE_MAX >> 20} MB` };
      if (Number(r.headers.get('content-length') || 0) > BUNDLE_MAX) { r.body?.cancel?.().catch(() => {}); return big; }
      const parts = []; let n = 0;
      for await (const c of r.body || []) { n += c.length; if (n > BUNDLE_MAX) { r.body.cancel?.().catch(() => {}); return big; } parts.push(c); }
      return { status: 200, tip: r.headers.get('x-tip') || '', bundle: Buffer.concat(parts) };
    }
    const b = await r.json().catch(() => ({ error: `${machine} sent no JSON (${r.status})` }));
    return { status: r.status, ...(r.status === 200 ? { tip: b.tip } : { error: b.error || `${machine} said ${r.status}` }) };
  }
  return { list, invited, code, cancel, remove, who, redeem, hub, hubKey, leave, join, forward, fromHub, pushState, report, remote, hostOf, toHost, bundleFrom, eventsOf };
}
export const STATE_TTL = 2 * 60 * 1000;
export const MIRROR_KEEP = 400, EVENT_MAX = 16 * 1024; // a host squiggle's events the hub keeps, and the biggest one it takes
// What a host may tell the hub about one squiggle: no session, cwd, charter or costs.
const STATE_KEYS = { name: 40, role: 120, status: 20, note: 2000, model: 60, look: 40, lookSeed: 40, lastWake: 40, lastEnd: 40 };
export function safeState(s = {}) {
  const o = { id: String(s.id || '') };
  for (const [k, n] of Object.entries(STATE_KEYS)) if (typeof s[k] === 'string' || typeof s[k] === 'number') o[k] = String(s[k]).slice(0, n);
  for (const k of ['paused', 'private']) if (s[k] === true) o[k] = true;
  return o;
}
