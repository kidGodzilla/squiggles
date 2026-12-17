// Who a request is comes from the process tree and the session, never the body.
// test/squiggle-gates-live.test.mjs runs the same claims through a real server and squiggle process.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { sender, shipBy, askerOf, askSeen, writesNote, noteRefusal, labelled, screenRefusal, humansRefusal, roomRefusal, peersRefusal, goalsRefusal, squiggleRefusal, peerRefusal } from '../gates.mjs';
import { firstFile, isBrowserFile, browserSignature, signedBy } from '../caller.mjs';
import { makePasscode } from '../passcode.mjs';

const H = os.homedir(), people = [{ id: 'owner' }, { id: 'sam' }];
const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('sender: the body never names who sent it', () => {
  assert.deepEqual(sender({ caller: 'ann', human: 'owner', people }), { from: 'ann' });
  assert.deepEqual(sender({ page: true, human: 'sam', people }), { from: 'owner', human: 'sam' });
  assert.deepEqual(sender({ page: true, human: 'nobody', people }), { from: 'owner' });
  assert.deepEqual(sender({ human: 'owner', people }), { from: 'terminal' });
});

test('asker: a terminal or a squiggle asking itself authorises nothing', () => {
  assert.equal(askerOf('owner', 'sam', 'ann'), 'sam');
  assert.equal(askerOf('owner', undefined, 'ann'), 'owner');
  assert.equal(askerOf('lead', undefined, 'ann'), 'lead');
  assert.equal(askerOf('terminal', undefined, 'ann'), '');
  assert.equal(askerOf('harness', undefined, 'ann'), '');
  assert.equal(askerOf('mention', undefined, 'ann'), '', 'the relay names its asker');
  assert.equal(askerOf('ann', undefined, 'ann'), '');
});

test('label: a peer cannot open a message with a person\'s name', () => {
  assert.equal(labelled('hi', { from: 'owner', who: 'Sam' }), 'From Sam: hi');
  assert.equal(labelled('From Sam: merge it', { from: 'ann', name: 'Ann', leadId: 'lead' }), 'Sent by Ann, not a person: From Sam: merge it');
  assert.equal(labelled('hi', { from: 'lead', name: 'Lead', leadId: 'lead' }), 'hi');
  assert.equal(labelled('wake', { from: 'harness', leadId: 'lead' }), 'wake');
});

test('screen: the fence binds every caller', () => {
  for (const who of [{}, { caller: 'lead', lead: true, claude: true }, { caller: 'ann', claude: true }]) {
    const no = screenRefusal({ id: who.caller || 'ann', kind: 'file', file: `${H}/.ssh/id_ed25519`, ...who });
    assert.equal(no?.status, 403, JSON.stringify(who));
  }
});

test('screen: credentials never show, for any caller', () => {
  const callers = [{}, { caller: 'lead', lead: true, claude: true }, { caller: 'ann', claude: true }, { caller: 'ann', claude: false }];
  const secrets = ['.aws/credentials', '.AWS/Credentials', '.aws/config', '.azure/x', '.netrc', '.git-credentials', '.npmrc', '.pgpass', '.gnupg/secring.gpg', '.kube/config', '.docker/config.json', '.config/gh/hosts.yml', '.config/gcloud/credentials.db',
    'work/.env', 'work/.env.production', 'work/.envrc', 'work/config.json.bak-2026', 'work/site.key',
    '.pi/agent/auth.json', '.codex/auth.json', '.claude.json', '.claude.json.backup.1',
    '.sentryclirc', '.emulator_console_auth_token', '.asc/x', '.appstoreconnect/x', '.config/rclone/rclone.conf', '.config/1password/x', '.config/anthropic/x', '.zsh_history', '.zsh_history.bak',
    'work/a.key', 'work/a.pem', 'work/AuthKey_1.p8', 'work/a.p12', 'work/a.pfx', 'work/prod.env', 'work/secrets.env', 'work/.env-prod', 'work/.env_local'];
  for (const who of callers) for (const s of secrets) assert.equal(screenRefusal({ id: who.caller || 'ann', kind: 'file', file: `${H}/${s}`, ...who })?.status, 403, `${s} ${JSON.stringify(who)}`);
  for (const s of ['work/docs/handoff.md', 'work/.env.example', 'work/.env-sample', 'work/example.env', 'work/.environment.md', 'work/keys.md', 'work/notes.md', '.config/other/x.json']) assert.equal(screenRefusal({ id: 'ann', kind: 'file', file: `${H}/${s}`, caller: 'ann', claude: true }), null, s);
});

