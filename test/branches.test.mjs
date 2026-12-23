import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { bundleOf, pullBranch, BUNDLE_MAX } from '../branches.mjs';

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();
const commit = (dir, f, s) => { fs.writeFileSync(path.join(dir, f), s); git(dir, 'add', f); git(dir, 'commit', '-qm', s); return git(dir, 'rev-parse', 'HEAD'); };

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'branches-')), hub = path.join(root, 'hub'), host = path.join(root, 'host');
  fs.mkdirSync(path.join(hub, 'r'), { recursive: true }); fs.mkdirSync(host);
  git(path.join(hub, 'r'), 'init', '-q', '-b', 'main'); commit(path.join(hub, 'r'), 'a', 'one');
  execFileSync('git', ['clone', '-q', path.join(hub, 'r'), path.join(host, 'r')]);
  // A fetch starts a detached `git maintenance run --auto`; under load it is still writing in .git when the test's
  // rmSync runs, which fails with ENOTEMPTY. These are throwaway repos: no maintenance.
  for (const r of [path.join(hub, 'r'), path.join(host, 'r')]) git(r, 'config', 'maintenance.auto', 'false');
  const ask = (q) => bundleOf(host, q).then((x) => ({ status: x.code || 200, ...x }));
  return { root, hub, host, hr: path.join(hub, 'r'), cr: path.join(host, 'r'), ask };
}

