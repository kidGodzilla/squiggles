// Optional room passcode: casual snoop protection, not Fort Knox. room.json `passcode` holds a salted scrypt hash
// and the 'local skips' choice. Unlocking sets an HttpOnly SameSite=Strict cookie.
// Read once at boot, then memory only: writing room.json can't add a session; a swapped hash counts only after a
// restart, and gated merges check the caller's process tree first.
// Sessions are never written, so unlocks end with a restart.
// Local non-browser callers (the CLI, squiggles) always pass; a browser on this Mac passes only when local skips is on.
// A person in the room can have their own code (`codes`, by person id): it signs them in as themself, so nobody picks a name.
// The room's own code names nobody and is the owner's.
// With no passcode set, this computer gets in and nothing else: sharing never opens an unlocked room.
import crypto from 'node:crypto';

const COOKIE = 'agents_s', DAY = 864e5, TTL = 30 * DAY;
export const MIN_CODE = 8; // a leaked hash cracks a 4-digit code in minutes; on the public internet the try cap falls in days
const PROXIED = /\.(ts\.net|trycloudflare\.com)$/i; // hosts only tailscale serve or cloudflared hand us
const STEP = 5 * 60e3; // how long a typed code counts as fresh
// The public share this request came through, or '': Tailscale Funnel and Cloudflare tunnels each add their own header.
export const publicVia = (req) => (req.headers?.['tailscale-funnel-request'] ? 'Funnel'
  : req.headers?.['cf-connecting-ip'] || /\.trycloudflare\.com$/i.test(String(req.headers?.host || '').split(':')[0]) ? 'Cloudflare' : '');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hashCode = (code, salt) => crypto.scryptSync(String(code), salt, 32).toString('hex');

