// Which AI CLIs this Mac has, whether each is signed in, and the models it offers. Asked of the CLIs themselves, so a new
// model shows up without a code change. Every question has a time limit: a CLI can hang before it starts (macOS holding it).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIMIT = 10000;
// runs: the room can run squiggles on it. Order is the order a new room prefers them in.
export const CLIS = {
  claude: { label: 'Claude Code', runs: true, login: 'claude auth login' },
  codex: { label: 'Codex', runs: true, login: 'codex login' },
  cursor: { label: 'Cursor', runs: true, login: 'cursor-agent login' },
  pi: { label: 'Pi', runs: true, login: 'pi auth login <provider>' },
  muse: { label: 'Muse', runs: true, login: 'muse login' },
  agy: { label: 'Antigravity', runs: false, login: 'agy' },
};

// What's being asked right now: a CLI that hangs must not outlive the room. Each runs in a process group of its own and the
// whole group is ended: a launcher script killed alone left the program it had started hanging for good (Cursor's, 2027-01-02).
const live = new Set(), stop = (p) => { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } };
const start = (bin, args, opts) => { const p = spawn(bin, args, { detached: true, ...opts }); live.add(p); p.on('close', () => live.delete(p)).on('error', () => live.delete(p)); return p; };
process.on('exit', () => { for (const p of live) stop(p); });

// { code, out } of a short command; missing when there's no such program, hung when it ran out of time.
export const ask = (bin, args, ms = LIMIT, cwd = '/') => new Promise((res) => {
  const p = start(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd }), got = { out: '', err: '' };
  let hung = false, over = false;
  const end = (code, missing = false) => { if (over) return; over = true; clearTimeout(t); res({ code, ...got, missing, hung }); };
  const t = setTimeout(() => { hung = true; stop(p); end(null); }, ms);
  for (const [k, s] of [['out', p.stdout], ['err', p.stderr]]) s?.setEncoding('utf8').on('data', (d) => { if (got[k].length < 4 << 20) got[k] += d; });
  p.on('error', (e) => end(null, e.code === 'ENOENT')).on('close', (code) => end(code));
});

// One question to `codex app-server`.
export const askCodex = (bin, method, params = {}, ms = LIMIT) => new Promise((res) => {
  const p = start(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], cwd: '/' });
  let buf = '', over = false;
  const end = (r) => { if (over) return; over = true; clearTimeout(t); stop(p); res(r); };
  const t = setTimeout(() => end(null), ms), send = (m) => p.stdin.write(JSON.stringify(m) + '\n');
  p.on('error', () => end(null)); p.on('exit', () => end(null)); p.stdin.on('error', () => end(null));
  p.stdout.setEncoding('utf8').on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      let m; try { m = JSON.parse(buf.slice(0, i)); } catch {} buf = buf.slice(i + 1);
      if (m?.id === 1) { if (m.error) return end(null); send({ method: 'initialized' }); send({ id: 2, method, params }); }
      else if (m?.id === 2) return end(m.error ? null : m.result);
    }
  });
  send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'squiggles', version: '1' } } });
});

const ID = /^[\w./:@+-]{1,120}$/; // ids end up in launch arguments and option values
const clean = (l) => { const seen = new Set(); return l.filter((m) => ID.test(m.id) && !m.id.startsWith('-') && !seen.has(m.id) && seen.add(m.id)); };
export const codexModels = (r) => clean((r?.data || []).filter((m) => !m.hidden).map((m) => ({ id: String(m.model || m.id), name: String(m.displayName || m.id), ...(m.isDefault && { isDefault: true }) })));
// "id - Name (current, default)" lines under a heading.
export const cursorModels = (out) => clean(String(out).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split('\n').map((l) => /^\s*([\w.-]+)\s+-\s+(.+?)\s*$/.exec(l)).filter(Boolean)
  .map(([, id, name]) => ({ id, name: name.replace(/\s*\((?:current|default|, )+\)$/, ''), ...(/\bdefault\b/.test(name) && { isDefault: true }) })));
// A table: provider, model, then numbers.
export const piModels = (out) => clean(String(out).split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 3).map(([p, m]) => ({ id: `${p}/${m}`, name: m.split('/').pop() })));

// The folders in `pi list`: each installed plugin's path sits on its own line under its name.
export const piPackages = (out) => [...new Set(String(out).split('\n').map((l) => l.trim()).filter((l) => path.isAbsolute(l)))];

// Pi's own default from its settings. Without one nothing is picked for the user: its list can start with the dearest model there is.
export function piDefault(dir = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent')) {
  try { const { defaultProvider: p, defaultModel: m } = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')); return m ? (p ? `${p}/${m}` : m) : ''; } catch { return ''; }
}

// The default in Muse's own saved catalog, newest first: its list doesn't say.
export function museDefault(dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'muse', 'model-catalog')) {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const f of files) { const m = JSON.parse(fs.readFileSync(f, 'utf8')).rows?.find((x) => x.is_default); if (m) return m.model_id; }
  } catch {}
  return '';
}

