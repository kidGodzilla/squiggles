// Which CLIs are ready, the models they offer, and what a new room starts on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { boot } from './room.mjs';
import { ask, codexModels, cursorModels, museDefault, nothingReady, piModels, sense, startWith } from '../providers.mjs';
import { providerFor } from '../config.mjs';

const ids = (l) => l.map((m) => m.id);
const GONE = { code: null, out: '', err: '', missing: true }, HUNG = { code: null, out: '', err: '', hung: true }, ok = (out = '') => ({ code: 0, out, err: '' }), no = (out = '') => ({ code: 1, out, err: '' });
const CX = { data: [{ model: 'gpt-a', displayName: 'A' }, { model: 'gpt-b', displayName: 'B', isDefault: true }, { model: 'gpt-h', hidden: true }] };
const bins = { claude: 'claude', codex: 'codex', cursor: 'cursor', pi: 'pi', muse: 'muse', agy: 'agy' };
const look = (answers, was) => sense(bins, was, { ask: async (b) => answers[b] || GONE, askCodex: async () => answers.cx ?? CX });

test('reads each CLI\'s model list and drops ids that could be launch flags or markup', () => {
  assert.deepEqual(codexModels(CX), [{ id: 'gpt-a', name: 'A' }, { id: 'gpt-b', name: 'B', isDefault: true }]);
  assert.deepEqual(codexModels({ data: [{ model: '--yolo' }, { model: 'a"><b' }] }), []);
  assert.deepEqual(cursorModels('Available models\n\nauto - Auto (default)\nx-1 - X One (current)\n\nTip: use --model'), [{ id: 'auto', name: 'Auto', isDefault: true }, { id: 'x-1', name: 'X One' }]);
  assert.deepEqual(ids(piModels('provider   model    context  max-out\ndeep  org/m-1  1M  1M\nlocal q:4  8K 8K\n')), ['deep/org/m-1', 'local/q:4']);
});

test('a new room starts on the first ready CLI, on its own default model', async () => {
  const on = async (a) => startWith(await look(a));
  assert.deepEqual(await on({ claude: ok('{"loggedIn":true}'), codex: ok() }), { id: 'claude', model: '' });
  assert.deepEqual(await on({ claude: no('{"loggedIn": false}'), codex: ok() }), { id: 'codex', model: 'gpt-b' });
  assert.deepEqual(await on({ claude: no('unknown command') }), { id: 'claude', model: '' }); // an old CLI without auth status
  assert.deepEqual(await on({ codex: no(), cursor: ok('auto - Auto\nx - X') }), { id: 'cursor', model: 'auto' });
  assert.equal(await on({ agy: ok('1') }), null); // squiggles can't run on it yet
  assert.equal(await on({ claude: HUNG, codex: HUNG }), null);
  assert.equal(startWith({ pi: { runs: true, why: '', models: [{ id: 'dear/one' }] } }), null); // never guesses a model that costs money
});

test('says why nothing is ready', async () => {
  assert.match(nothingReady(await look({})), /No AI CLI found/);
  assert.match(nothingReady(await look({ claude: no('{"loggedIn":false}'), codex: HUNG })), /Claude Code is signed out \(run: claude auth login\)\. Codex is not responding/);
});

test('Cursor over SSH names the locked keychain', async () => {
  assert.match((await look({ cursor: no('Error: Your macOS login keychain is locked.') })).cursor.why, /keychain/);
});

test('a CLI that stops answering keeps its last models; one that\'s gone doesn\'t', async () => {
  const was = await look({ codex: ok() });
  const out = await look({ codex: no() }, was); assert.equal(out.codex.why, 'signed out'); assert.ok(out.codex.stale); assert.deepEqual(ids(out.codex.models), ['gpt-a', 'gpt-b']);
  assert.deepEqual((await look({}, was)).codex.models, []);
});

test('a hung CLI is given up on', async () => { const t = Date.now(), r = await ask('/bin/sleep', ['20'], 300); assert.ok(r.hung); assert.ok(Date.now() - t < 5000); });

test('the model picks the provider, and an unknown one is never Claude', () => {
  const cfg = { codex: false, pi: ['p/1'], cursor: [], found: { codex: { models: [{ id: 'gpt-b' }] }, cursor: { models: [{ id: 'opus' }, { id: 'auto' }] } } };
  for (const [m, want] of [['', ''], ['opus', ''], ['claude-opus-5-5', ''], ['gpt-b', 'codex'], ['auto', 'cursor'], ['p/1', 'pi'], ['gpt-gone', 'unknown']]) assert.equal(providerFor({ model: m }, cfg), want, m);
});

const stub = (dir, name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return f; };
const CODEX = (gate) => `[ "$1" = login ] && { ${gate}; }
while read -r l; do case "$l" in *initialize\\"*) echo '{"id":1,"result":{}}';; *model/list*) echo '{"id":2,"result":{"data":[{"model":"gpt-new","displayName":"New","isDefault":true}]}}';; esac; done`;
async function room(claude, codexGate, use) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-start-')), b = fs.mkdtempSync(path.join(os.tmpdir(), 'sq-bin-'));
  stub(b, 'claude', claude); const gone = path.join(b, 'gone');
  const env = { PATH: `${b}:${process.env.PATH}`, CODEX_BIN: stub(b, 'codex', CODEX(codexGate.replace('FLAG', path.join(b, 'in')))), CURSOR_BIN: gone, PI_BIN: gone, MUSE_BIN: gone, AGY_BIN: gone };
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch { return {}; } };
  const r = await boot(d, { discover: true }, env);
  try { assert.ok(r.up, r.out); await use({ ...r, read, b, api: (p, o) => fetch(`http://127.0.0.1:${r.port}/api${p}`, o).then((x) => x.json()) }); }
  finally { await r.halt(); for (const x of [d, b]) fs.rmSync(x, { recursive: true, force: true }); }
}
const OUT = `echo '{"loggedIn": false}'; exit 1`;

