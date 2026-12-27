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
