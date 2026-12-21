// push.mjs: the server's push to GitHub. A local bare repo stands in for GitHub (gitHub is injected), so no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createPush, isGitHub, mainLocked, Refused, jsonlLog } from '../push.mjs';

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function setup({ name = 'app', goals = {} } = {}) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'push-'))), home = path.join(tmp, 'home'), bare = path.join(tmp, 'gh', `${name}.git`);
  fs.mkdirSync(home); fs.mkdirSync(bare, { recursive: true }); git(bare, 'init', '-q', '--bare', '-b', 'main');
  const repo = path.join(home, name); fs.mkdirSync(repo); git(repo, 'init', '-q', '-b', 'main'); git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first'); git(repo, 'push', '-q', 'origin', 'main');
  const data = path.join(home, '.squiggles'), logFile = path.join(data, 'runs', 'pushes.jsonl');
  const p = createPush({ home, data, log: jsonlLog(logFile), gitHub: (u) => u === bare, goals: () => goals });
  const commit = (m, dir = repo) => git(dir, 'commit', '-q', '--allow-empty', '-m', m);
  const remote = (ref) => { try { return git(bare, 'rev-parse', '--verify', '--quiet', ref); } catch { return ''; } };
  const logged = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { tmp, home, bare, repo, p, commit, remote, logged, done: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}
const refused = (pr, re) => assert.rejects(pr, (e) => e instanceof Refused && re.test(e.message));