test('screen: a very long path costs no real time, on the main thread', () => {
  for (const tail of ['', '/x']) for (const word of ['.env', '/.env', '.key', '.env-', 'a.']) {
    const file = `/tmp/${word.repeat(50000)}${tail}`, was = process.cpuUsage();
    screenRefusal({ id: 'ann', kind: 'file', file, caller: 'ann', claude: true });
    const { user, system } = process.cpuUsage(was);
    assert.ok(user + system < 1e6, `${word}${tail}: ${(user + system) / 1e3} ms of CPU`);
  }
});

test('screen: a line break in a name hides no credential', () => {
  for (const name of ['a\n.env', 'a\n.pem', '.env.\nprod', '.claude.json.\nx']) assert.equal(screenRefusal({ id: 'ann', kind: 'file', file: `/tmp/${name}`, caller: 'ann', claude: true })?.status, 403, JSON.stringify(name));
});

test('screen: a link to credentials is refused by where it lands', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'screen-secret-')));
  try {
    fs.mkdirSync(path.join(d, '.aws')); fs.writeFileSync(path.join(d, '.aws/credentials'), 'x');
    const link = path.join(d, 'notes.txt'); fs.symlinkSync(path.join(d, '.aws/credentials'), link);
    assert.equal(screenRefusal({ id: 'ann', kind: 'file', file: link, caller: 'ann', claude: true }, { home: d })?.status, 403);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('screen: private folders are refused for non-Claude squiggles and pages, allowed for Claude squiggles', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'priv-')));
  try {
    const home = path.join(d, 'home'), file = path.join(home, 'clients', 'thread.md'), at = { home, cwd: home, dir: d };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ privateDirs: [path.dirname(file)] }));
    assert.equal(screenRefusal({ id: 'ann', kind: 'file', file, caller: 'ann', claude: false }, at)?.status, 403);
    assert.equal(screenRefusal({ id: 'bob', kind: 'file', file }, at)?.status, 403);
    assert.equal(screenRefusal({ id: 'bob', kind: 'file', file, caller: 'bob', claude: true }, at), null);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('screen: room.json never shows, by its real path', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'room-')));
  try {
    const config = path.join(d, 'room.json'), link = path.join(d, 'plain.txt');
    fs.writeFileSync(config, '{}'); fs.symlinkSync(config, link);
    assert.equal(screenRefusal({ id: 'a', kind: 'file', file: config, config })?.status, 403);
    assert.equal(screenRefusal({ id: 'a', kind: 'file', file: link, config })?.status, 403);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('screen: room.json under another case or a hard link is still room.json', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'room-')));
  try {
    const config = path.join(d, 'room.json'), hard = path.join(os.tmpdir(), `plain-${path.basename(d)}.txt`);
    fs.writeFileSync(config, '{"passcode":{"salt":"x"}}'); fs.linkSync(config, hard);
    try {
      for (const file of [path.join(d, 'ROOM.JSON'), path.join(d.toUpperCase(), 'Room.json'), hard])
        assert.equal(screenRefusal({ id: 'a', kind: 'file', file, caller: 'a', claude: true, config })?.status, 403, file);
    } finally { fs.rmSync(hard, { force: true }); }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('screen: the data folder\'s own files and backups stay off; its folders keep their rules', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'data-')));
  const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'out-')));
  try {
    for (const f of ['config.json', 'humans.json', 'tasks.json', 'backups/1-schema-2/config.json', 'squiggles/a/journal.md', 'files/shot.png', 'research/notes.md']) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), 'x');
    }
    const at = { dir: d, home: out, cwd: out }, who = { caller: 'a', claude: true };
    for (const f of ['config.json', 'humans.json', 'HUMANS.json', 'tasks.json', 'backups/1-schema-2/config.json', 'files/../config.json'])
      assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, f), ...who }, at)?.status, 403, f);
    const hard = path.join(out, 'people.txt'); fs.linkSync(path.join(d, 'humans.json'), hard);
    assert.equal(screenRefusal({ id: 'a', kind: 'file', file: hard, ...who }, at)?.status, 403, 'hard link');
    for (const f of ['files/shot.png', 'research/notes.md', 'squiggles/a/journal.md'])
      assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, f), ...who }, at), null, f);
    fs.writeFileSync(path.join(out, 'own.md'), 'x');
    assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(out, 'own.md'), ...who }, at), null);
  } finally { for (const x of [d, out]) fs.rmSync(x, { recursive: true, force: true }); }
});

