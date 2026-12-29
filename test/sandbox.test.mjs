// Codex squiggles run under a permission profile that denies the room's key files and the home's secrets at OS level.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexProfile, codexSandboxArgs, denied, hasProfiles, lockedPaths, secretPaths, squiggleLocks } from '../sandbox.mjs';
import { KEY_FILES } from '../fence.mjs';

const table = (args) => {
  const i = args.findIndex((a) => a.startsWith('permissions.squiggle.filesystem='));
  const raw = args[i].slice('permissions.squiggle.filesystem='.length);
  return Object.fromEntries([...raw.slice(1, -1).matchAll(/("(?:[^"\\]|\\.)*")="(\w+)"/g)].map((m) => [JSON.parse(m[1]), m[2]]));
};

test('codexProfile denies every key file, writes cwd and roots', () => {
  const args = codexProfile('/w/repo', ['/w/sq', '/w/repo/.git'], '/w/data');
  const t = table(args);
  for (const f of KEY_FILES) assert.equal(t[path.join('/w/data', f)], 'deny', f);
  for (const w of ['/w/repo', '/w/sq', '/w/repo/.git', ':tmpdir']) assert.equal(t[w], 'write', w);
  assert.equal(t[':root'], 'read');
  assert.ok(args.includes('default_permissions="squiggle"'));
  assert.ok(args.includes('permissions.squiggle.network.enabled=true'));
  assert.equal(denied('/w/data').length, Object.values(t).filter((v) => v === 'deny').length);
});

test('a key file named as a root stays denied', () => {
  const key = path.join('/w/data', KEY_FILES[0]);
  assert.equal(table(codexProfile('/w/repo', [key], '/w/data'))[key], 'deny');
});

test('secretPaths maps Claude Read denies to home paths, keeps tool logins readable', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-'));
  for (const d of ['.aws', 'srv/backups', 'Lib/App/Chrome', 'Lib/App/Chrome Beta', 'Lib/App/Other', '.config/gh', 'Library/Keychains']) fs.mkdirSync(path.join(home, d), { recursive: true });
  for (const f of ['srv/config.json', 'srv/config.json.bak-1', 'a.pem', '.npmrc', '.config/gh/hosts.yml']) fs.writeFileSync(path.join(home, f), 'x');
  const settings = path.join(home, 's.json');
  fs.writeFileSync(settings, JSON.stringify({ permissions: { deny: [
    'Read(//**/.aws/**)', 'Read(~/srv/backups/**)', 'Read(~/srv/config.json*)', 'Read(~/Lib/App/Chrome*/**)', 'Read(//**/*.pem)',
    'Read(//**/.env)', 'Read(~/Downloads/**/*.md)', 'Read(~/.gone)', 'Edit(~/.aws/x)', 'Bash(cat *)',
    'Read(//**/.npmrc)', 'Read(~/.config/gh/hosts.yml)', 'Read(~/Library/Keychains/**)', 'Read(//etc/x)',
  ] } }));
  const rel = (ps) => ps.map((p) => path.relative(home, p)).sort();
  // Literal paths stay in when node can't see them (macOS hides some folders from node): .env and .gone don't exist here.
  assert.deepEqual(rel(secretPaths(home, settings, undefined, [])), ['.aws', '.env', '.gone', 'Lib/App/Chrome', 'Lib/App/Chrome Beta', 'a.pem', 'srv/backups', 'srv/config.json', 'srv/config.json.bak-1']);
  // The room fence's folders come by default, even with no settings file.
  const bare = rel(secretPaths(home, path.join(home, 'missing.json')));
  for (const d of ['Downloads', 'Desktop', 'Documents', '.ssh']) assert.ok(bare.includes(d), d);
  assert.ok(!bare.includes('.aws'));
  assert.equal(table(codexProfile('/w/repo', [], '/w/data', [path.join(home, '.aws')]))[path.join(home, '.aws')], 'deny');
});

test('Codex before 0.180 keeps workspace-write; 0.180+ gets the profile', () => {
  assert.equal(hasProfiles('codex-cli 0.171.0'), false);
  assert.equal(hasProfiles(''), false);
  assert.equal(hasProfiles('codex-cli 0.180.0-alpha.5.1'), true);
  assert.equal(hasProfiles('codex-cli 1.2.0'), true);
  const old = codexSandboxArgs('codex-cli 0.171.0', '/w/repo', ['/w/sq'], '/w/data');
  assert.ok(old.includes('sandbox_mode="workspace-write"'));
  assert.ok(old.includes('sandbox_workspace_write.writable_roots=["/w/sq"]'));
  const now = codexSandboxArgs('codex-cli 0.180.0', '/w/repo', ['/w/sq'], '/w/data', ['/h/.aws']);
  assert.ok(!now.some((a) => a.includes('sandbox_mode')));
  assert.equal(table(now)['/h/.aws'], 'deny');
});

test('Edit and Write denies, and the fence settings, are read-only paths', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'locked-'));
  const file = path.join(home, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ permissions: { deny: ['Edit(~/.gitconfig)', 'Write(~/bin/**)', 'Read(~/.aws/**)', 'Bash(rm *)'] } }));
  const got = lockedPaths(home, file, () => [], []);
  for (const p of ['.gitconfig', 'bin', '.claude/settings.json', '.claude/settings.local.json', '.claude/hooks', '.codex']) assert.ok(got.includes(path.join(home, p)), p);
  assert.ok(!got.includes(path.join(home, '.aws')), 'Read denies stay in secretPaths');
  fs.rmSync(home, { recursive: true });
});

test('the profile keeps room code and data read-only, own folder and drop folders writable', () => {
  const t = table(codexProfile('/h', ['/d/squiggles/me'], '/d', ['/h/.aws'], ['/h/.codex'], '/h/room'));
  for (const p of ['/h/.codex', '/d', '/h/room']) assert.equal(t[p], 'read', p);
  for (const p of ['/h', '/d/squiggles/me', '/d/files', '/d/research']) assert.equal(t[p], 'write', p);
  assert.equal(t['/h/.aws'], 'deny');
  assert.equal(table(codexProfile('/h/room/sub', [], '/d', [], [], '/h/room'))['/h/room'], undefined, 'a squiggle working in the room code can edit it');
});

