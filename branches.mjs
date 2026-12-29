// A host Mac's review branch reaches the hub. The host sends a git bundle of the branch's commits the hub lacks,
// over the room's tailnet link (no SSH, no remote, nothing pushed); the hub fetches it into the same repo path as a
// local branch, so the Merge tab diffs and merges it like any other. Fast-forward only: a hub branch is never overwritten.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { badBranch } from './board.mjs';
import { NO_BARE } from './gitsafe.mjs';

const run = (args, input) => new Promise((ok, no) => {
  const p = execFile('git', [...NO_BARE, ...args], { maxBuffer: 256 * 1024 * 1024, encoding: 'buffer' }, (e, out, err) => e ? no(Object.assign(e, { stderr: String(err || '') })) : ok(out));
  if (input !== undefined) p.stdin.end(input);
});
const text = async (args, input) => String(await run(args, input)).trim();
const SHA = /^[0-9a-f]{40}$/;
export const BUNDLE_MAX = 200 * 1024 * 1024, HAVE_MAX = 2000;
const fail = (error, code = 400) => ({ error, code });

// The host's side: a repo under its home and a branch name, never anything git could take as an option.
async function repoOf(home, repo) {
  const s = String(repo || '');
  if (!s || s.includes('\0')) return null;
  const abs = path.resolve(home, s.replace(/^~(?=$|\/)/, home));
  let real; try { real = fs.realpathSync(abs); } catch { return null; }
  const h = fs.realpathSync(home); if (real !== h && !real.startsWith(h + path.sep)) return null;
  try { return (await text(['-C', real, 'rev-parse', '--is-inside-work-tree'])) === 'true' ? real : null; } catch { return null; }
}
// -> { tip } when the hub has it already, { tip, bundle: Buffer }, or { error, code }.
export async function bundleOf(home, { repo, branch, have } = {}) {
  if (badBranch(branch)) return fail('bad branch');
  const dir = await repoOf(home, repo); if (!dir) return fail(`no repo ${repo} on this Mac`, 404);
  let tip; try { tip = await text(['-C', dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]); } catch { return fail(`no branch ${branch} in ${repo} on this Mac`, 404); }
  const asked = [...new Set((Array.isArray(have) ? have : []).filter((x) => SHA.test(x)))].slice(0, HAVE_MAX);
  if (asked.includes(tip)) return { tip };
  // Only commits this repo has can be prerequisites: the hub has them, so its fetch needs nothing more.
  const known = asked.length ? (await text(['-C', dir, 'cat-file', '--batch-check=%(objectname) %(objecttype)'], asked.join('\n') + '\n')).split('\n').filter((l) => l.endsWith(' commit')).map((l) => l.split(' ')[0]) : [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-')), f = path.join(tmp, 'b.bundle');
  try {
    await run(['-C', dir, 'bundle', 'create', f, '--stdin'], [`refs/heads/${branch}`, ...known.map((k) => `^${k}`)].join('\n') + '\n');
    if (fs.statSync(f).size > BUNDLE_MAX) return fail(`${branch} is too big to send (over ${BUNDLE_MAX >> 20} MB)`, 413);
    return { tip, bundle: fs.readFileSync(f) };
  } catch (e) { return fail(`git bundle: ${String(e.stderr || e.message).trim().split('\n').pop()}`, 500); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// The hub's side. ask({ repo, branch, have }) asks the host -> { status, tip?, bundle?, error? }.
// repos: where the branch may sit, as the board names them (~/x): the task's goal's repos, nothing else.
// mine(repo, branch): the hub's branch already came from this host. A host only ever creates a branch here or moves
// its own forward: never the default branch, another task's branch, or one the hub made. -> { repo, tip } | { error }
export async function pullBranch(repos, branch, ask, home = os.homedir(), mine = () => false) {
  if (badBranch(branch)) return { error: 'bad branch' };
  if (/^(main|master|HEAD)$/.test(branch)) return { error: `${branch} is the hub's own: review needs a task branch` };
  let last = '';
  for (const repo of repos) {
    const dir = await repoOf(home, repo); if (!dir) continue;
    const def = await text(['-C', dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).then((x) => x.replace(/^origin\//, ''), () => '');
    if (branch === def) return { error: `${branch} is ${repo}'s default branch on this hub: review needs a task branch` };
    const exists = await run(['-C', dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
    if (exists && !mine(repo, branch)) return { error: `${branch} in ${repo} on this hub didn't come from this Mac: rename the branch there` };
    const have = [...new Set((await text(['-C', dir, 'for-each-ref', '--format=%(objectname)', 'refs/heads', 'refs/remotes'])).split('\n').filter(Boolean))].slice(0, HAVE_MAX);
    const r = await ask({ repo, branch, have });
    if (r.status === 404) { last = r.error || last; continue; }
    if (r.error || !SHA.test(r.tip || '')) return { error: r.error || 'the host sent no branch' };
    const tmp = r.bundle ? fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-')) : '';
    try {
      const src = tmp ? path.join(tmp, 'b.bundle') : '.';
      if (r.bundle && r.bundle.length > BUNDLE_MAX) return { error: `the host sent over ${BUNDLE_MAX >> 20} MB` };
      if (tmp) { fs.writeFileSync(src, r.bundle); await run(['-C', dir, 'bundle', 'verify', src]); }
      // No + on the refspec: git refuses anything but a fast-forward, and a branch checked out here.
      await run(['-C', dir, '-c', 'transfer.fsckObjects=true', 'fetch', '--no-tags', '--no-write-fetch-head', src, `${tmp ? `refs/heads/${branch}` : r.tip}:refs/heads/${branch}`]);
      const now = await text(['-C', dir, 'rev-parse', `refs/heads/${branch}`]);
      if (now !== r.tip) return { error: `${branch} here is ${now.slice(0, 7)}, the host's is ${r.tip.slice(0, 7)}` };
      return { repo, tip: r.tip };
    } catch (e) {
      const why = String(e.stderr || e.message).trim().split('\n').filter(Boolean).pop() || 'fetch failed';
      return { error: /non-fast-forward|rejected/.test(why) ? `${branch} in ${repo} on this hub has commits the host's doesn't: rename the branch on the host` : `fetching ${branch} into ${repo}: ${why}` };
    } finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  return { error: last || `no repo on this hub holds ${branch}: ${repos.join(' ') || 'the goal has no repos'}` };
}