test('a host branch reaches the hub as a local branch, fast-forward only', async () => {
  const t = setup();
  try {
    git(t.cr, 'checkout', '-qb', 't9-x'); const one = commit(t.cr, 'b', 'two');
    let asked; const spy = (q) => { asked = q; return t.ask(q); };
    assert.deepEqual(await pullBranch(['~/r'], 't9-x', spy, t.hub), { repo: '~/r', tip: one });
    assert.equal(git(t.hr, 'rev-parse', 'refs/heads/t9-x'), one);
    assert.ok(asked.have.includes(git(t.hr, 'rev-parse', 'main')), 'the hub says what it has, so the bundle carries only the new commit');
    assert.equal(git(t.hr, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', "the hub's checkout is untouched");

    const same = await bundleOf(t.host, { repo: '~/r', branch: 't9-x', have: [one] });
    assert.deepEqual(same, { tip: one }, 'nothing to send when the hub has the tip');
    const mine = () => true; // a branch already on the hub moves only when it came from this host
    assert.deepEqual(await pullBranch(['~/r'], 't9-x', t.ask, t.hub, mine), { repo: '~/r', tip: one });

    const two = commit(t.cr, 'c', 'three');
    assert.deepEqual(await pullBranch(['~/r'], 't9-x', t.ask, t.hub, mine), { repo: '~/r', tip: two }, 'more commits fast-forward');

    git(t.hr, 'checkout', '-q', 't9-x'); commit(t.hr, 'd', 'hub only'); git(t.hr, 'checkout', '-q', 'main');
    const ours = git(t.hr, 'rev-parse', 't9-x');
    commit(t.cr, 'e', 'four');
    const r = await pullBranch(['~/r'], 't9-x', t.ask, t.hub, mine);
    assert.match(r.error, /has commits the host's doesn't/);
    assert.equal(git(t.hr, 'rev-parse', 't9-x'), ours, "the hub's own commits stay");
  } finally { fs.rmSync(t.root, { recursive: true, force: true, maxRetries: 10 }); }
});

test('the host sends only a repo under its home and a real branch', async () => {
  const t = setup();
  try {
    assert.equal((await bundleOf(t.host, { repo: t.hr, branch: 'main' })).code, 404, 'a repo outside its home');
    assert.equal((await bundleOf(t.host, { repo: '~/../hub/r', branch: 'main' })).code, 404, 'no climbing out');
    assert.equal((await bundleOf(t.host, { repo: '~/r', branch: '--upload-pack=x' })).code, 400);
    assert.equal((await bundleOf(t.host, { repo: '~/r', branch: 'nope' })).code, 404);
    assert.equal((await bundleOf(t.host, { repo: '~/nope', branch: 'main' })).code, 404);
    assert.match((await pullBranch(['~/r', '~/other'], 'nope', t.ask, t.hub)).error, /no branch nope/);
  } finally { fs.rmSync(t.root, { recursive: true, force: true, maxRetries: 10 }); }
});

test("a host can't move the hub's main, a branch it didn't send, or a repo outside the goal", async () => {
  const t = setup();
  try {
    const main0 = git(t.hr, 'rev-parse', 'main');
    commit(t.cr, 'm', 'host main'); // the host's main is a fast-forward of the hub's
    assert.match((await pullBranch(['~/r'], 'main', t.ask, t.hub, () => true)).error, /hub's own/);
    git(t.cr, 'branch', '-q', 'trunk'); git(t.hr, 'remote', 'add', 'origin', t.cr); git(t.hr, 'fetch', '-q', 'origin');
    git(t.hr, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    assert.match((await pullBranch(['~/r'], 'trunk', t.ask, t.hub, () => true)).error, /default branch/);
    git(t.hr, 'remote', 'remove', 'origin');
    assert.equal(git(t.hr, 'rev-parse', 'main'), main0, "the hub's main stays put");

    git(t.hr, 'branch', '-q', 't8-other'); const other = git(t.hr, 'rev-parse', 't8-other');
    git(t.cr, 'checkout', '-qb', 't8-other'); commit(t.cr, 'o', 'on top');
    let asked = 0; const spy = (q) => { asked++; return t.ask(q); };
    const r = await pullBranch(['~/r'], 't8-other', spy, t.hub, (repo, b) => b !== 't8-other');
    assert.match(r.error, /didn't come from this Mac/);
    assert.equal(asked, 0, 'refused before asking the host');
    assert.equal(git(t.hr, 'rev-parse', 't8-other'), other, "another task's branch stays put");

    // Only the repos it's handed: the hub hands the goal's (server hostBranch); an empty list reaches nothing.
    assert.match((await pullBranch([], 't8-other', t.ask, t.hub)).error, /goal has no repos/);

    const huge = { status: 200, tip: 'a'.repeat(40), bundle: Buffer.alloc(1) };
    Object.defineProperty(huge.bundle, 'length', { value: BUNDLE_MAX + 1 });
    git(t.cr, 'checkout', '-qb', 't7-big');
    assert.match((await pullBranch(['~/r'], 't7-big', async () => huge, t.hub)).error, /over 200 MB/);
  } finally { fs.rmSync(t.root, { recursive: true, force: true, maxRetries: 10 }); }
});

test("the hub's fetch checks every object: a malformed commit doesn't land", async () => {
  const t = setup();
  try {
    const tree = git(t.cr, 'rev-parse', 'HEAD^{tree}'), parent = git(t.cr, 'rev-parse', 'HEAD');
    const bad = execFileSync('git', ['-C', t.cr, 'hash-object', '-t', 'commit', '--literally', '-w', '--stdin'], { input: `tree ${tree}\nparent ${parent}\nauthor t <t@t 1 +0000\ncommitter t <t@t> 1 +0000\n\nbad\n` }).toString().trim();
    git(t.cr, 'update-ref', 'refs/heads/t6-bad', bad);
    const r = await pullBranch(['~/r'], 't6-bad', t.ask, t.hub);
    assert.ok(r.error, 'refused');
    assert.throws(() => git(t.hr, 'rev-parse', '--verify', '--quiet', 'refs/heads/t6-bad'));
  } finally { fs.rmSync(t.root, { recursive: true, force: true, maxRetries: 10 }); }
});

test("re-pointing a hosted task at another hub branch drops its host, so that branch stays the hub's", async () => {
  const { createBoard } = await import('../board.mjs');
  const t = setup();
  try {
    git(t.cr, 'checkout', '-qb', 't5-x'); commit(t.cr, 'x', 'mine');
    git(t.hr, 'branch', '-q', 't4-other'); const other = git(t.hr, 'rev-parse', 't4-other');
    const dir = path.join(t.root, 'board'); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'G', repos: [t.hr] }] }));
    fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ id: 't5', title: 'x', goal: 'g', status: 'doing' }] }));
    const b = createBoard(dir, () => {});
    const mine = (repo, br) => b.hostedBy('laptop')(path.join(t.hub, repo.replace(/^~\//, '')), br);
    // A host review move, as the server does it: fetch, then record the Mac.
    assert.equal((await pullBranch(['~/r'], 't5-x', t.ask, t.hub, mine)).error, undefined);
    b.taskOp({ op: 'move', id: 't5', status: 'review', branch: `${t.hr}:t5-x`, host: 'laptop' });
    assert.equal(b.tasks()[0].host, 'laptop');

    b.taskOp({ op: 'edit', id: 't5', branch: `${t.hr}:t4-other` });
    assert.equal(b.tasks()[0].host, undefined, 'a branch the hub never fetched from that Mac');
    git(t.cr, 'checkout', '-qb', 't4-other'); commit(t.cr, 'y', 'on top');
    assert.match((await pullBranch(['~/r'], 't4-other', t.ask, t.hub, mine)).error, /didn't come from this Mac/);
    assert.equal(git(t.hr, 'rev-parse', 't4-other'), other, 'the hub branch stays put');

    b.taskOp({ op: 'move', id: 't5', status: 'review', branch: `${t.hr}:t5-x`, host: 'laptop' });
    b.taskOp({ op: 'move', id: 't5', status: 'doing', branch: `${t.hr}:t4-other` });
    assert.equal(b.tasks()[0].host, undefined, 'a move that names another branch drops it too');
    b.taskOp({ op: 'move', id: 't5', status: 'review', branch: `${t.hr}:t5-x`, host: 'laptop' });
    b.taskOp({ op: 'edit', id: 't5', title: 'renamed' });
    assert.equal(b.tasks()[0].host, 'laptop', 'an edit that keeps the branch keeps the host');
  } finally { fs.rmSync(t.root, { recursive: true, force: true, maxRetries: 10 }); }
});