test('a squiggle cannot rewrite its own squiggle.json or settings.json', () => {
  for (const [cwd, roots] of [['/h', ['/d/squiggles/me']], ['/d/squiggles/me', []]]) {
    const t = table(codexProfile(cwd, roots, '/d'));
    for (const f of ['squiggle.json', 'settings.json']) assert.equal(t[`/d/squiggles/me/${f}`], 'read', `${cwd}: ${f}`);
    assert.equal(t['/d/squiggles/me'] ?? t[cwd], 'write');
  }
  assert.equal(table(codexProfile('/w/repo', ['/w/repo/.git'], '/d'))['/w/repo/.git/settings.json'], undefined, 'only folders in the room data');
});

test("a squiggle working above the squiggles folder cannot rewrite another squiggle's squiggle.json or settings.json", () => {
  const list = (d) => { assert.equal(d, '/d/squiggles'); return ['me', 'other']; };
  for (const cwd of ['/d/squiggles', '/d', '/h']) {
    const t = table(codexProfile(cwd, ['/d/squiggles/me'], '/d', [], [], '', squiggleLocks('/d', list)));
    for (const id of ['me', 'other']) for (const f of ['squiggle.json', 'settings.json']) assert.equal(t[`/d/squiggles/${id}/${f}`], 'read', `${cwd}: ${id}/${f}`);
  }
  const now = codexSandboxArgs('codex-cli 0.180.0', '/d', [], '/d', [], [], '', squiggleLocks('/d', list));
  assert.equal(table(now)['/d/squiggles/other/settings.json'], 'read', 'the server passes them through');
});

