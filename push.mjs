// Squiggles push their commits to GitHub through the server, since the fence refuses `git push` (REASONS.push).
// The CLI (`push <repo> [branch]`) and the Merge tab's Push button call POST /api/push; this runs it.
// One branch, fast-forward only, to a GitHub origin, never main/master of a gated-only repo. The one exception is
// pushMerged: the server's own upload after a merge the user or the lead approved (uploads.mjs). /api/push never reaches it.
// Every check fails closed. git runs with a fixed argv (no shell), a timeout, no prompts, no hooks and none of the repo's
// own config that could run a command or reroute the push. Every attempt, refused or not, is a line in runs/pushes.jsonl.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathReason, secretReason } from './fence.mjs';

// GitHub only: https://github.com/<owner>/<repo>(.git) or git@github.com:<owner>/<repo>(.git). No user, port or other host.
const NAME = '[A-Za-z0-9_.-]+';
const GITHUB = new RegExp(`^(?:https://github\\.com/|git@github\\.com:)${NAME}/${NAME}$`);
export const isGitHub = (url) => GITHUB.test(String(url)) && !/\.\./.test(url);
// A branch name we pass as refs/heads/<b>:refs/heads/<b>; git check-ref-format runs on it too.
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*\.lock(?:\/|$))[A-Za-z0-9._/-]{1,200}(?<![./])$/;
// The repo's own config (local or worktree scope) may hold only these keys. A refuse-list missed log.showSignature
// with gpg.program (log runs it on a signed commit) and a second remote's promisor + uploadpack (a missing object runs it).
// Remote and branch names are free, the setting under them is not. hooksPath and the push/submodule keys are overridden by SAFE.
const ALLOWED = new RegExp(`^(?:${[
  'core\\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|hookspath)',
  'extensions\\.(?:worktreeconfig|objectformat)', 'remote\\..+\\.(?:url|fetch|prune|tagopt)',
  'branch\\..+\\.(?:remote|merge|rebase|description|vscode-merge-base)', 'user\\.(?:name|email)', 'lfs\\.repositoryformatversion',
  'submodule\\.(?:active|recurse)', 'push\\.(?:followtags|recursesubmodules)', 'pull\\.(?:rebase|ff)',
].join('|')})$`, 'is');
export const configAllowed = (key) => ALLOWED.test(String(key)) && !/^remote\.origin\.pushurl$/i.test(key);
// Fixed overrides on every git call: no hooks of any kind, no fsmonitor, no tags or submodules riding along.
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'push.followTags=false', '-c', 'push.recurseSubmodules=no', '-c', 'submodule.recurse=false', '-c', 'protocol.ext.allow=never'];
const lower = (p) => p.toLowerCase();
const inside = (p, dir) => lower(p) === lower(dir) || lower(p).startsWith(lower(dir).replace(/\/$/, '') + '/');
const repoKey = (p, home) => { const x = String(p || '').trim().replace(/^~(?=\/|$)/, home); try { return lower(fs.realpathSync.native(x)); } catch { return lower(path.resolve(x)); } };

export const MAIN = /^(main|master)$/;
class Refused extends Error {}
const no = (m, more) => { throw Object.assign(new Refused(m), more); };
const NOWHERE = { nowhere: true }; // no GitHub origin: after a merge that's nothing to upload, not a failure