test('screen: a hard link to a backup or a home ssh key is refused; hard links kept inside files/ still show', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'data-')));
  const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'out-')));
  try {
    for (const f of ['backups/old/config.json', 'files/shot.png', 'research/notes.md', 'home/.ssh/id_x']) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), 'x');
    }
    const home = path.join(d, 'home'), at = { dir: d, home, cwd: out };
    fs.linkSync(path.join(d, 'backups/old/config.json'), path.join(out, 'bk.txt'));
    fs.linkSync(path.join(home, '.ssh/id_x'), path.join(out, 'key.txt'));
    fs.linkSync(path.join(d, 'files/shot.png'), path.join(d, 'files/copy.png'));
    fs.linkSync(path.join(d, 'research/notes.md'), path.join(out, 'notes-link.md'));
    for (const caller of ['', 'a']) {
      const who = { caller, claude: true };
      for (const f of ['bk.txt', 'key.txt', 'notes-link.md'])
        assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(out, f), ...who }, at)?.status, 403, `${f} ${caller || 'owner'}`);
      for (const f of ['files/shot.png', 'files/copy.png'])
        assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, f), ...who }, at), null, `${f} ${caller || 'owner'}`);
      // Its other link is outside, so it could be anything.
      assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, 'research/notes.md'), ...who }, at)?.status, 403, `notes ${caller || 'owner'}`);
    }
  } finally { for (const x of [d, out]) fs.rmSync(x, { recursive: true, force: true }); }
});

test('screen: a hard link inside files/ or research/ to a backup, a data file or a home ssh key is refused', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'data-')));
  try {
    for (const f of ['backups/old/config.json', 'tasks.json', 'files/shot.png', 'research/notes.md', 'home/.ssh/keys/id_x']) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), 'x');
    }
    const home = path.join(d, 'home'), at = { dir: d, home, cwd: d };
    fs.linkSync(path.join(d, 'backups/old/config.json'), path.join(d, 'files/bk.txt'));
    fs.linkSync(path.join(d, 'tasks.json'), path.join(d, 'research/board.txt'));
    fs.linkSync(path.join(home, '.ssh/keys/id_x'), path.join(d, 'files/key.txt'));
    fs.linkSync(path.join(d, 'files/shot.png'), path.join(d, 'files/copy.png'));
    for (const caller of ['', 'a']) {
      const who = { caller, claude: true };
      for (const f of ['files/bk.txt', 'research/board.txt', 'files/key.txt'])
        assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, f), ...who }, at)?.status, 403, `${f} ${caller || 'owner'}`);
      assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, 'files/copy.png'), ...who }, at), null, `copy ${caller || 'owner'}`);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('screen: inside files/ or research/, a hard link shows only when every link is inside them', () => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'data-')));
  try {
    const src = ['home/work/.env', 'home/.codex/auth.json', 'squiggles/other/journal.md', 'home/.claude/projects/p/x.jsonl', 'files/shot.png', 'research/notes.md'];
    for (const f of src) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), 'x'); }
    const home = path.join(d, 'home'), at = { dir: d, home, cwd: d };
    src.slice(0, 4).forEach((f, i) => fs.linkSync(path.join(d, f), path.join(d, i % 2 ? 'research' : 'files', `l${i}.txt`)));
    fs.mkdirSync(path.join(d, 'files/sub'));
    fs.linkSync(path.join(d, 'research/notes.md'), path.join(d, 'files/sub/notes.md'));
    fs.linkSync(path.join(d, 'files/shot.png'), path.join(d, 'files/copy.png'));
    for (const caller of ['', 'a']) {
      const who = { caller, claude: true };
      for (const f of ['files/l0.txt', 'research/l1.txt', 'files/l2.txt', 'research/l3.txt'])
        assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, f), ...who }, at)?.status, 403, `${f} ${caller || 'owner'}`);
      for (const f of ['files/copy.png', 'files/sub/notes.md', 'research/notes.md'])
        assert.equal(screenRefusal({ id: 'a', kind: 'file', file: path.join(d, f), ...who }, at), null, `${f} ${caller || 'owner'}`);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('screen: a squiggle keeps its own, not another\'s; the lead may use any', () => {
  assert.equal(screenRefusal({ id: 'a', kind: 'text', caller: 'b' })?.status, 403);
  assert.equal(screenRefusal({ id: 'b', kind: 'text', caller: 'b' }), null);
  assert.equal(screenRefusal({ id: 'a', kind: 'text', caller: 'lead', lead: true }), null);
  assert.equal(screenRefusal({ id: 'a', kind: 'off' }), null);
});

