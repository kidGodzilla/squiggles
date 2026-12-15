// Merges upload themselves when the room setting `uploads` is on: after a merge the server pushes that repo's main or master to GitHub, through push.mjs.
// One that doesn't go up stays here with its reason until it does: the Review tab and `merges` list it, Retry and `merge upload <repo>` run it again.
// On disk before it starts, so a restart mid-upload shows as failed. It is never resumed alone: only a merge, or a Retry by the user or the lead, uploads main.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAIN } from './push.mjs';

export function createUploads({ file, push, pushMerged, level, home = os.homedir(), onChange = () => {}, now = () => new Date().toISOString() }) {
  const full = (r) => path.resolve(home, String(r || '').trim().replace(/^~(?=\/|$)/, home)), name = (r) => path.basename(r).toLowerCase();
  const read = () => { try { const l = JSON.parse(fs.readFileSync(file, 'utf8')).uploads; return Array.isArray(l) ? l : []; } catch { return []; } };
  const save = (l) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify({ uploads: l }, null, 1)); fs.renameSync(`${file}.tmp`, file); onChange(); };
  const key = (e) => `${e.repo.toLowerCase()}:${e.base}`, others = (e) => read().filter((x) => key(x) !== key(e));
  const running = new Map(); // key -> { again, done }
  { const l = read(); if (l.some((e) => e.status !== 'failed')) save(l.map((e) => e.status === 'failed' ? e : { ...e, status: 'failed', why: 'the server restarted mid-upload' })); }

  // gated: the user or the lead approved the merge (or pressed Retry), the one case main goes up on a gated-only repo.
  // A merge landing while its repo uploads runs once more after, so the newest main is what ends up on GitHub.
  function start({ repo, base, by = 'unknown', gated = false }) {
    if (!MAIN.test(base || '')) return null;
    const e = { repo: full(repo), base, by, at: now(), status: 'uploading' }, k = key(e), cur = running.get(k);
    if (cur) { cur.again = { by, gated: gated || !!cur.again?.gated }; return cur.done; }
    const me = { again: null }; running.set(k, me); save([...others(e), e]);
    me.done = (async () => {
      let next = { by, gated }, why = '';
      while (next) {
        why = ''; me.again = null;
        try { const r = await (next.gated ? pushMerged : push)({ repo: e.repo, branch: base, by: next.by }); if (!r.ok) why = r.result || 'the push failed'; }
        catch (x) { if (!x.nowhere) why = x.message; } // a repo with no GitHub origin has nowhere to go: not a failure
        next = me.again;
      }
      running.delete(k); save(why ? [...others(e), { ...e, status: 'failed', why }] : others(e));
      return { ok: !why, ...(why && { why }) };
    })();
    return me.done;
  }
  // What hasn't gone up. Pushed another way since (a terminal)? Then it's level, and it goes.
  async function list() {
    const gone = [];
    for (const e of read()) if (e.status === 'failed' && !running.has(key(e)) && await level(e.repo, e.base).catch(() => false)) gone.push(key(e));
    if (gone.length) save(read().filter((e) => !gone.includes(key(e)) || running.has(key(e))));
    return read();
  }
  // Retry names a listed repo, by folder name or path. Nothing else: this is not a way to push any main.
  function retry(repo, by) {
    const l = read(), exact = l.filter((e) => e.repo.toLowerCase() === full(repo).toLowerCase()), hit = exact.length ? exact : l.filter((e) => name(e.repo) === String(repo || '').trim().toLowerCase());
    if (!hit.length) throw new Error(`${repo || 'that repo'} has no merge waiting to upload`);
    if (hit.length > 1) throw new Error(`more than one ${repo} is waiting: name its folder`);
    return start({ repo: hit[0].repo, base: hit[0].base, by, gated: true });
  }
  return { start, list, retry };
}