// git with a fixed argv, no shell, no prompts, nothing from the server's own GIT_* environment.
export function gitEnv(env = process.env) {
  const out = {}; for (const [k, v] of Object.entries(env)) if (!/^GIT_/.test(k)) out[k] = v;
  return { ...out, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' };
}
const run = (dir, args, timeout) => new Promise((ok) => execFile('git', [...SAFE, '-C', dir, ...args],
  { encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 1 << 20, env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'] },
  (e, out, err) => ok({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(out || '').trim(), err: String(err || '').trim(), killed: !!e?.killed })));

// Main and master stay unpushed on a repo every live goal lists as gated (board.mjs: gated means a branch per task, merged by the user).
export function mainLocked(top, goals = {}, home = os.homedir()) {
  const key = repoKey(top, home), live = Object.entries(goals).filter(([t]) => t !== 'done').flatMap(([, l]) => (Array.isArray(l) ? l : []));
  const mine = live.filter((g) => (g.repos || []).flatMap((r) => String(r).split(/\s+/)).filter(Boolean).some((r) => repoKey(r, home) === key));
  return mine.length && mine.every((g) => g.merge !== 'open') ? `in gated goal ${mine[0].id}` : '';
}

// Resolves and checks everything; pushes; returns { ok, repo, branch, from, to, commits, result }. A refusal throws Refused.
export function createPush({ home = os.homedir(), data, log, gitHub = isGitHub, goals = () => ({}), localMs = 15e3, netMs = 120e3, waitMs = 180e3, now = () => new Date() } = {}) {
  const busy = new Set();
  const realHome = fs.realpathSync.native(home);
  const fencedRoots = [data].filter(Boolean).map((p) => { try { return fs.realpathSync.native(p); } catch { return p; } });

  async function resolveRepo(repo) {
    const r = String(repo ?? '').trim();
    if (!r) no('push <repo> [branch]: name a repo, e.g. Agents or ~/admin');
    if (/[\0\n\r]/.test(r) || r.length > 500) no('that repo name is not a path');
    const asked = path.resolve(realHome, r.replace(/^~(?=\/|$)/, realHome));
    let real; try { real = fs.realpathSync.native(asked); } catch { no(`${r} does not exist`); }
    // Symlink tricks: the path as asked must already be the real path (case aside: APFS ignores it).
    if (lower(real) !== lower(asked)) no(`${r} goes through a symlink (to ${real}): name the real folder`);
    if (!inside(real, realHome) || lower(real) === lower(realHome)) no(`${r} is not a folder inside the home folder`);
    for (const f of fencedRoots) if (inside(real, f)) no(`${r} is inside ${f}, which is off limits`);
    const why = pathReason(real, realHome, realHome) || secretReason(real, realHome, realHome);
    if (why) no(`${r}: ${why}`);
    if (!fs.statSync(real).isDirectory()) no(`${r} is not a folder`);
    const top = await run(real, ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--git-common-dir'], localMs);
    const [wt, tl, common] = top.out.split('\n');
    if (top.code || wt !== 'true' || !tl) no(`${r} is not a git work tree`);
    let realTop; try { realTop = fs.realpathSync.native(tl); } catch { no(`${r} is not a git work tree`); }
    if (lower(realTop) !== lower(real)) no(`${r} is inside the work tree ${realTop}: name its top folder`);
    let realCommon; try { realCommon = fs.realpathSync.native(path.resolve(real, common)); } catch { no(`${r}: its git folder can't be read`); }
    if (!inside(realCommon, realHome)) no(`${r}: its git folder ${realCommon} is outside the home folder`);
    for (const f of fencedRoots) if (inside(realCommon, f)) no(`${r}: its git folder is inside ${f}, which is off limits`);
    return real;
  }

  async function checkConfig(top) {
    const c = await run(top, ['config', '--list', '--show-scope', '--name-only', '-z'], localMs);
    if (c.code) no(`can't read the git config of ${top}`);
    // scope, key, scope, key, NUL-split: a newline in a remote's name can't start a fake line
    const f = c.out.split('\0'), bad = [];
    for (let i = 0; i + 1 < f.length; i += 2) if ((f[i] === 'local' || f[i] === 'worktree') && !configAllowed(f[i + 1])) bad[bad.length] = f[i + 1].replace(/[\0-\x1f]/g, ' ').slice(0, 120);
    if (bad.length) no(`${top} sets ${[...new Set(bad)].join(', ')} in its own git config, which could reroute the push or run a command: remove it first`);
  }

  async function originOf(top) {
    const urls = await run(top, ['remote', 'get-url', '--push', '--all', 'origin'], localMs);
    const fetchUrl = await run(top, ['remote', 'get-url', 'origin'], localMs);
    if (urls.code || fetchUrl.code) no(`${top} has no origin remote`, NOWHERE);
    const list = urls.out.split('\n').filter(Boolean);
    if (list.length !== 1) no(`origin in ${top} pushes to ${list.length} URLs: it must be exactly one GitHub repo`);
    for (const u of [list[0], fetchUrl.out]) {
      if (/^dokku@/i.test(u)) no(`origin in ${top} is a dokku remote (${u}): this pushes to GitHub only, never a deploy remote`, NOWHERE);
      if (!gitHub(u)) no(`origin in ${top} is ${u}, not a GitHub repo: this pushes to GitHub only`, NOWHERE);
    }
    if (list[0] !== fetchUrl.out) no(`origin in ${top} fetches from ${fetchUrl.out} but pushes to ${list[0]}: they must match`);
    return list[0];
  }

  async function branchOf(top, branch, merged) {
    const head = await run(top, ['symbolic-ref', '-q', '--short', 'HEAD'], localMs);
    if ((head.code || !head.out) && !merged) no(`${top} has a detached HEAD: check out a branch first`);
    const b = String(branch ?? '').trim() || head.out;
    if (/^\+|^refs\/|:|^--?/.test(b) || !BRANCH.test(b)) no(`${b} is not a branch name this pushes: one plain branch, no +, :, refs/ or flags`);
    const ok = await run(top, ['check-ref-format', `refs/heads/${b}`], localMs);
    if (ok.code) no(`${b} is not a valid branch name`);
    const sha = await run(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}^{commit}`], localMs);
    if (sha.code || !sha.out) no(`${top} has no branch ${b}`);
    return { branch: b, to: sha.out };
  }

  async function send({ repo, branch, by = 'unknown' }, merged = false) {
    const at = now().toISOString(), rec = { at, by: String(by).slice(0, 40), repo: String(repo ?? '').slice(0, 300), branch: String(branch ?? '').slice(0, 200), ...(merged && { merged: true }) };
    const write = (x) => { try { log?.({ ...rec, ...x }); } catch {} return { ...rec, ...x }; };
    let key = '';
    try {
      if (merged && !MAIN.test(branch || '')) no('only main or master uploads after a merge');
      const top = await resolveRepo(repo); rec.repo = top;
      for (const end = Date.now() + waitMs; merged && busy.has(lower(top)) && Date.now() < end;) await new Promise((r) => setTimeout(r, 100)); // another branch is going up: wait it out
      if (busy.has(lower(top))) no(`${top} is already pushing`);
      busy.add((key = lower(top)));
      await checkConfig(top);
      const origin = await originOf(top);
      const { branch: b, to } = await branchOf(top, branch, merged); rec.branch = b;
      if (!merged && MAIN.test(b)) { const why = mainLocked(top, goals(), realHome); if (why) no(`${b} is never pushed on ${path.basename(top)} (${why}): commit on a branch per task and push that`); }
      // What GitHub has now. A branch it lacks is new: nothing to fast-forward.
      const ls = await run(top, ['ls-remote', '--heads', '--', 'origin', `refs/heads/${b}`], netMs);
      if (ls.code) no(`can't reach origin for ${top}: ${ls.killed ? 'timed out' : ls.err.split('\n').pop() || `exit ${ls.code}`}`);
      const line = ls.out.split('\n').find((l) => l.endsWith(`\trefs/heads/${b}`)), from = line ? line.split('\t')[0] : '';
      if (from && !/^[0-9a-f]{40,64}$/.test(from)) no(`origin answered something that is not a commit for ${b}`);
      if (from === to) return write({ ok: true, from, to, commits: [], result: 'up to date' });
      if (from) {
        const have = await run(top, ['cat-file', '-e', `${from}^{commit}`], localMs);
        if (have.code) {
          const f = await run(top, ['fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--', 'origin', `+refs/heads/${b}:refs/remotes/origin/${b}`], netMs);
          if (f.code) no(`can't fetch ${b} from origin: ${f.killed ? 'timed out' : f.err.split('\n').pop() || `exit ${f.code}`}`);
        }
        const ff = await run(top, ['merge-base', '--is-ancestor', from, to], localMs);
        if (ff.code === 1) no(`${b} on GitHub has commits this checkout lacks: pull or rebase first (no force pushes)`);
        if (ff.code) no(`can't tell whether ${b} fast-forwards on GitHub`);
      }
      const list = await run(top, ['log', '--format=%h %s', '-n', '50', ...(from ? [`${from}..${to}`] : [to, '--not', '--remotes=origin']), '--'], localMs);
      const commits = list.code ? [] : list.out.split('\n').filter(Boolean);
      // One branch, its own name both sides, no force, tags, mirror, all or delete. git refuses a non-fast-forward on its own too.
      const p = await run(top, ['push', '--porcelain', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', '--', 'origin', `refs/heads/${b}:refs/heads/${b}`], netMs);
      const tail = (p.err || p.out).split('\n').filter((l) => !/^(To |Done$)/.test(l)).slice(-3).join(' ').replace(/:\/\/[^@/\s]*@/g, '://***@');
      if (p.code) return write({ ok: false, from, to, commits, result: p.killed ? 'push timed out' : `push failed: ${tail || `exit ${p.code}`}` });
      return write({ ok: true, from, to, commits, result: `pushed ${commits.length} commit${commits.length === 1 ? '' : 's'}${from ? '' : ' (new branch on GitHub)'}` });
    } catch (e) {
      if (e instanceof Refused) { write({ ok: false, refused: true, result: e.message }); throw e; }
      write({ ok: false, result: `error: ${e.message}` }); throw e;
    } finally { if (key) busy.delete(key); }
  }
  // Is everything on this branch on GitHub, as far as the checkout knows? A push from anywhere on this Mac moves origin/<b>.
  async function level(repo, b) { return !(await run(await resolveRepo(repo), ['merge-base', '--is-ancestor', `refs/heads/${b}`, `refs/remotes/origin/${b}`], localMs)).code; }
  return { push: (o) => send(o), pushMerged: (o) => send(o, true), level };
}
export { Refused };
// One JSON line per attempt (who, repo, branch, commits, result), in runs/pushes.jsonl.
export const jsonlLog = (file) => (x) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(x) + '\n'); };