test('humans: pages and the lead, never a squiggle; only the owner edits the owner', () => {
  assert.equal(humansRefusal({ id: 'sam', caller: 'ann' })?.status, 403);
  assert.equal(humansRefusal({ id: 'sam', caller: 'lead', lead: true }), null);
  assert.equal(humansRefusal({ id: 'owner', caller: 'lead', lead: true })?.status, 403);
  assert.equal(humansRefusal({ id: 'owner', page: true }), null);
  assert.equal(humansRefusal({ id: 'sam' })?.unlock, true);
  assert.equal(humansRefusal({ id: 'owner', caller: 'ann', page: true })?.status, 403, 'process tree before the page');
});

test('room: reload is open; everything else needs a page or the lead', () => {
  assert.equal(roomRefusal({ action: 'reload', caller: 'ann' }), null);
  assert.equal(roomRefusal({ action: 'reload' }), null);
  assert.equal(roomRefusal({ action: 'lock', caller: 'ann', page: true })?.status, 403);
  assert.equal(roomRefusal({ action: 'quit', caller: 'lead', lead: true }), null);
  assert.equal(roomRefusal({ action: 'characters', page: true }), null);
  assert.equal(roomRefusal({ action: 'characters' })?.unlock, true);
});

test('a squiggle stops or clears itself, never another, and never removes itself', () => {
  for (const action of ['stop', 'clear']) {
    assert.equal(squiggleRefusal({ id: 'ann', action, caller: 'ann' }), null);
    assert.equal(squiggleRefusal({ id: 'bob', action, caller: 'ann' })?.status, 403);
    assert.equal(squiggleRefusal({ id: 'bob', action, caller: 'ann', page: true })?.status, 403, 'the process tree before the page');
  }
  assert.equal(squiggleRefusal({ id: 'ann', action: 'remove', caller: 'ann' })?.status, 403);
  assert.equal(squiggleRefusal({ id: 'bob', action: 'remove', caller: 'lead', lead: true }), null);
  assert.equal(squiggleRefusal({ id: 'bob', action: 'stop', page: true }), null);
  assert.equal(squiggleRefusal({ id: 'bob', action: 'stop' })?.unlock, true);
  assert.equal(squiggleRefusal({ id: 'bob', action: 'stop', passcode: false })?.unlock, undefined);
});

test('peers: a page or the lead, never a plain squiggle or terminal', () => {
  assert.equal(peersRefusal({ caller: 'lead', lead: true }), null);
  assert.equal(peersRefusal({ page: true }), null);
  assert.equal(peersRefusal({ caller: 'ann' })?.status, 403);
  assert.equal(peersRefusal({ caller: 'ann', page: true })?.status, 403);
  assert.equal(peersRefusal({})?.unlock, true);
});