const OUT = /not (?:logged|signed) in|sign[- ]?in required|log[- ]?in required|authentication required|(?:not |un)authenticated|signed out/i;
const bad = (r) => (r.missing ? 'not installed' : r.hung ? 'not responding' : '');
// '' when it can run, or why not. Only a clear "no" counts for Claude: an old CLI without `auth status` is taken as ready.
const SENSE = {
  async claude(bin, { ask }) {
    const r = await ask(bin, ['auth', 'status']); let out = false; try { out = JSON.parse(r.out).loggedIn === false; } catch {}
    return { why: bad(r) || (out ? 'signed out' : ''), models: [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }] };
  },
  async codex(bin, { ask, askCodex }) {
    const r = await ask(bin, ['login', 'status']), why = bad(r) || (r.code === 0 ? '' : 'signed out');
    return { why, models: why ? [] : codexModels(await askCodex(bin, 'model/list')) };
  },
  async cursor(bin, { ask }) {
    const r = await ask(bin, ['models']), models = r.code === 0 ? cursorModels(r.out) : [];
    return { why: bad(r) || (/keychain is locked/i.test(r.out + r.err) ? 'locked out of your keychain: start the room from a desktop login, not over SSH' : OUT.test(r.out + r.err) ? 'signed out' : models.length ? '' : 'no models listed'), models };
  },
  // A squiggle's pi runs with plugins off, so each model that only a plugin brings is listed with that plugin (ext): the room loads that one.
  async pi(bin, { ask, askPi = ask, piExt = [] }) {
    const list = async (args) => { const r = await askPi(bin, [...args, '--list-models']); return { r, models: r.code === 0 ? piModels(r.out) : [] }; };
    const bare = ['--no-extensions', ...piExt.flatMap((e) => ['-e', e])], [all, own] = await Promise.all([list([]), list(bare)]);
    const from = new Map(own.models.map((m) => [m.id, '']));
    if (all.models.some((m) => !from.has(m.id))) {
      const exts = piPackages((await askPi(bin, ['list'])).out), got = await Promise.all(exts.map((e) => list([...bare, '-e', e])));
      got.forEach((g, i) => { for (const m of g.models) if (!from.has(m.id)) from.set(m.id, exts[i]); });
    }
    const def = piDefault(), seen = [...new Map([...own.models, ...all.models].map((m) => [m.id, m])).values()];
    const models = seen.filter((m) => from.has(m.id)).map((m) => ({ ...m, ...(from.get(m.id) && { ext: from.get(m.id) }), ...(m.id === def && { isDefault: true }) }));
    return { why: bad(all.r) || (models.length ? '' : 'no provider signed in'), models };
  },
  async muse(bin, { ask }) {
    const u = await ask(bin, ['usage', '--json']), why = bad(u) || (u.code === 0 ? '' : 'signed out'); if (why) return { why, models: [] };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-look-')); // it won't start in a folder that holds its own or temp files
    const r = await ask(bin, ['exec', '--list-models'], LIMIT, dir).finally(() => fs.rmSync(dir, { recursive: true, force: true })), def = museDefault(), models = clean((r.code === 0 ? r.out : '').split('\n').map((l) => l.trim()).filter((l) => /^[\w.-]+$/.test(l)).map((id) => ({ id, name: id, ...(id === def && { isDefault: true }) })));
    return { why: models.length ? '' : 'no models listed', models };
  },
  // Only looked for, never started: until you've opened it once, macOS holds each start behind its own prompt.
  async agy(bin) { return { why: fs.existsSync(bin) ? '' : 'not installed', models: [] }; },
};

// { id: { label, runs, login, installed, why, models } }. A CLI that answered before and can't list now keeps its last models.
export async function sense(bins, was = {}, how = { ask, askCodex }) {
  const rows = await Promise.all(Object.keys(CLIS).filter((id) => bins[id]).map(async (id) => {
    let r; try { r = await SENSE[id](bins[id], how); } catch { r = { why: 'not responding', models: [] }; }
    const old = was[id]?.models || [], stale = !r.models.length && old.length > 0 && r.why !== 'not installed';
    return [id, { ...CLIS[id], installed: r.why !== 'not installed', why: r.why, models: stale ? old : r.models, ...(stale && { stale: true }) }];
  }));
  return Object.fromEntries(rows);
}
// What a new room starts on: the first CLI that's ready, Claude first, on that CLI's own default model. null when none is.
const defaultOf = (p) => (p.models.find((m) => m.isDefault) || p.models.find((m) => m.id === 'auto'))?.id;
export function startWith(found) {
  const id = Object.keys(CLIS).find((k) => found[k]?.runs && !found[k].why && (k === 'claude' || defaultOf(found[k])));
  return id ? { id, model: id === 'claude' ? '' : defaultOf(found[id]) } : null;
}
// One line for a room nothing can run in yet.
export function nothingReady(found) {
  const got = Object.values(found).filter((p) => p.installed && p.runs), pick = got.filter((p) => !p.why && p.models.length);
  if (pick.length) return `${pick.map((p) => p.label).join(' and ')} ${pick.length > 1 ? 'are' : 'is'} ready but names no default model. Pick one for the lead: open its sheet, or run set lead model <model>.`;
  return got.length ? `No AI CLI is ready yet. ${got.map((p) => `${p.label} is ${p.why}${/signed/.test(p.why) ? ` (run: ${p.login})` : ''}`).join('. ')}. This room starts by itself once one is.`
    : 'No AI CLI found. Install and sign in to Claude Code, Codex, Cursor or Pi: this room starts by itself once one is ready.';
}
