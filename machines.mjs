// Machines: other Macs that run squiggles for this room, the hub.
// Hub: machines.json (0600, in the data folder) holds [{ name, hash, joined, lastSeen? }]; only a sha256 of each key, never the key.
// Host: hub.json (0600) holds { name, url, key }: the hub it answers to.
// Joining: the hub makes a one-time code (10 min); the host spends it at /api/machine/join and gets back a fresh key.
// The hub asks Tailscale who is calling and refuses tagged devices (servers, shared nodes): only your own Macs join.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { checkName, checkUrl } from './peers.mjs';

export const CODE_PREFIX = 'squiggles-machine1.';
const TTL = 10 * 60 * 1000, BAD_MAX = 10, WINDOW = 10 * 60 * 1000;
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));
const hashOf = (k) => digest(k).toString('hex');
const newKey = () => crypto.randomBytes(32).toString('base64url');
const bearer = (auth) => /^Bearer\s+(.+)$/i.exec(String(auth || ''))?.[1]?.trim();
const fail = (msg, kind) => Object.assign(new Error(msg), { kind });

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
  return { tags: Array.isArray(w?.Node?.Tags) ? w.Node.Tags : [], host: String(w?.Node?.ComputedName || w?.Node?.Name || '') };
}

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
    if (!caller.local) {
      let w; try { w = await whois(caller.ip); } catch { return { error: "can't tell which device this is (tailscale whois failed)", code: 403 }; }
      if (w.tags.length) return { error: `tagged devices can't join (${w.tags.join(', ')})`, code: 403 };
    }
    if (load().some((m) => m.name === name)) return { error: `${name} is already a machine here`, code: 409 };
    spent.push(pending.key); pending = null;
    const k = newKey();
    write(hubFile, [...load(), { name, hash: hashOf(k), joined: iso() }]);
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
  return { list, invited, code, cancel, remove, who, redeem, hub, hubKey, leave, join };
}