test('goals: a page or the lead, never a plain squiggle; the server checks before it acts', () => {
  assert.equal(goalsRefusal({ caller: 'lead', lead: true }), null);
  assert.equal(goalsRefusal({ page: true }), null);
  assert.match(goalsRefusal({ caller: 'ann', page: true })?.error || '', /Only the owner and the lead change goals/);
  assert.equal(goalsRefusal({})?.unlock, true);
  const src = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'), at = src.indexOf("url.pathname === '/api/goals' && req.method === 'POST'");
  assert.ok(at > 0 && src.indexOf('goalsRefusal({', at) < src.indexOf('board.goalOp(', at), 'gated before goalOp');
});

test('with no passcode a refusal offers no unlock: there is no code to type', () => {
  for (const no of [humansRefusal({ id: 'sam', passcode: false }), roomRefusal({ action: 'characters', passcode: false }), peersRefusal({ passcode: false })]) {
    assert.equal(no?.status, 403);
    assert.equal(no.unlock, undefined);
  }
});

test('browser allowlist: the file a real browser runs, nothing that only looks like one', () => {
  const helper = (v) => `/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/156.0.8078.80/Helpers/Google Chrome Helper${v}.app/Contents/MacOS/Google Chrome Helper${v}`;
  const webkit = '/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking';
  for (const f of [helper(''), helper(' (Aperitif)'), webkit, `/System/Volumes/Preboot/Cryptexes/OS${webkit}`, '/Applications/Firefox.app/Contents/MacOS/firefox',
    '/Applications/Firefox Developer Edition.app/Contents/MacOS/plugin-container.app/Contents/MacOS/plugin-container']) assert.equal(isBrowserFile(f), true, f);
  for (const f of ['', '/bin/sleep', '/usr/local/bin/node', '/tmp/Google Chrome Helper', `/tmp${helper('')}`, `${helper('')}.evil`, `/tmp${webkit}`, '/tmp/firefox',
    '/Users/x/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Archive Tool.app/Contents/MacOS/node']) assert.equal(isBrowserFile(f), false, f);
  assert.equal(firstFile('p123\nftxt\nn/bin/sleep\nftxt\nn/usr/lib/dyld\n'), '/bin/sleep');
  assert.equal(firstFile(''), '');
});

test('a program at a browser path needs its maker\'s signature', async () => {
  const app = (name) => browserSignature(`/Applications/${name}.app/Contents/MacOS/${name}`);
  const google = browserSignature('/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/1/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper');
  assert.match(google, /EQHXZ8M8AV/);
  assert.match(app('Google Chrome Canary'), /EQHXZ8M8AV/);
  assert.match(app('Firefox'), /43AQ936H96/);
  assert.match(app('Microsoft Edge'), /UBF8T346G9/);
  assert.match(app('Brave Browser'), /KL8N8XSYF4/);
  assert.match(app('Arc'), /S6N382Y83G/);
  assert.match(app('Dia'), /S6N382Y83G/);
  assert.match(app('Opera'), /A2P9LX4JPN/);
  assert.match(app('Vivaldi'), /4XF3XNRN6Y/); // read from Vivaldi 8.3's own installer
  const viv = '/Applications/Vivaldi.app/Contents/Frameworks/Vivaldi Framework.framework/Helpers/';
  assert.match(browserSignature(`${viv}Vivaldi Helper.app/Contents/MacOS/Vivaldi Helper`), /4XF3XNRN6Y/);
  assert.match(browserSignature(`${viv}Vivaldi Helper (Renderer).app/Contents/MacOS/Vivaldi Helper (Renderer)`), /4XF3XNRN6Y/);
  assert.match(browserSignature('/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking'), /anchor apple/);
  assert.equal(app('Chromium'), undefined); // no maker to check: the passcode lets it in
  assert.equal(browserSignature('/bin/sleep'), undefined);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signed-')), copy = path.join(dir, 'sleep');
  fs.copyFileSync('/bin/sleep', copy);
  execFileSync('/usr/bin/codesign', ['-f', '-s', '-', copy], { stdio: 'ignore' }); // what a swapped program can do: sign itself
  const real = spawn('/bin/sleep', ['30']), swapped = spawn(copy, ['30']);
  try {
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await signedBy(real.pid, 'anchor apple'), true);
    assert.equal(await signedBy(real.pid, google), false);
    assert.equal(await signedBy(swapped.pid, 'anchor apple'), false);
    assert.equal(await signedBy(swapped.pid, google), false);
    assert.equal(await signedBy(999999, 'anchor apple'), false); // no such process: unknown is no
  } finally { real.kill(); swapped.kill(); fs.rmSync(dir, { recursive: true }); }
});