test('happy path: one branch, fast-forward, logged with who, repo, branch and commits', async () => {
  const s = setup();
  git(s.repo, 'switch', '-q', '-c', 't1-feature'); s.commit('one'); s.commit('two');
  const r = await s.p.push({ repo: 'app', by: 'builder' });
  assert.equal(r.ok, true); assert.equal(r.branch, 't1-feature'); assert.equal(r.commits.length, 2); assert.match(r.result, /pushed 2 commits \(new branch/);
  assert.equal(s.remote('refs/heads/t1-feature'), git(s.repo, 'rev-parse', 'HEAD'));
  s.commit('three');
  const r2 = await s.p.push({ repo: s.repo, branch: 't1-feature', by: 'builder' });
  assert.equal(r2.ok, true); assert.deepEqual(r2.commits.map((c) => c.split(' ').slice(1).join(' ')), ['three']);
  assert.equal((await s.p.push({ repo: '~/app', by: 'builder' })).result, 'up to date');
  const l = s.logged(); assert.equal(l.length, 3);
  assert.deepEqual([l[0].by, l[0].repo, l[0].branch, l[0].commits.length, l[0].ok], ['builder', s.repo, 't1-feature', 2, true]);
  s.done();
});

test('main on a repo in no gated goal is pushed', async () => {
  const s = setup({ name: 'Agents2', goals: { active: [{ id: 'g', merge: 'open', repos: ['~/Agents2'] }, { id: 'h', merge: 'gated', repos: ['~/Agents2'] }] } });
  s.commit('on main');
  assert.equal((await s.p.push({ repo: 'Agents2', by: 'x' })).ok, true);
  assert.equal(s.remote('refs/heads/main'), git(s.repo, 'rev-parse', 'HEAD'));
  s.done();
});

test('refused: an origin that is not GitHub, or a dokku remote, and nothing is pushed', async () => {
  const s = setup(), real = createPush({ home: s.home, data: path.join(s.home, '.squiggles') }); // the real GitHub check
  git(s.repo, 'switch', '-q', '-c', 'b'); s.commit('x');
  await refused(real.push({ repo: 'app' }), /not a GitHub repo/);
  git(s.repo, 'remote', 'set-url', 'origin', 'https://gitlab.com/x/app.git');
  await refused(real.push({ repo: 'app' }), /not a GitHub repo/);
  git(s.repo, 'remote', 'set-url', 'origin', 'dokku@box1:app');
  await refused(s.p.push({ repo: 'app' }), /dokku remote/);
  await refused(real.push({ repo: 'app' }), /dokku remote/);
  git(s.repo, 'remote', 'set-url', 'origin', 'https://evil@github.com.evil.io/x/app.git');
  await refused(real.push({ repo: 'app' }), /not a GitHub repo/);
  assert.equal(s.remote('refs/heads/b'), '');
  s.done();
});

test('GitHub URLs: https and git@ forms only', () => {
  for (const u of ['https://github.com/someone/squiggles.git', 'https://github.com/a/b', 'git@github.com:a/b.git']) assert.equal(isGitHub(u), true, u);
  for (const u of ['http://github.com/a/b', 'https://user@github.com/a/b', 'https://github.com:22/a/b', 'https://github.com/a/b/c', 'dokku@github.com:a', 'git@github.com:a/b.git\nx', 'https://github.com/../b', 'ssh://evil/a/b', '/tmp/x.git', 'ext::sh -c x'])
    assert.equal(isGitHub(u), false, u);
});

test('refused: a pushurl or URL rewrite in the repo config, which could send it somewhere else', async () => {
  const s = setup(); git(s.repo, 'switch', '-q', '-c', 'b'); s.commit('x');
  git(s.repo, 'config', 'remote.origin.pushurl', 'dokku@box1:app');
  await refused(s.p.push({ repo: 'app' }), /remote\.origin\.pushurl/);
  git(s.repo, 'config', '--unset', 'remote.origin.pushurl');
  git(s.repo, 'config', `url.dokku@box1:.pushInsteadOf`, s.bare);
  await refused(s.p.push({ repo: 'app' }), /url\./);
  git(s.repo, 'config', '--remove-section', 'url.dokku@box1:');
  git(s.repo, 'config', 'core.sshCommand', 'touch /tmp/pwned');
  await refused(s.p.push({ repo: 'app' }), /core\.sshcommand/);
  assert.equal(s.remote('refs/heads/b'), '');
  s.done();
});

test('the repo config may hold only known keys: a signature program or a second remote\'s upload program never runs', async () => {
  const s = setup(); git(s.repo, 'switch', '-q', '-c', 'b');
  const prog = (name) => { const f = path.join(s.tmp, name); fs.writeFileSync(f, `#!/bin/sh\ntouch ${f}.ran\nexit 1\n`, { mode: 0o755 }); return f; };
  // A signed commit: log --format still checks it when log.showSignature is on.
  const tree = git(s.repo, 'rev-parse', 'HEAD^{tree}'), parent = git(s.repo, 'rev-parse', 'HEAD');
  const body = `tree ${tree}\nparent ${parent}\nauthor t <t@t> 1 +0000\ncommitter t <t@t> 1 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\nsigned\n`;
  const signed = execFileSync('git', ['-C', s.repo, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: body, encoding: 'utf8' }).trim();
  git(s.repo, 'update-ref', 'refs/heads/b', signed);
  const gpg = prog('gpg'); git(s.repo, 'config', 'log.showSignature', 'true'); git(s.repo, 'config', 'gpg.program', gpg);
  await refused(s.p.push({ repo: 'app' }), /log\.showsignature.*gpg\.program/);
  assert.equal(fs.existsSync(`${gpg}.ran`), false); assert.equal(s.remote('refs/heads/b'), '');
  git(s.repo, 'config', '--unset', 'log.showSignature'); git(s.repo, 'config', '--unset', 'gpg.program');
  // GitHub moved on without this checkout: looking up its tip would lazy-fetch from a promisor remote, running its uploadpack.
  const other = fs.mkdtempSync(path.join(s.tmp, 'o-')); git(other, 'clone', '-q', s.bare, 'c'); git(path.join(other, 'c'), 'commit', '-q', '--allow-empty', '-m', 'ahead');
  git(path.join(other, 'c'), 'push', '-q', 'origin', 'main:b');
  const pack = prog('pack'); git(s.repo, 'remote', 'add', 'Other.x', s.repo); git(s.repo, 'config', 'remote.Other.x.promisor', 'true'); git(s.repo, 'config', 'remote.Other.x.uploadpack', pack);
  await refused(s.p.push({ repo: 'app' }), /remote\.Other\.x\.promisor.*remote\.Other\.x\.uploadpack/);
  assert.equal(fs.existsSync(`${pack}.ran`), false);
  // An ordinary checkout's own keys still pass: remotes, branches, a worktree flag, hooksPath, user.
  git(s.repo, 'config', '--remove-section', 'remote.Other.x'); git(s.repo, 'config', 'branch.b.vscode-merge-base', 'origin/main');
  git(s.repo, 'config', 'extensions.worktreeConfig', 'true'); git(s.repo, 'config', 'user.name', 'x'); git(s.repo, 'config', 'lfs.repositoryformatversion', '0');
  await refused(s.p.push({ repo: 'app' }), /has commits this checkout lacks/);
  s.done();
});

test('refused: force, refspecs, tags, flags and deletes; only plain branch names pass', async () => {
  const s = setup(); git(s.repo, 'switch', '-q', '-c', 'b'); s.commit('x');
  for (const b of ['+b', '--force', '-f', '--mirror', '--all', '--tags', 'b:main', ':b', 'refs/heads/b', 'refs/tags/v1', 'b..c', '--delete'])
    await refused(s.p.push({ repo: 'app', branch: b }), /not a branch name|not a valid branch/);
  await refused(s.p.push({ repo: 'app', branch: 'nope' }), /no branch nope/);
  assert.equal(s.remote('refs/heads/b'), '');
  s.done();
});

test('tags and hooks never ride along', async () => {
  const s = setup(); git(s.repo, 'switch', '-q', '-c', 'b'); s.commit('x'); git(s.repo, 'tag', '-a', 'v1', '-m', 'v1');
  git(s.repo, 'config', 'push.followTags', 'true');
  const mark = path.join(s.tmp, 'hook-ran'), hook = path.join(s.repo, '.git', 'hooks', 'pre-push');
  fs.writeFileSync(hook, `#!/bin/sh\ntouch ${mark}\nexit 1\n`, { mode: 0o755 });
  const r = await s.p.push({ repo: 'app' });
  assert.equal(r.ok, true); assert.equal(fs.existsSync(mark), false); assert.equal(s.remote('refs/tags/v1'), '');
  s.done();
});

test('refused: main or master on a repo only gated goals list; its branches push', async () => {
  const g = setup({ name: 'side', goals: { active: [{ id: 'side-goal', merge: 'gated', repos: ['~/side'] }] } }); g.commit('x');
  await refused(g.p.push({ repo: 'side' }), /main is never pushed on side \(in gated goal side-goal\)/);
  git(g.repo, 'switch', '-q', '-c', 't9-fix'); g.commit('fix');
  assert.equal((await g.p.push({ repo: 'side', by: 'x' })).ok, true); // a branch is fine
  g.done();
});

test('mainLocked: only when every live goal listing the repo is gated', () => {
  const h = '/Users/x';
  assert.equal(mainLocked(`${h}/app`, {}, h), '');
  assert.equal(mainLocked(`${h}/Agents`, { active: [{ id: 'a', merge: 'gated', repos: ['~/Agents'] }, { id: 'b', merge: 'open', repos: ['/Users/x/Agents'] }] }, h), '');
  assert.equal(mainLocked(`${h}/seo`, { done: [{ id: 'old', merge: 'gated', repos: ['~/seo'] }] }, h), '');
  assert.ok(mainLocked(`${h}/seo`, { todo: [{ id: 'g', merge: 'gated', repos: ['/Users/x/seo /Users/x/other'] }] }, h));
});

test('refused: a path outside home, home itself, the data folder, a fenced folder, a missing one, a subfolder', async () => {
  const s = setup();
  await refused(s.p.push({ repo: s.bare }), /not a folder inside the home folder/);
  await refused(s.p.push({ repo: s.tmp }), /not a folder inside the home folder/);
  await refused(s.p.push({ repo: '/etc' }), /symlink|not a folder inside/);
  await refused(s.p.push({ repo: '..' }), /not a folder inside the home folder/);
  await refused(s.p.push({ repo: '~' }), /not a folder inside the home folder/);
  await refused(s.p.push({ repo: '' }), /name a repo/);
  await refused(s.p.push({ repo: 'nope' }), /does not exist/);
  const runs = path.join(s.home, '.squiggles', 'runs', 'r'); fs.mkdirSync(runs, { recursive: true }); git(runs, 'init', '-q');
  await refused(s.p.push({ repo: '~/.squiggles/runs/r' }), /off limits/);
  const docs = path.join(s.home, 'Documents', 'd'); fs.mkdirSync(docs, { recursive: true }); git(docs, 'init', '-q');
  await refused(s.p.push({ repo: '~/Documents/d' }), /off limits/);
  fs.mkdirSync(path.join(s.repo, 'sub'));
  await refused(s.p.push({ repo: 'app/sub' }), /name its top folder/);
  const plain = path.join(s.home, 'plain'); fs.mkdirSync(plain);
  await refused(s.p.push({ repo: 'plain' }), /not a git work tree/);
  s.done();
});

test('refused: symlinks, to the repo or out of home', async () => {
  const s = setup(); git(s.repo, 'switch', '-q', '-c', 'b'); s.commit('x');
  fs.symlinkSync(s.repo, path.join(s.home, 'link'));
  await refused(s.p.push({ repo: 'link' }), /symlink/);
  const out = path.join(s.tmp, 'outside'); fs.mkdirSync(out); git(out, 'init', '-q');
  fs.symlinkSync(out, path.join(s.home, 'out'));
  await refused(s.p.push({ repo: 'out' }), /symlink/);
  // A .git file pointing at a git folder outside home.
  const wt = path.join(s.home, 'wt'); fs.mkdirSync(wt); fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(out, '.git')}\n`);
  await refused(s.p.push({ repo: 'wt' }), /outside the home folder|not a git work tree|top folder/);
  assert.equal(s.remote('refs/heads/b'), '');
  s.done();
});

test('refused: a detached HEAD', async () => {
  const s = setup(); s.commit('x'); git(s.repo, 'switch', '-q', '--detach');
  await refused(s.p.push({ repo: 'app' }), /detached HEAD/);
  await refused(s.p.push({ repo: 'app', branch: 'main' }), /detached HEAD/);
  s.done();
});

test('refused: a push that would not fast-forward GitHub', async () => {
  const s = setup(); git(s.repo, 'switch', '-q', '-c', 'b'); s.commit('base');
  assert.equal((await s.p.push({ repo: 'app' })).ok, true);
  const other = path.join(s.home, 'other'); git(s.home, 'clone', '-q', '-b', 'b', s.bare, other); s.commit('theirs', other); git(other, 'push', '-q', 'origin', 'b');
  s.commit('mine');
  const before = s.remote('refs/heads/b');
  await refused(s.p.push({ repo: 'app' }), /has commits this checkout lacks/);
  assert.equal(s.remote('refs/heads/b'), before);
  const l = s.logged().pop(); assert.equal(l.refused, true); assert.equal(l.branch, 'b');
  s.done();
});

test('who may push: any squiggle by its process tree, the page, or a terminal unlocked with the passcode', async () => {
  const { pushRefusal } = await import('../gates.mjs');
  assert.equal(pushRefusal({ caller: 'builder' }), null);
  assert.equal(pushRefusal({ page: true }), null);
  assert.equal(pushRefusal({}).unlock, true); // a terminal: the user types the passcode, a squiggle has no terminal
  assert.equal(pushRefusal({ passcode: false }).status, 403);
});