export function makePasscode({ read, write, now = () => Date.now(), localBrowser = async () => false, known = () => false }) {
  const codesOf = (p) => Object.fromEntries(Object.entries(p?.codes || {}).filter(([id, c]) => id !== 'owner' && typeof c?.salt === 'string' && /^[0-9a-f]{64}$/.test(c?.hash || '')).map(([id, c]) => [id, { salt: c.salt, hash: c.hash }]));
  const disk = (p) => {
    if (!p?.hash) return null;
    const codes = codesOf(p);
    return { salt: p.salt, hash: p.hash, localSkips: !!p.localSkips, ...(p.codeLen && { codeLen: p.codeLen }), ...(Object.keys(codes).length && { codes }) };
  };
  let mem = disk(read());
  if (read()?.sessions) write(mem); // sessions an older server stored
  const cfg = () => mem;
  const save = (p) => { mem = p?.hash ? { ...disk(p), sessions: p.sessions || {} } : null; write(disk(mem)); };
  const people = new Map(); // sha(token) -> the person whose own code opened that session
  const typed = new Map(); // sha(token) -> when the room's code was last typed in that session
  const fails = new Map(); // client -> { n, until }
  let recent = []; // failure times, all clients

  const cookieTok = (req) => (String(req.headers?.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`)) || [])[1] || '';
  // Belt and braces: a request naming the tailnet or tunnel host, or carrying Cloudflare's client header, came through a proxy.
  const isLocal = (req) => /^(::1|127\.|::ffff:127\.)/.test(req.socket?.remoteAddress || '') && !req.headers?.['x-forwarded-for'] && !req.headers?.['cf-connecting-ip'] && !PROXIED.test(String(req.headers?.host || '').split(':')[0]);
  // Node's fetch sends sec-fetch-mode too, so only these mark a browser.
  const isBrowser = (req) => ['sec-fetch-site', 'origin', 'cookie'].some((h) => req.headers?.[h] !== undefined) || /Mozilla\//.test(req.headers?.['user-agent'] || '');
  // Local non-browser callers (CLI, scripts) get their own bucket, so one can't lock out the user's browser on 127.0.0.1.
  // Browser headers are easy to send, so a local request joins the browser's bucket only once prove() found a real browser on the socket.
  const proven = new WeakSet();
  async function prove(req) { if (isLocal(req) && isBrowser(req) && await localBrowser(req)) proven.add(req); }
  // Behind a proxy, the address it saw: Cloudflare's cf-connecting-ip, else the last X-Forwarded-For entry (the proxy appends;
  // earlier entries are whatever the client sent).
  const client = (req) => String(req.headers?.['cf-connecting-ip'] || String(req.headers?.['x-forwarded-for'] || '').split(',').pop().trim() || req.socket?.remoteAddress || '').trim() + (isLocal(req) && !proven.has(req) ? ' cli' : '');
  const live = (p) => { const t = now(), s = {}; for (const [k, exp] of Object.entries(p.sessions || {})) if (exp > t) s[k] = exp; return s; };
  const hasSession = (req, p) => { const t = cookieTok(req); return !!t && (live(p)[sha(t)] || 0) > now(); };

  // The person whose own code opened this session, or '': the room's code and local callers name nobody.
  const who = (req) => { const p = cfg(); return p?.hash && hasSession(req, p) ? people.get(sha(cookieTok(req))) || '' : ''; };
  const guest = (req) => { const id = who(req); return !!id && id !== 'owner'; };

  function ok(req) {
    const p = cfg();
    if (!p?.hash) return isLocal(req);
    if (isLocal(req) && (!isBrowser(req) || p.localSkips)) return true;
    return hasSession(req, p);
  }
  // `codes`: who has their own, for the owner only.
  const status = (req) => {
    const p = cfg(), person = who(req), codes = ok(req) && !guest(req) ? Object.keys(p?.codes || {}) : [];
    return { set: !!p?.hash, ok: ok(req), localSkips: !!p?.localSkips, ...(person && { person }), ...(codes.length && { codes }) };
  };

  function issue(p, human = '') {
    const tok = crypto.randomBytes(32).toString('hex'), sessions = live(p);
    for (const m of [people, typed]) for (const k of m.keys()) if (!sessions[k]) m.delete(k);
    sessions[sha(tok)] = now() + TTL; if (human) people.set(sha(tok), human); else typed.set(sha(tok), now());
    save({ ...p, sessions }); return tok;
  }
  const cookie = (req, tok, age = TTL / 1000) => {
    const secure = req.headers?.['x-forwarded-proto'] === 'https' || PROXIED.test(String(req.headers?.host || '').split(':')[0]);
    return `${COOKIE}=${tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
  };

  const err = (m, code = 400) => Object.assign(new Error(m), { code });
  const same = (code, c) => crypto.timingSafeEqual(Buffer.from(c.hash, 'hex'), Buffer.from(hashCode(code, c.salt), 'hex'));
  // The code against the hash, behind the same per-client and global limits as unlocking. Step-up checks answer a wrong code
  // with 403: the page reloads to the lock screen on 401, which means the session ended.
  // `all` also tries each person's own code. Returns whose it was: '' for the room's.
  function check(req, p, code, bad = 401, all = false) {
    // An empty code is a slip, not a guess: refused without counting.
    if (code == null || code === '') throw err('wrong passcode', bad);
    const c = client(req), f = fails.get(c) || { n: 0, until: 0 }, t = now();
    recent = recent.filter((x) => t - x < 10 * 60000);
    if (f.until > t) throw err(`too many tries, wait ${Math.ceil((f.until - t) / 1000)} s`, 429);
    // The global cap is for remote guessing: remote failures fill it, and it never blocks this Mac.
    if (!isLocal(req) && recent.length >= 30) throw err('too many tries, wait a few minutes', 429);
    const hits = [['', p], ...(all ? Object.entries(p.codes || {}) : [])].filter(([, c]) => same(code, c)).map(([id]) => id).filter((id) => !id || known(id));
    if (!hits.length) {
      // Local failures stay out of the global count; a local process could read the hash from room.json anyway.
      f.n++; if (!isLocal(req)) recent.push(t);
      if (f.n >= 5) f.until = t + Math.min(15 * 60000, 30000 * 2 ** (f.n - 5));
      fails.set(c, f); throw err('wrong passcode', bad);
    }
    fails.delete(c); return hits[0];
  }
  // Gated merges: a live unlocked session cookie, from a browser that typed the passcode.
  // A person's own code never counts: these are the owner's.
  // Not ok(): local non-browser callers and local skips pass that. No passcode set means no sessions, so no.
  function session(req, what = 'merging gated work') {
    const p = cfg(); if (!p?.hash) throw err(`Set a room passcode first (Settings > Security): ${what} needs it`, 403);
    if (!hasSession(req, p) || guest(req)) throw Object.assign(err('Unlock with the room passcode first', 403), { unlock: true });
    return true;
  }

  // Messages between two people: a live cookie, the owner's or a person's own. Local skips and non-browser callers never pass.
  function signed(req, what = 'messaging') {
    const p = cfg(); if (!p?.hash) throw err(`Set a room passcode first (Settings > Security): ${what} needs it`, 403);
    if (!hasSession(req, p)) throw Object.assign(err('Unlock with the room passcode first', 403), { unlock: true });
    return true;
  }

  // The room's own computer: isLocal (no x-forwarded-for, Host not .ts.net: tailscale serve proxies
  // tailnet requests to 127.0.0.1) and a live cookie. No CLI pass, no local skips.
  function owner(req, what = 'approving a watch') {
    const p = cfg(); if (!p?.hash) throw err(`Set a room passcode first (Settings > Security): ${what} needs it`, 401);
    if (!isLocal(req)) throw err('This works only on the computer running the room', 403);
    if (!hasSession(req, p) || guest(req)) throw Object.assign(err('Unlock with the room passcode first', 401), { unlock: true });
    return true;
  }

  // Running an ask or approving a watch: the room's own computer, or the shared tailnet address. A live cookie either way; never a public link, never
  // a person's own code. Away from the computer the caller's process can't be seen, so the code must also have been typed
  // in the last few minutes: a stolen or forgotten session runs nothing.
  function runner(req, what = 'running an ask') {
    if (guest(req)) throw err('Only the owner runs commands', 403);
    if (isLocal(req)) return owner(req, what);
    const via = publicVia(req); if (via) throw err(`${what[0].toUpperCase()}${what.slice(1)} is off over a public ${via} link: use the computer running the room, or your tailnet`, 403);
    const p = cfg(); if (!p?.hash) throw err(`Set a room passcode first (Settings > Security): ${what} needs it`, 401);
    if (!hasSession(req, p)) throw Object.assign(err('Unlock with the room passcode first', 401), { unlock: true });
    return true;
  }
  function fresh(req, what = 'running an ask') {
    if (isLocal(req)) return true;
    const t = typed.get(sha(cookieTok(req)));
    if (t !== undefined && now() - t < STEP) return true;
    throw Object.assign(err(`Type the room passcode again: ${what} from here needs it`, 403), { stepUp: true });
  }

  // The person at a page: an unlocked session, or on this computer a real browser. Headers alone prove nothing (`localBrowser`
  // asks who holds the socket), so a detached child forging them stays a terminal.
  async function page(req) {
    const p = cfg();
    if (p?.hash && hasSession(req, p)) return true;
    if (p?.hash && !p.localSkips) return false;
    return isLocal(req) && isBrowser(req) && await localBrowser(req);
  }

  // Returns { body, cookie? }. Throws Error with .code for HTTP status.
  // Changing, clearing or loosening a set passcode needs the current one, from anyone, CLI included.
  function allowed(req, b = {}, p = cfg() || {}) {
    if (!ok(req)) throw err('locked', 401);
    if (p.hash && ['set', 'clear', 'local', 'person-set', 'person-remove'].includes(b.op)) check(req, p, b.old, 403);
  }

  const taken = (code, p, but = '') => Object.entries(p.codes || {}).some(([id, c]) => id !== but && same(code, c));
  const endFor = (human) => {
    if (!mem) return;
    const sessions = live(mem);
    for (const [k, id] of people) if (id === human) { delete sessions[k]; people.delete(k); typed.delete(k); }
    save({ ...mem, sessions });
  };
  // The person left the room, or lost their code: it stops working and their devices are locked out.
  const forget = (human) => {
    if (!mem) return;
    const { [human]: _, ...codes } = mem.codes || {};
    save({ ...mem, codes, sessions: mem.sessions }); endFor(human);
  };

  function op(req, b = {}) {
    const p = cfg() || {};
    if (b.op === 'unlock') {
      if (!p.hash) return { body: status(req) };
      const human = check(req, p, b.code, 401, true);
      return { body: { ...status(req), ok: true, ...(human && { person: human }) }, cookie: cookie(req, issue(p, human)) };
    }
    if (b.op === 'lock') {
      const t = cookieTok(req);
      if (t && p.sessions) { const sessions = live(p); delete sessions[sha(t)]; people.delete(sha(t)); typed.delete(sha(t)); save({ ...p, sessions }); }
      return { body: { ...status(req), ok: false }, cookie: cookie(req, '', 0) };
    }
    // The code again, in a session already open. Same limits as unlocking; a wrong one leaves the session alone.
    if (b.op === 'confirm') { session(req, 'confirming'); check(req, p, b.code, 403); typed.set(sha(cookieTok(req)), now()); return { body: { ...status(req), ok: true } }; }
    allowed(req, b, p);
    if (b.op === 'set') {
      const code = String(b.code ?? '');
      if (code.length < MIN_CODE || code.length > 64) throw err(`passcode: ${MIN_CODE} to 64 characters`);
      if (taken(code, p)) throw err("That is someone's own passcode. Pick another");
      const me = who(req), salt = crypto.randomBytes(16).toString('hex');
      people.clear(); typed.clear();
      const next = { salt, hash: hashCode(code, salt), localSkips: !!p.localSkips, codeLen: code.length, codes: p.codes, sessions: {} }; // codeLen: older codes may be shorter, and sharing needs MIN_CODE+
      save(next);
      // The device that set it stays unlocked; every other session ends.
      return isBrowser(req) ? { body: { ...status(req), ok: true, ...(me && { person: me }) }, cookie: cookie(req, issue(next, me)) } : { body: status(req) };
    }
    if (b.op === 'clear') { people.clear(); typed.clear(); save(null); return { body: status(req), cookie: cookie(req, '', 0) }; }
    if (b.op === 'local') { if (!p.hash) throw err('no passcode set'); save({ ...p, localSkips: !!b.on }); return { body: status(req) }; }
    if (b.op === 'person-set' || b.op === 'person-remove') {
      const human = String(b.human || '');
      if (!p.hash) throw err('Set a room passcode first');
      if (human === 'owner') throw err("The owner uses the room's own passcode");
      if (b.op === 'person-remove') { forget(human); return { body: status(req) }; }
      if (!known(human)) throw err('No such person in the room', 404);
      const code = String(b.code ?? '');
      if (code.length < MIN_CODE || code.length > 64) throw err(`passcode: ${MIN_CODE} to 64 characters`);
      if (same(code, p)) throw err('That is the room passcode. Pick another');
      if (taken(code, p, human)) throw err('Someone else already has that passcode. Pick another');
      const salt = crypto.randomBytes(16).toString('hex');
      save({ ...p, codes: { ...p.codes, [human]: { salt, hash: hashCode(code, salt) } } });
      endFor(human); // a new code ends the old one's devices
      return { body: status(req) };
    }
    if (b.op === 'status' || !b.op) return { body: status(req) };
    throw err('op: unlock, confirm, lock, set, clear, local, person-set, person-remove or status');
  }

  return { ok, status, who, forget, endFor, op, allowed, prove, session, signed, owner, runner, fresh, page, codeLen: () => mem?.codeLen || 0, isLocal };
}