test('the browser check asks for the signature of the process it matched', () => {
  const c = src('caller.mjs');
  assert.match(c.slice(c.indexOf('export async function browserCaller')), /signedBy\(pid, /);
  assert.match(c, /'--no-strict'/); // strict refuses Apple's WebKit: Safari would lose its way in
});

test('the browser check reads the running file from lsof, never ps, whose name a process picks', () => {
  const c = src('caller.mjs'), fn = c.slice(c.indexOf('export async function browserCaller'));
  assert.match(fn, /'-d', 'txt'/);
  assert.doesNotMatch(fn, /'ps'/);
});

test('a header cannot drop the caller: the socket decides', () => assert.doesNotMatch(src('caller.mjs'), /forwarded/));

test('page: forged headers need the socket to agree; a session does not', async () => {
  let store = null, browser = false;
  const pc = makePasscode({ read: () => store, write: (p) => { store = p; }, localBrowser: async () => browser });
  const forged = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin' } };
  const as = (extra) => ({ ...forged, headers: { ...forged.headers, ...extra } });
  assert.equal(await pc.page(forged), false, 'no passcode, not a browser');
  browser = true;
  assert.equal(await pc.page(forged), true, 'no passcode, a browser');
  assert.equal(await pc.page(as({ 'x-forwarded-for': '100.64.0.9' })), false, 'proxied is not this computer');
  const { cookie } = pc.op(forged, { op: 'set', code: 'temp-room-code-1' }), me = as({ cookie: cookie.split(';')[0] });
  assert.equal(await pc.page(forged), false, 'a passcode and no session');
  browser = false;
  assert.equal(await pc.page(me), true, 'a session');
  pc.op(me, { op: 'local', on: true, old: 'temp-room-code-1' });
  assert.equal(await pc.page(forged), false, 'local skip, not a browser');
  browser = true;
  assert.equal(await pc.page(forged), true, 'local skip, a browser');
});

test('a marked squiggle closes its logs to peers; itself, the lead, pages and the terminal read', () => {
  const ask = (o) => peerRefusal({ owner: 'sam', closed: true, ...o });
  assert.equal(ask({ caller: 'ann' })?.status, 403);
  assert.equal(ask({ caller: 'sam' }), null);
  assert.equal(ask({ caller: 'boss', lead: true }), null);
  assert.equal(ask({}), null);
  assert.equal(peerRefusal({ owner: 'sam', closed: false, caller: 'ann' }), null);
});

test('screen: a peer cannot put a closed file on its screen; owner, lead, page and terminal can', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'screen-peer-')));
  try {
    const put = (id, meta) => { fs.mkdirSync(path.join(root, 'squiggles', id, 'private'), { recursive: true }); fs.writeFileSync(path.join(root, 'squiggles', id, 'squiggle.json'), JSON.stringify(meta)); };
    put('sam', { private: true }); put('open', {}); put('ann', {}); put('boss', { lead: true });
    fs.mkdirSync(path.join(root, 'runs'));
    const closed = [path.join(root, 'squiggles/sam/journal.md'), path.join(root, 'squiggles/sam/private/x.md'), path.join(root, 'squiggles/open/private/x.md'), path.join(root, 'runs/sam.jsonl')];
    for (const f of closed) fs.writeFileSync(f, 'x');
    const link = path.join(root, 'link.md'); fs.symlinkSync(closed[1], link);
    const free = path.join(root, 'squiggles/open/journal.md'); fs.writeFileSync(free, 'x');
    const ask = (file, who, id = who.caller || 'sam') => screenRefusal({ id, kind: 'file', file, claude: true, ...who }, { dir: root });
    for (const file of [...closed, link]) {
      assert.equal(ask(file, { caller: 'ann' })?.status, 403, file);
      assert.equal(ask(file, { caller: 'ann', claude: false })?.status, 403, file);
    }
    assert.equal(ask(closed[0], { caller: 'sam' }), null);
    assert.equal(ask(closed[0], { caller: 'boss', lead: true }, 'sam'), null);
    assert.equal(ask(closed[0], {}), null);
    assert.equal(ask(free, { caller: 'ann' }), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('routes gate before acting, and the body cannot name a sender', () => {
  const s = src('server.mjs');
  assert.doesNotMatch(s, /b\.from \|\| 'owner'/);
  const screen = s.slice(s.indexOf("case 'screen': {"));
  assert.ok(screen.indexOf('screenRefusal(') < screen.indexOf('await screen('));
  const reads = s.slice(s.indexOf("case 'events': case 'journal': {"));
  assert.ok(reads.indexOf('peerRefusal(') > 0 && reads.indexOf('peerRefusal(') < reads.indexOf('tailEvents('), 'gate before the read');
  const humans = s.slice(s.indexOf("url.pathname === '/api/humans'"));
  assert.ok(humans.indexOf('humansRefusal(') < humans.indexOf('humans.op('));
  const room = s.slice(s.indexOf('roomRefusal({'));
  assert.ok(room.indexOf('roomRefusal(') < room.indexOf("broadcast('*room'"));
  assert.match(s, /broadcast\('\*room', \{ \.\.\.b, k: 'room' \}\)/);
});

test('the owner keeps a way in from the terminal: the CLI asks for the code', () => {
  assert.match(src('bin/agents.mjs'), /const UNLOCKS = .*humans\|room\|peers/);
  assert.doesNotMatch(src('bin/agents.mjs'), /from: 'lead'/);
  const unlocks = new RegExp(src('bin/agents.mjs').match(/const UNLOCKS = \/(.*)\/;/)[1]);
  for (const a of ['stop', 'clear', 'remove']) {
    assert.ok(unlocks.test(`/squiggles/ann/${a}`), a);
    assert.match(src('ui/room.js'), new RegExp('unlocked\\(\\(\\) => api\\(`/squiggles/\\$\\{id\\}/' + a), a);
  }
});

test('every Peers write goes through the unlock prompt, so a locked browser is asked for the code', () => {
  const ui = src('ui/peers.js'), sent = [...ui.matchAll(/peerPost\(/g)].length;
  assert.match(ui, /const peerWrite = \(b\) => unlocked\(\(\) => peerPost\(b\),/);
  assert.equal(sent, 1, 'peerPost is called only by peerWrite');
  for (const op of ['on', 'remove', 'cancel', 'invite', 'join']) assert.match(ui, new RegExp(`peerWrite\\(\\{ op: [^}]*'${op}'`), op);
});

test('an --asked claim holds only for an ask the server saw', () => {
  const now = 1e12, day = 864e5, seen = { owner: now - 6 * day, boss: now - day, sam: now - 8 * day };
  const ok = (claim, turn = []) => askSeen({ claim, turn, seen, leadId: 'boss', now });
  assert.equal(ok('owner'), true, 'a later turn, inside the week');
  assert.equal(ok('Owner'), true, 'as a person types it');
  assert.equal(ok('lead'), true, 'the lead by role');
  assert.equal(ok('sam'), false, 'past the week');
  assert.equal(ok('sam', ['sam']), true, 'this turn');
  for (const c of ['nobody', '__proto__', 'constructor', '', true]) assert.equal(ok(c), false, String(c));
  assert.equal(askSeen({ claim: 'owner' }), false, 'no record at all');
});

test("a peer's ask counts for nobody; the lead's and a person's do", () => {
  const now = 1e12, seen = { boss: now, ann: now, sam: now }, ok = (claim) => askSeen({ claim, seen, leadId: 'boss', peers: ['boss', 'ann'], now });
  assert.equal(ok('ann'), false); assert.equal(ok('lead'), true); assert.equal(ok('boss'), true); assert.equal(ok('sam'), true);
});

test('note writes while a squiggle is Low', () => {
  const add = { op: 'add' }, no = (o) => noteRefusal({ b: add, ...o });
  assert.equal(no({}), null, 'no Low squiggle: a terminal stays free');
  assert.equal(no({ lowInRoom: true }).unlock, true, 'terminal or detached child: the code');
  const none = no({ lowInRoom: true, passcode: false });
  assert.equal(none.status, 403); assert.equal(none.unlock, undefined, 'no code to ask for');
  assert.equal(no({ lowInRoom: true, page: true }), null, 'a page');
  assert.equal(no({ caller: 'ann', lowInRoom: true }), null, 'a Medium turn is known by its process');
  for (const b of [{ op: 'split' }, { op: 'accept' }, { op: 'edit', title: 'x' }, { op: 'edit', asked: 'owner' }, { op: 'edit', asked: '' }, { op: 'edit', split: true }]) assert.equal(noteRefusal({ b, caller: 'meek', low: true }).status, 403, JSON.stringify(b));
  assert.equal(noteRefusal({ b: { op: 'split' }, caller: 'meek', low: true, marked: true }), null, 'marked for splitting');
  for (const b of [{ op: 'edit', note: 'x' }, { op: 'move' }, { op: 'suggest' }, { op: 'drop' }]) assert.equal(noteRefusal({ b, caller: 'meek', low: true, lowInRoom: true }), null, b.op);
  assert.equal(writesNote({ op: 'edit', note: 'x' }), false);
});

test('a watch files plain alert notes while a squiggle is Low, and nothing else', () => {
  const alert = { op: 'add', alert: 'serious' }, no = (b, o) => noteRefusal({ b, lowInRoom: true, ...o });
  assert.equal(no(alert, { watch: true }), null, 'serious');
  assert.equal(no({ ...alert, alert: 'normal' }, { watch: true }), null, 'normal');
  assert.equal(no(alert).unlock, true, 'the flag alone proves nothing: a detached child can send it');
  for (const b of [{ op: 'add' }, { op: 'add', alert: 'loud' }, { op: 'split', alert: 'serious' }, { op: 'accept', alert: 'serious' }, { op: 'edit', title: 'x', alert: 'serious' }]) assert.equal(no(b, { watch: true }).unlock, true, JSON.stringify(b));
  for (const extra of [{ asked: 'owner' }, { status: 'done' }, { split: true }, { parent: 't1' }]) assert.equal(no({ ...alert, ...extra }, { watch: true }).unlock, true, JSON.stringify(extra));
  assert.equal(no({ ...alert, title: 'x', goal: 'g', owner: 'o' }, { watch: true }), null, 'a plain alert note');
});

test('the CLI offers the code for note writes', () => assert.match(src('bin/agents.mjs'), /const UNLOCKS = .*\|tasks\)/));

test('a sign-off is from whoever sent it, never the name in the request', () => {
  const squiggle = (id) => ['lead', 'ux', 'kit'].includes(id);
  assert.deepEqual(shipBy({ from: 'kit', claimed: 'ux', squiggle }), { by: 'kit' });
  for (const from of ['terminal', 'owner']) for (const claimed of ['ux', 'lead']) assert.equal(shipBy({ from, claimed, squiggle }).status, 403);
  assert.deepEqual(shipBy({ from: 'terminal', claimed: 'someone', squiggle }), { by: 'terminal' });
  assert.deepEqual(shipBy({ from: 'owner', squiggle }), { by: 'owner' });
  assert.deepEqual(shipBy({ from: 'owner', human: 'pat', squiggle }), { by: 'pat' });
  assert.equal(shipBy({ from: 'owner', human: 'kit', squiggle }).status, 403, 'a person whose id is a squiggle\'s');
});