test('only a missing squiggles folder means no locks; a squiggle added later changes them', () => {
  const err = (code) => () => { throw Object.assign(new Error(code), { code }); };
  assert.deepEqual(squiggleLocks('/d', err('ENOENT')), []);
  assert.throws(() => squiggleLocks('/d', err('EACCES')), /Can't list \/d\/squiggles/);
  // The server's signature holds this list, so a new squiggle restarts Codex with its files locked.
  assert.notDeepEqual(squiggleLocks('/d', () => ['me']), squiggleLocks('/d', () => ['me', 'new']));
});

test('a deny list that is not a list of rules refuses the turn', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deny-'));
  const file = path.join(home, 's.json');
  for (const deny of ['Read(~/secret/**)', { a: 'Read(~/secret/**)' }, ['Read(~/secret/**)', 1]]) {
    fs.writeFileSync(file, JSON.stringify({ permissions: { deny } }));
    assert.throws(() => secretPaths(home, file, undefined, []), /isn't a list of rules/, JSON.stringify(deny));
    assert.throws(() => lockedPaths(home, file, undefined, []), /isn't a list of rules/, JSON.stringify(deny));
  }
  for (const s of [{}, { permissions: {} }, { permissions: { deny: null } }]) {
    fs.writeFileSync(file, JSON.stringify(s));
    assert.deepEqual(secretPaths(home, file, undefined, []), [], JSON.stringify(s));
  }
  fs.rmSync(home, { recursive: true });
});

// Pi and Cursor run whole under sandbox-exec with the same paths.
test('a sandboxed CLI is refused the key files and extra paths, keeps its own login and normal writes', async () => {
  const { sandboxed } = await import('../sandbox.mjs');
  const { execFileSync } = await import('node:child_process');
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'sbcli-')), data = path.join(t, 'data'), sec = path.join(t, 'sec'), own = path.join(sec, 'auth.json');
  fs.mkdirSync(data); fs.mkdirSync(sec);
  fs.writeFileSync(path.join(data, KEY_FILES[0]), 'K'); fs.writeFileSync(path.join(sec, 'x'), 'S'); fs.writeFileSync(own, 'A');
  const run = (cmd, opt) => { const [b, a] = sandboxed('/bin/sh', ['-c', cmd], data, { home: t, ...opt }); try { return execFileSync(b, a, { cwd: t, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `refused ${e.stderr}`; } };
  try {
    assert.equal(run('echo hi > w && cat w'), 'hi');
    assert.match(run(`cat data/${KEY_FILES[0]}`), /Operation not permitted/);
    assert.match(run('cat sec/x', { extra: [sec] }), /Operation not permitted/);
    assert.match(run('ln -s sec/x l && cat l', { extra: [sec] }), /Operation not permitted/);
    assert.match(run('ln sec/x h && cat h', { extra: [sec] }), /not permitted/);
    assert.match(run('mv sec/x m', { extra: [sec] }), /not permitted/);
    assert.match(run('cp -R sec c2 && cat c2/x', { extra: [sec] }), /not permitted/);
    assert.match(run('mkdir gone && echo z > gone/y', { extra: [path.join(t, 'gone')] }), /not permitted/);
    assert.ok(run('cat sec/auth.json', { extra: [sec] }).startsWith('refused'));
    assert.equal(run(`cat ${own}`, { extra: [own], own: [own] }), 'A');
    // Renaming a parent of a denied path doesn't move it out from under its rule; the data folder too. Files
    // inside those parents still write, rename and delete.
    fs.mkdirSync(path.join(t, 'conf', 'secret'), { recursive: true }); fs.writeFileSync(path.join(t, 'conf', 'secret', 'x'), 'S');
    const deep = { extra: [path.join(t, 'conf', 'secret')] };
    assert.match(run('mv conf conf2 && cat conf2/secret/x', deep), /not permitted/);
    assert.match(run('mv data data2 && cat data2/*', deep), /not permitted/);
    assert.match(run(`mv ${t} ${t}-2 && cat ${t}-2/conf/secret/x`, deep), /not permitted/);
    fs.mkdirSync(path.join(data, 'files'));
    assert.equal(run('echo a > conf/f && mv conf/f conf/g && rm conf/g && echo a > data/files/n && rm data/files/n && echo ok', deep), 'ok');
    // `own` is compared resolved, and never lifts a room key file.
    assert.equal(run(`cat ${own}`, { extra: [own], own: [own.replace(fs.realpathSync(t), t.replace(/^\/private/, ''))] }), 'A');
    // A login swapped for a link to another denied file stays denied, and so does the file.
    const login = path.join(t, 'login.json'); fs.symlinkSync(path.join(sec, 'x'), login);
    assert.match(run(`cat ${login}`, { extra: [login, path.join(sec, 'x')], own: [login] }), /Operation not permitted/);
    assert.match(run(`cat ${sec}/x`, { extra: [login, path.join(sec, 'x')], own: [login] }), /Operation not permitted/);
    fs.rmSync(login); fs.mkdirSync(path.join(t, 'ldir')); fs.symlinkSync(sec, path.join(t, 'ldir', 'in'));
    assert.match(run(`cat ${t}/ldir/in/x`, { extra: [sec], own: [path.join(t, 'ldir', 'in', 'x')] }), /Operation not permitted/);
    assert.match(run(`cat data/${KEY_FILES[0]}`, { own: [path.join(data, KEY_FILES[0])] }), /Operation not permitted/);
    // The folder holding the login can't be moved aside, and one already swapped for a link to another CLI's
    // folder lifts nothing; neither does a login outside the home folder or one with a second hard link.
    const pi = path.join(t, 'pi', 'agent'), cx = path.join(t, 'cx'), mine = path.join(pi, 'auth.json');
    fs.mkdirSync(pi, { recursive: true }); fs.mkdirSync(cx); fs.writeFileSync(mine, 'P'); fs.writeFileSync(path.join(cx, 'auth.json'), 'C');
    const lo = { extra: [mine, path.join(cx, 'auth.json')], own: [mine] };
    assert.equal(run(`cat ${mine}`, lo), 'P');
    assert.match(run(`mv ${pi} ${t}/pi/old`, lo), /not permitted/);
    assert.match(run(`mv ${t}/pi ${t}/pi2`, lo), /not permitted/);
    fs.renameSync(pi, path.join(t, 'pi', 'old')); fs.symlinkSync(cx, pi);
    assert.match(run(`cat ${mine}`, lo), /Operation not permitted/);
    assert.match(run(`cat ${cx}/auth.json`, lo), /Operation not permitted/);
    fs.rmSync(pi); fs.renameSync(path.join(t, 'pi', 'old'), pi);
    assert.match(run(`cat ${mine}`, { ...lo, home: cx }), /Operation not permitted/);
    fs.linkSync(mine, path.join(t, 'pi', 'h'));
    assert.match(run(`cat ${mine}`, lo), /Operation not permitted/);
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
});

// The same read-only paths as a Codex squiggle: a jailed CLI can't loosen its own jail or plant code that runs
// unjailed.
test("a sandboxed CLI can't write the locked paths, the room's code and data, or any squiggle's config", async () => {
  const { sandboxed, squiggleLocks } = await import('../sandbox.mjs');
  const { execFileSync } = await import('node:child_process');
  const t = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sblock-')));
  const conf = path.join(t, 'conf'), hooks = path.join(conf, 'hooks'), code = path.join(t, 'code'), data = path.join(t, 'data'), work = path.join(t, 'work');
  const sq = path.join(data, 'squiggles'), me = path.join(sq, 'me'), other = path.join(sq, 'other'), cfg = 'squiggle' + '.json';
  for (const d of [hooks, code, me, other, path.join(data, 'files'), work]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(conf, 'settings.json'), '{}'); fs.writeFileSync(path.join(code, 'server.mjs'), 'S');
  for (const d of [me, other]) { fs.writeFileSync(path.join(d, cfg), '{}'); fs.writeFileSync(path.join(d, 'settings.json'), '{}'); }
  fs.writeFileSync(path.join(me, 'journal.md'), '');
  const opt = (cwd) => ({ locked: [path.join(conf, 'settings.json'), hooks], code, others: squiggleLocks(data), roots: [me], cwd });
  const run = (cmd, cwd = work) => { const [b, a] = sandboxed('/bin/sh', ['-c', cmd], data, opt(cwd)); try { return execFileSync(b, a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `refused ${e.stderr}`; } };
  try {
    for (const f of [path.join(conf, 'settings.json'), path.join(hooks, 'x'), path.join(code, 'server.mjs'), path.join(other, cfg), path.join(me, cfg), path.join(me, 'settings.json'), path.join(data, 'x')]) {
      assert.match(run(`echo x > ${f}`), /not permitted/, f);
      assert.match(run(`rm -f ${f} && echo x > ${f}`), /not permitted/, f);
    }
    // Moving a locked path, or a parent of one, out of the way is refused; so is a hard link to write through.
    assert.match(run(`mv ${conf} ${t}/c2`), /not permitted/);
    assert.match(run(`mv ${me} ${t}/m2`), /not permitted/);
    assert.match(run(`mv ${hooks} ${t}/h2`), /not permitted/);
    assert.match(run(`ln ${path.join(other, cfg)} ${work}/h`), /not permitted/);
    // A writable folder (files, its own folder) can't be removed or swapped; one already swapped for a link to a
    // locked file or into a locked folder doesn't unlock it.
    assert.match(run(`rm -rf ${data}/files`), /not permitted/);
    assert.match(run(`mv ${data}/files ${data}/files2`), /not permitted/);
    assert.match(run(`mv ${me} ${sq}/me2`), /not permitted/);
    fs.rmSync(path.join(data, 'files'), { recursive: true }); fs.symlinkSync(path.join(conf, 'settings.json'), path.join(data, 'files'));
    assert.match(run(`echo x > ${conf}/settings.json`), /not permitted/);
    fs.rmSync(path.join(data, 'files')); fs.symlinkSync(hooks, path.join(data, 'files'));
    assert.match(run(`echo x > ${hooks}/x`), /not permitted/);
    assert.match(run(`echo x > ${data}/files/x`), /not permitted/);
    fs.rmSync(path.join(data, 'files')); fs.mkdirSync(path.join(data, 'files'));
    assert.equal(fs.readFileSync(path.join(other, cfg), 'utf8'), '{}');
    assert.equal(fs.readFileSync(path.join(conf, 'settings.json'), 'utf8'), '{}');
    // Still writable: its own folder, the drop folders, its cwd, and the room's code when it works there.
    assert.equal(run(`echo j >> ${me}/journal.md && echo f > ${data}/files/f && echo w > w && echo ok`), 'ok');
    assert.equal(run('echo y > server.mjs && echo ok', code), 'ok');
    // A cwd above the config files leaves them locked.
    assert.match(run(`echo x > squiggles/other/${cfg}`, data), /not permitted/);
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
});

// Anything else a jailed CLI wrote (a login item, a shell startup file, git config, another repo's hooks) would later
// run unjailed, so writes are an allowlist.
test("a jailed CLI writes only its cwd, git dir, temp, the squiggle's folders and its own state", async () => {
  const { sandboxed } = await import('../sandbox.mjs');
  const { execFileSync } = await import('node:child_process');
  const t = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sbonly-')));
  const home = path.join(t, 'home'), data = path.join(home, 'data'), me = path.join(data, 'squiggles', 'me'), cwd = path.join(home, 'work');
  const tmp = path.join(t, 'tmp'), state = path.join(home, '.pi'), other = path.join(home, 'other', '.git', 'hooks');
  for (const d of ['Library/LaunchAgents', 'work/.git', 'data/files', 'data/squiggles/me', '.pi', '.cursor', 'other/.git/hooks']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.mkdirSync(tmp); fs.writeFileSync(path.join(home, '.cursor', 'hooks.json'), '{}');
  const opt = { home, roots: [me], cwd, tmp: [tmp], state: [state, path.join(home, '.cursor')], git: [path.join(cwd, '.git')], readonly: [path.join(home, '.cursor', 'hooks.json')] };
  const run = (cmd, o = opt) => { const [b, a] = sandboxed('/bin/sh', ['-c', cmd], data, o); try { return execFileSync(b, a, { cwd: o.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { return `refused ${e.stderr}`; } };
  try {
    for (const f of [`${home}/Library/LaunchAgents/x.plist`, `${home}/.zshrc`, `${home}/.gitconfig`, `${other}/pre-push`, `${home}/.cursor/hooks.json`, `${home}/new/x`])
      assert.match(run(`mkdir -p ${path.dirname(f)} && echo x > ${f}`), /not permitted/, f);
    assert.equal(fs.existsSync(`${home}/.zshrc`), false);
    assert.equal(fs.readFileSync(`${home}/.cursor/hooks.json`, 'utf8'), '{}');
    assert.equal(run(`echo w > a && echo g > .git/HEAD && echo t > ${tmp}/a && echo s > ${state}/a && echo c > ${home}/.cursor/c && echo f > ${data}/files/a && echo j > ${me}/j && echo n > /dev/null && echo ok`), 'ok');
    // A cwd holding the home folder would make all of it writable.
    for (const c of [home, t]) assert.throws(() => sandboxed('/bin/sh', ['-c', 'x'], data, { ...opt, cwd: c }), /home folder/);
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
});

test("a turn can't point its cwd's git folder at another repo to make that repo writable next turn", async () => {
  const { sandboxed, gitCommon } = await import('../sandbox.mjs');
  const { execFileSync } = await import('node:child_process');
  const t = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sbgit-')));
  const home = path.join(t, 'home'), data = path.join(home, 'data'), other = path.join(home, 'other');
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: 'ignore' });
  const repo = (d) => { fs.mkdirSync(d, { recursive: true }); git(d, 'init', '-q'); git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i'); return d; };
  const hook = (cwd) => { const [b, a] = sandboxed('/bin/sh', ['-c', `echo x > ${other}/.git/hooks/pre-push`], data, { home, cwd, tmp: [], git: gitCommon(cwd, home) });
    try { execFileSync(b, a, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); return 'written'; } catch { return 'refused'; } };
  try {
    repo(other); fs.mkdirSync(data, { recursive: true });
    const plain = repo(path.join(home, 'plain'));
    assert.deepEqual(gitCommon(plain, home), [path.join(plain, '.git')]);
    assert.deepEqual(gitCommon(path.join(plain, '.git'), home), [path.join(plain, '.git')]);
    fs.mkdirSync(path.join(plain, 'sub')); assert.deepEqual(gitCommon(path.join(plain, 'sub'), home), [path.join(plain, '.git')]);
    assert.equal(hook(plain), 'refused');
    // .git replaced by a file pointing at the other repo.
    const byFile = path.join(home, 'byfile'); fs.mkdirSync(byFile); fs.writeFileSync(path.join(byFile, '.git'), `gitdir: ${other}/.git\n`);
    assert.deepEqual(gitCommon(byFile, home), []); assert.equal(hook(byFile), 'refused');
    // .git/commondir pointing at the other repo: only its own folder.
    const byCommon = repo(path.join(home, 'bycommon')); fs.writeFileSync(path.join(byCommon, '.git', 'commondir'), `${other}/.git\n`);
    assert.deepEqual(gitCommon(byCommon, home), [path.join(byCommon, '.git')]); assert.equal(hook(byCommon), 'refused');
    // A file pointing into the other repo's worktrees folder without its back-pointer, or a .git link: nothing.
    const fake = path.join(home, 'fake'); fs.mkdirSync(path.join(other, '.git', 'worktrees', 'w'), { recursive: true }); fs.mkdirSync(fake);
    fs.writeFileSync(path.join(fake, '.git'), `gitdir: ${other}/.git/worktrees/w\n`); assert.deepEqual(gitCommon(fake, home), []);
    const linked = path.join(home, 'linked'); fs.mkdirSync(linked); fs.symlinkSync(path.join(other, '.git'), path.join(linked, '.git')); assert.deepEqual(gitCommon(linked, home), []);
    // A cwd in a folder named worktrees can't pose as its own worktree entry to open the folder two up.
    const proj = path.join(home, 'proj'), posed = path.join(proj, 'worktrees', 'foo'); fs.mkdirSync(posed, { recursive: true });
    fs.writeFileSync(path.join(posed, '.git'), 'gitdir: .\n'); fs.writeFileSync(path.join(posed, 'gitdir'), `${posed}/.git\n`);
    assert.deepEqual(gitCommon(posed, home), []);
    const [pb, pa] = sandboxed('/bin/sh', ['-c', `echo x > ${proj}/x`], data, { home, cwd: posed, tmp: [], git: gitCommon(posed, home) });
    assert.throws(() => execFileSync(pb, pa, { cwd: posed, stdio: 'ignore' })); assert.equal(fs.existsSync(path.join(proj, 'x')), false);
    // A worktree entry outside the cwd still needs its common folder to be a git folder.
    const entry = path.join(home, 'notgit', 'worktrees', 'e'), aim = path.join(home, 'aim'); fs.mkdirSync(entry, { recursive: true }); fs.mkdirSync(aim);
    fs.writeFileSync(path.join(aim, '.git'), `gitdir: ${entry}\n`); fs.writeFileSync(path.join(entry, 'gitdir'), `${aim}/.git\n`);
    assert.deepEqual(gitCommon(aim, home), []);
    // A real worktree gets its repo's git folder; a dotfiles repo at home gives nothing.
    const wt = path.join(home, 'wt'); git(plain, 'worktree', 'add', '-q', wt); assert.deepEqual(gitCommon(wt, home), [path.join(plain, '.git')]);
    repo(home); fs.mkdirSync(path.join(home, 'loose')); assert.deepEqual(gitCommon(path.join(home, 'loose'), home), []);
    assert.equal(hook(path.join(home, 'loose')), 'refused');
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
});

test("a jailed turn commits but can't write git config, hooks or pointers; a read-only repo's worktree gets no git folder", async () => {
  const { sandboxed, gitCommon } = await import('../sandbox.mjs');
  const { execFileSync } = await import('node:child_process');
  const t = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sblock-')));
  const home = path.join(t, 'home'), data = path.join(home, 'data');
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
  const repo = (d) => { fs.mkdirSync(d, { recursive: true }); git(d, 'init', '-q'); git(d, 'commit', '-q', '--allow-empty', '-m', 'i'); return d; };
  const run = (cwd, cmd, o = {}) => { const [b, a] = sandboxed('/bin/sh', ['-c', cmd], data, { home, cwd, tmp: [], git: gitCommon(cwd, home), ...o });
    try { execFileSync(b, a, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); return 'ok'; } catch { return 'refused'; } };
  const commit = 'git -c user.name=t -c user.email=t@t commit -q --allow-empty -m j';
  try {
    fs.mkdirSync(data, { recursive: true });
    const plain = repo(path.join(home, 'plain')), g = path.join(plain, '.git'), wt = path.join(home, 'wt');
    git(plain, 'worktree', 'add', '-q', wt);
    for (const f of ['hooks/x', 'config', 'commondir', 'config.worktree', 'worktrees/wt/gitdir', 'worktrees/wt/commondir']) assert.equal(run(plain, `echo x > ${g}/${f}`), 'refused', f);
    assert.equal(run(plain, `mkdir ${g}/worktrees/new`), 'refused');
    assert.equal(run(plain, commit), 'ok');
    // From the worktree: its .git file and the repo's hooks stay locked; committing there still works.
    for (const f of [`${wt}/.git`, `${g}/hooks/x`, `${g}/worktrees/wt/gitdir`]) assert.equal(run(wt, `echo x > ${f}`), 'refused', f);
    assert.equal(run(wt, commit), 'ok');
    // A worktree entry the server adds mid-turn: its pointer files are locked by pattern.
    const [b, a] = sandboxed('/bin/sh', ['-c', `echo x > ${g}/worktrees/later/gitdir`], data, { home, cwd: plain, tmp: [], git: [g] });
    git(plain, 'worktree', 'add', '-q', '--detach', path.join(home, 'later'));
    assert.throws(() => execFileSync(b, a, { cwd: plain, stdio: 'ignore' })); assert.notEqual(fs.readFileSync(path.join(g, 'worktrees', 'later', 'gitdir'), 'utf8'), 'x\n');
    // A worktree of a repo the turn may only read gets neither its refs nor its hooks writable.
    const ro = repo(path.join(home, 'ro')), rowt = path.join(home, 'rowt'); git(ro, 'worktree', 'add', '-q', rowt);
    assert.deepEqual(gitCommon(rowt, home), [path.join(ro, '.git')]);
    for (const f of ['hooks/x', 'config', 'refs/heads/z']) assert.equal(run(rowt, `echo x > ${ro}/.git/${f}`, { locked: [ro] }), 'refused', f);
    // A cwd with no .git (not a repo, or a repo's subfolder) can't get one: no git init, no .git file aimed at a planted folder.
    const bare = path.join(home, 'bare'), sub = path.join(plain, 'sub'); fs.mkdirSync(bare); fs.mkdirSync(sub);
    for (const d of [bare, sub]) {
      assert.equal(run(d, 'git init -q'), 'refused', d); assert.equal(run(d, 'echo "gitdir: /tmp/x" > .git'), 'refused', d);
      assert.equal(fs.existsSync(path.join(d, '.git')), false, d); assert.equal(run(d, 'echo x > f'), 'ok', d);
    }
    // Nor at any depth (the owner's git status walks into a nested repo), and one already there keeps its config and hooks.
    const nest = repo(path.join(plain, 'nest'));
    for (const c of ['git init -q new', 'mkdir -p a/b/.GIT', 'echo "gitdir: /tmp/x" > sub/.git', `echo x > ${nest}/.git/config`, `echo x > ${nest}/.git/HOOKS/x`])
      assert.equal(run(plain, c), 'refused', c);
    // A submodule's config and hooks, at any depth, also from a worktree whose git folder is elsewhere.
    for (const m of ['modules/s', 'modules/s/modules/t']) fs.mkdirSync(path.join(g, m, 'hooks'), { recursive: true });
    for (const f of ['modules/s/config', 'modules/s/hooks/x', 'modules/s/modules/t/config', 'modules/s/modules/t/hooks/x'])
      for (const d of [plain, wt]) assert.equal(run(d, `echo x > ${g}/${f}`), 'refused', `${d} ${f}`);
    assert.equal(run(plain, 'echo x > y && git add y nest && ' + commit), 'ok');
    // A submodule's folder, and each folder above it, can't be renamed, removed or made, so no copy is swapped in.
    fs.mkdirSync(path.join(g, 'modules/a/b'), { recursive: true }); fs.writeFileSync(path.join(g, 'modules/a/b/HEAD'), 'ref: refs/heads/main\n');
    for (const c of [`mv ${g}/modules/s ${g}/modules/s2`, `rm -rf ${g}/modules/s`, `mv ${g}/modules ${g}/m2`, `cp -R ${g}/modules/s cp && mv cp ${g}/modules/evil`,
      `mv ${g}/modules/a/b ${g}/modules/a/c`, `mv ${g}/modules/a ${g}/modules/a2`, `mv ${g}/modules/s/modules/t ${g}/modules/s/modules/u`, `mkdir ${g}/modules/s/modules/v`])
      for (const d of [plain, wt]) assert.equal(run(d, c), 'refused', `${d} ${c}`);
    assert.equal(fs.existsSync(path.join(g, 'modules/s/config')), false); assert.equal(run(plain, `echo x > ${g}/modules/a/b/packed-refs`), 'ok');
    // A submodule at path refs or lib/logs, or a nested repo's worktree or submodule named refs: their config and hooks stay locked.
    for (const d of ['modules/refs/hooks', 'modules/lib/logs']) fs.mkdirSync(path.join(g, d), { recursive: true });
    for (const d of ['worktrees/refs', 'modules/refs/hooks']) fs.mkdirSync(path.join(nest, '.git', d), { recursive: true });
    for (const f of [`${g}/modules/refs/config`, `${g}/modules/refs/hooks/pre-commit`, `${g}/modules/lib/logs/config`, `${nest}/.git/worktrees/refs/config`, `${nest}/.git/modules/refs/hooks/post-checkout`])
      assert.equal(run(plain, `echo x > ${f}`), 'refused', f);
    // Branches and tags may be named after the locked files.
    assert.equal(run(plain, 'git branch config && git branch fix/config && git branch hooks/fix && git tag gitdir && git branch -D config'), 'ok');
    assert.equal(run(wt, 'git branch commondir'), 'ok');
    // No HEAD in a cwd with no .git, or above it up to the repo: git would take the folder as a repo with its config.
    for (const d of [bare, sub, path.join(sub, 'deep')]) { fs.mkdirSync(d, { recursive: true });
      for (const c of ['echo "ref: refs/heads/main" > HEAD', 'echo x > head', `git init -q --bare ${path.join(t, 'pb')} && cp -R ${path.join(t, 'pb')}/. .`]) assert.equal(run(d, c), 'refused', `${d} ${c}`);
      assert.equal(fs.existsSync(path.join(d, 'HEAD')), false, d); }
    assert.equal(run(path.join(sub, 'deep'), 'echo x > ../HEAD'), 'refused'); assert.equal(fs.existsSync(path.join(sub, 'HEAD')), false);
    // Nor in any folder below: a planted bare repo there would run its config when git is used in that folder.
    for (const c of ['git init -q --bare pb', 'mkdir -p p/q && echo x > p/q/Head', `mkdir -p p/r && cp -R ${path.join(t, 'pb')}/. p/r`, 'git clone -q --bare . p/x.git'])
      assert.equal(run(plain, c), 'refused', c);
    for (const d of ['pb', 'p/q', 'p/r', 'p/x.git']) assert.equal(fs.existsSync(path.join(plain, d, 'HEAD')), false, d);
    assert.equal(run(plain, `echo x > ${nest}/HEAD`), 'refused'); assert.equal(run(plain, 'git checkout -q -b head-ok && ' + commit), 'ok');
    // Nor built inside a git folder and renamed out: HEAD only where git keeps one, and its logs folder stays put.
    const plant = (d) => `mkdir -p ${d}/objects ${d}/refs && echo "ref: refs/heads/main" > ${d}/HEAD`;
    for (const [d, c] of [[plain, `${plant('.git/refs/b')} && mv .git/refs/b p1`], [plain, `${plant('.git/objects/zz')} && mv .git/objects/zz p2`], [plain, 'mv .git/logs p3'],
      [plain, `${plant('.git/logs/refs/q')} && mv .git/logs/refs/q p4`], [plain, `${plant(`${nest}/.git/refs/n`)} && mv ${nest}/.git/refs/n p5`], [plain, `mkdir ${nest}/.git/worktrees`],
      [wt, `${plant(`${g}/refs/c`)} && mv ${g}/refs/c p6`], [wt, `mv ${g}/worktrees/wt/logs p7`], [plain, `${plant(`${g}/modules/s/refs/m`)} && mv ${g}/modules/s/refs/m p8`]])
      assert.equal(run(d, c), 'refused', c);
    for (const d of ['p1', 'p2', 'p3', 'p4', 'p5']) assert.equal(fs.existsSync(path.join(plain, d, 'HEAD')), false, d);
    for (const d of ['p6', 'p7']) assert.equal(fs.existsSync(path.join(wt, d)), false, d);
    // A submodule keeps its own HEAD, and a fresh repo's first commit still makes its logs folder.
    assert.equal(run(plain, `echo "ref: refs/heads/main" > ${g}/modules/a/b/HEAD`), 'ok');
    const fresh = path.join(home, 'fresh'); fs.mkdirSync(fresh); git(fresh, 'init', '-q');
    assert.equal(run(fresh, commit + ' && git checkout -q -b two && git cherry-pick --keep-redundant-commits --allow-empty main'), 'ok');
    // A .git/hooks that is a link can't be swapped for a real folder.
    const lk = repo(path.join(home, 'lk')), lkwt = path.join(home, 'lkwt'), hk = path.join(home, 'hk'); git(lk, 'worktree', 'add', '-q', lkwt);
    fs.renameSync(path.join(lk, '.git', 'hooks'), hk); fs.symlinkSync(hk, path.join(lk, '.git', 'hooks'));
    for (const c of [`rm ${lk}/.git/hooks`, `mv ${lk}/.git/hooks ${lk}/.git/h2`, `echo x > ${hk}/x`]) assert.equal(run(lkwt, c), 'refused', c);
    assert.equal(fs.lstatSync(path.join(lk, '.git', 'hooks')).isSymbolicLink(), true); assert.equal(run(lkwt, commit), 'ok');
    // Temp is writable whole, so a cwd there can't make a .git in temp itself either.
    const tm = path.join(t, 'T'), tw = path.join(tm, 'x'); fs.mkdirSync(tw, { recursive: true });
    for (const c of ['mkdir ../.git', 'git init -q ..', 'echo "gitdir: /tmp/x" > ../.git', 'echo x > ../HEAD']) assert.equal(run(tw, c, { tmp: [tm] }), 'refused', c);
    assert.equal(fs.existsSync(path.join(tm, '.git')), false); assert.equal(run(tw, 'echo x > ../f', { tmp: [tm] }), 'ok');
    // A remote added mid-turn fetches, but gets no HEAD: a folder built elsewhere and moved in as one can't be given one.
    const up = repo(path.join(home, 'up')); git(up, 'commit', '-q', '--allow-empty', '-m', 'u');
    git(plain, 'remote', 'add', 'up', up);
    assert.equal(run(plain, 'git fetch -q up 2>/dev/null; git rev-parse -q --verify refs/remotes/up/main >/dev/null && echo x > .git/refs/remotes/up/HEAD'), 'refused');
    assert.equal(fs.existsSync(path.join(plain, '.git/refs/remotes/up/HEAD')), false);
    for (const c of ['mkdir -p .git/refs/remotes/z && echo x > .git/refs/remotes/z/HEAD',
      'mkdir -p .git/logs/refs/remotes/y && echo x > .git/logs/refs/remotes/y/HEAD']) assert.equal(run(plain, c), 'refused', c);
    // A remote there at launch: fetch and set-head write its HEAD and reflog; its folders still can't be renamed out.
    assert.equal(run(plain, 'git fetch -q up && git remote set-head up -a'), 'ok');
    assert.equal(fs.existsSync(path.join(plain, '.git/refs/remotes/up/HEAD')), true);
    // Unless it held objects or a commondir at launch.
    for (const [n, f] of [['ob', 'objects'], ['cd', 'commondir'], ['lg', 'Objects'], ['sf', 'object\u017f']]) {
      const d = path.join(plain, '.git', n === 'lg' ? 'logs/refs/remotes' : 'refs/remotes', n); fs.mkdirSync(d, { recursive: true });
      if (f === 'commondir') fs.writeFileSync(path.join(d, f), '..'); else fs.mkdirSync(path.join(d, f));
      assert.equal(run(plain, `mkdir -p .git/refs/remotes/${n} && echo x > .git/refs/remotes/${n}/HEAD`), 'refused', n);
    }
    // Each side on its own: a launch remote with only its refs folder (or only its reflog folder) can't get a built repo
    // moved in as the missing side and a HEAD written there.
    fs.mkdirSync(path.join(plain, '.git/refs/remotes/rs'), { recursive: true }); fs.mkdirSync(path.join(plain, '.git/logs/refs/remotes/ls'), { recursive: true });
    for (const [n, to] of [['rs', 'logs/refs/remotes'], ['ls', 'refs/remotes']]) {
      assert.equal(run(plain, `mkdir -p m${n}/objects m${n}/refs && echo x > m${n}/config && mv m${n} .git/${to}/${n} ; echo x > .git/${to}/${n}/HEAD`), 'refused', n);
      assert.equal(fs.existsSync(path.join(plain, '.git', to, n, 'HEAD')), false, n);
    }
    for (const n of ['ob', 'cd', 'lg', 'sf', 'z', 'y', 'rs', 'ls']) for (const f of ['refs/remotes', 'logs/refs/remotes']) fs.rmSync(path.join(plain, '.git', f, n), { recursive: true, force: true });
    fs.rmSync(path.join(plain, '.git/logs/refs/remotes/up'), { recursive: true }); fs.rmSync(path.join(plain, '.git/refs/remotes/up/HEAD'));
    // With the reflog folder gone at launch, fetch still works; set-head can't write the reflog that turn, so it fails.
    git(up, 'commit', '-q', '--allow-empty', '-m', 'u2');
    assert.equal(run(plain, 'git fetch -q up 2>/dev/null && test "$(git rev-parse refs/remotes/up/main)" = "$(git -C ' + up + ' rev-parse HEAD)" && ! git remote set-head up -a 2>/dev/null'), 'ok');
    assert.equal(fs.existsSync(path.join(plain, '.git/refs/remotes/up/HEAD')), false);
    for (const c of ['mkdir -p .git/refs/remotes/up/objects .git/refs/remotes/up/refs && mv .git/refs/remotes/up p9', 'mv .git/logs/refs/remotes/up p10',
      'echo x > .git/refs/remotes/up/x/HEAD', 'echo x > .git/refs/heads/HEAD']) assert.equal(run(plain, c), 'refused', c);
    assert.equal(fs.existsSync(path.join(plain, 'p9')), false);
    // Nor any folder between the git folder and that HEAD, or the move carries it out.
    for (const d of ['refs/remotes', 'refs', 'logs/refs/remotes', 'logs/refs']) assert.equal(run(plain, `mv .git/${d} ./mv-out`), 'refused', d);
    assert.equal(fs.existsSync(path.join(plain, 'mv-out')), false);
    // Nor can a folder holding an allowed HEAD be made a repo in place: no objects or commondir in it.
    for (const f of ['logs', 'refs/remotes/up', 'logs/refs/remotes/up', 'LOGS/refs/Remotes/up']) for (const c of [`mkdir .git/${f}/objects`, `echo .. > .git/${f}/commondir`, `mkdir .git/${f}/Objects`])
      assert.equal(run(plain, c), 'refused', `${f}: ${c}`);
    for (const c of [`mkdir ${g}/worktrees/wt/logs/objects`, `echo x > ${g}/worktrees/wt/logs/commondir`, `mkdir ${g}/worktrees/wt/objects`]) assert.equal(run(wt, c), 'refused', c);
    // Fetch still works, a remote's branch log included.
    assert.equal(run(plain, 'git fetch -q up'), 'ok');
    // End to end: git used through a link to such a folder never reads a config planted there.
    for (const [i, f] of ['logs', 'refs/remotes/up', 'logs/refs/remotes/up'].entries()) {
      run(plain, `mkdir -p .git/${f}/objects .git/${f}/refs/heads; printf '[core]\\n\\tfsmonitor = planted\\n' > .git/${f}/config; ln -s .git/${f} link${i}`);
      let got = ''; try { got = execFileSync('git', ['config', 'core.fsmonitor'], { cwd: path.join(plain, `link${i}`), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
      assert.notEqual(got, 'planted', f);
    }
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
});

test('a missing CLI refuses the turn; relative and PATH-found CLIs are jailed', async () => {
  const { sandboxed } = await import('../sandbox.mjs');
  assert.throws(() => sandboxed('/no/such/cli', ['-x'], '/w/data'), (e) => e.code === 'ENOENT' && /not found/.test(e.message));
  assert.equal(sandboxed('/bin/sh', ['-c', 'x'], '/w/data')[0], '/usr/bin/sandbox-exec');
  const rel = sandboxed(path.relative(process.cwd(), '/bin/sh'), ['-c', 'x'], '/w/data');
  assert.equal(rel[0], '/usr/bin/sandbox-exec'); assert.equal(rel[1][2], '/bin/sh');
  assert.equal(sandboxed('sh', ['-c', 'x'], '/w/data')[0], '/usr/bin/sandbox-exec');
  // ./cli that exists only in the spawn's cwd resolves there, not in the server's.
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sbcwd-')); fs.copyFileSync('/bin/sh', path.join(d, 'cli')); fs.chmodSync(path.join(d, 'cli'), 0o755);
  try {
    const own = sandboxed('./cli', ['-c', 'x'], '/w/data', { cwd: d });
    assert.equal(own[0], '/usr/bin/sandbox-exec'); assert.equal(own[1][2], path.join(d, 'cli'));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("a CLI is looked up on the child's PATH; a path that can't be resolved for any reason but a missing one refuses the turn", async () => {
  const { sandboxed, real } = await import('../sandbox.mjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sbpath-')); fs.copyFileSync('/bin/sh', path.join(d, 'only-here')); fs.chmodSync(path.join(d, 'only-here'), 0o755);
  try {
    assert.throws(() => sandboxed('only-here', [], '/w/data', { PATH: '/usr/bin' }), /not found/);
    // A relative PATH folder isn't searched: it would be looked up from the server's folder, not the squiggle's.
    assert.throws(() => sandboxed('only-here', [], '/w/data', { PATH: path.relative(process.cwd(), d) }), /not found/);
    const j = sandboxed('only-here', [], '/w/data', { PATH: `/usr/bin:${d}` });
    assert.equal(j[0], '/usr/bin/sandbox-exec'); assert.equal(j[1][2], path.join(d, 'only-here'));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  const err = (code) => () => { throw Object.assign(new Error(code), { code }); };
  assert.equal(real('/a/b', (p) => { if (p === '/a') return '/r/a'; throw Object.assign(new Error('x'), { code: 'ENOENT' }); }), '/r/a/b');
  assert.throws(() => real('/a/b', err('EACCES')), /Can't resolve/);
  assert.throws(() => real('/a/b', err('ELOOP')), /Can't resolve/);
});

test("jailed squiggles' swift and xcodebuild skip their own package sandbox; other swift calls pass through", async () => {
  const { execFileSync } = await import('node:child_process');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sbswift-'));
  for (const n of ['swift', 'xcodebuild']) fs.writeFileSync(path.join(d, n), `#!/bin/sh\necho ${n} "$@"\n`, { mode: 0o755 });
  const jail = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'bin', 'jail');
  const run = (n, ...a) => execFileSync(path.join(jail, n), a, { env: { PATH: `${jail}:${d}:/usr/bin:/bin` }, encoding: 'utf8' }).trim();
  try {
    assert.equal(run('swift', 'build', '-c', 'release'), 'swift build --disable-sandbox -c release');
    assert.equal(run('swift', 'test'), 'swift test --disable-sandbox');
    assert.equal(run('swift', 'package', 'resolve'), 'swift package --disable-sandbox resolve');
    assert.equal(run('swift', '--version'), 'swift --version');
    assert.equal(run('xcodebuild', 'build'), 'xcodebuild -IDEPackageSupportDisableManifestSandbox=YES -IDEPackageSupportDisablePluginExecutionSandbox=YES build');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