test('signed-out Claude: the lead and its hires start on Codex\'s default', () => room(OUT, 'exit 0', async ({ read, api }) => {
  const lead = read('squiggles/lead/squiggle.json'); assert.equal(lead.model, 'gpt-new'); assert.equal(lead.lead, true);
  assert.equal(read('room.json').defaults.model, 'gpt-new'); assert.equal(read('room.json').starting, undefined);
  const r = await api('/room'); assert.deepEqual(r.models.codex, [{ id: 'gpt-new', name: 'New' }]); assert.equal(r.found.starting, '');
}));

test('signed-in Claude: the room starts on it', () => room(`echo '{"loggedIn": true}'`, 'exit 0', async ({ read }) => {
  assert.equal(read('squiggles/lead/squiggle.json').model, undefined); assert.equal(read('room.json').starting, undefined);
}));

test('nothing signed in: the room says so, and starts once a CLI is', () => room(OUT, '[ -e "FLAG" ]; exit $?', async ({ read, api, b }) => {
  assert.match((await api('/providers')).starting, /Codex is signed out \(run: codex login\)/);
  fs.writeFileSync(path.join(b, 'in'), '');
  const r = await api('/providers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.starting, ''); assert.equal(read('squiggles/lead/squiggle.json').model, 'gpt-new');
}));

test('the installer never puts a bare "." on PATH when Claude is missing', () => {
  const src = fs.readFileSync(new URL('../bin/install-app.sh', import.meta.url), 'utf8');
  const lines = src.split('\n').filter((l) => /^CLAUDE(_PATH)?=/.test(l)).join('\n');
  assert.equal(execFileSync('/bin/bash', ['-euc', `${lines}\necho "[$CLAUDE_PATH]"`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }).trim(), '[]');
});

test('a CLI still hanging when the room stops goes with it', () => {
  const mod = new URL('../providers.mjs', import.meta.url).href;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import { ask } from '${mod}'; ask('/bin/sleep', ['77.31']); setTimeout(() => process.exit(0), 200);`], { encoding: 'utf8' });
  assert.equal(out, ''); assert.throws(() => execFileSync('/usr/bin/pgrep', ['-f', '^/bin/sleep 77.31']));
});

test('Muse: its own catalog names the default', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-cat-'));
  assert.equal(museDefault(d), ''); assert.equal(museDefault(path.join(d, 'none')), '');
  fs.writeFileSync(path.join(d, 'x.credential'), 'no'); fs.writeFileSync(path.join(d, 'a.json'), JSON.stringify({ rows: [{ model_id: 'm-1' }, { model_id: 'm-2', is_default: true }] }));
  assert.equal(museDefault(d), 'm-2'); fs.rmSync(d, { recursive: true });
});

test("a model that only a Pi plugin brings is listed with that plugin; one nothing brings isn't listed", async () => {
  const head = 'provider model context\n', plugin = { '/p/infra': 'infra org/fast 1M\n', '/p/other': '' }, calls = [];
  const askPi = async (bin, args) => {
    calls.push(args.join(' '));
    if (args[0] === 'list') return { code: 0, out: 'User packages:\n  npm:infra\n    /p/infra\n  npm:other\n    /p/other\n', err: '' };
    const off = args.includes('--no-extensions'), ext = args.filter((a, i) => args[i - 1] === '-e');
    return { code: 0, err: '', out: head + 'openai gpt 1M\n' + (off ? ext.map((e) => plugin[e] || '').join('') : plugin['/p/infra'] + 'ghost gone 1M\n') };
  };
  const look = async (piExt) => (await sense({ pi: 'pi' }, {}, { askPi, piExt })).pi;
  const got = await look([]);
  assert.equal(got.why, ''); assert.deepEqual(got.models.map((m) => [m.id, m.ext]), [['openai/gpt', undefined], ['infra/org/fast', '/p/infra']]);
  calls.length = 0; const named = await look(['/p/infra']); // config already loads it
  assert.equal(named.models.find((m) => m.id === 'infra/org/fast').ext, undefined);
});

test('a CLI that hangs in a program of its own leaves nothing behind', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hang-')), bin = path.join(d, 'cli');
  try {
    fs.writeFileSync(bin, `#!/bin/sh\necho "$(sleep 300 & echo $! > ${d}/kid; wait)"\n`, { mode: 0o755 });
    const r = await ask(bin, ['models'], 1500); assert.equal(r.hung, true);
    const kid = +fs.readFileSync(path.join(d, 'kid'), 'utf8'); await new Promise((z) => setTimeout(z, 200));
    assert.throws(() => process.kill(kid, 0), { code: 'ESRCH' });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
