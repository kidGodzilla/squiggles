// The real page in a real browser, over a slow link, on a board with months of work:
// bin/slow-room.mjs exits 1 when a first load goes over its 300 KB limit.
// AT=<rev> measures an older version. Then what the server sends, on a temp room of its own (SRC=<dir> runs other code).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import http from 'node:http'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), SRC = process.env.SRC || REPO, CHROME = '/Applications/Google Chrome.app';
const room = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'first-load-'))), APP = path.join(room, 'app'), DATA = path.join(room, 'data'), BIN = path.join(room, 'stub');
const CHARTER = `Your area.\nWhat you care about: speed.\n${'Long rules. '.repeat(400)}\nWhat you guard: the page.\n`;
const FAR = { 'x-forwarded-for': '100.64.0.9' }; // as a page over the tailnet, signed in (cookie below)
let server, port;

test('each first load stays under the limit', { skip: !fs.existsSync(CHROME) && 'needs Google Chrome' }, () => {
  const r = spawnSync(process.execPath, [path.join(REPO, 'bin/slow-room.mjs'), '--quick', ...(process.env.AT ? ['--at', process.env.AT] : [])], { encoding: 'utf8', timeout: 240e3 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(0, 3000)); assert.equal(r.stdout.match(/^ok .*first load \d+ KB/gm)?.length, 3, r.stdout.slice(0, 3000));
});

before(async () => {
  for (const d of [APP, DATA, BIN]) fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(SRC, { withFileTypes: true })) if (f.isDirectory() ? ['assets', 'bin', 'claude', 'codex', 'cursor', 'muse', 'pi', 'prompts', 'ui', 'voice'].includes(f.name) : f.name.endsWith('.mjs') || f.name === 'package.json') fs.cpSync(path.join(SRC, f.name), path.join(APP, f.name), { recursive: true });
  if (fs.existsSync(path.join(REPO, 'node_modules'))) fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(APP, 'node_modules'));
  for (const [n, s] of [['claude', 'exit 0'], ['tailscale', "echo '{}'"], ['ssh', 'exit 1']]) fs.writeFileSync(path.join(BIN, n), `#!/bin/sh\n${s}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(APP, 'bin/render-icons.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(path.join(DATA, 'squiggles/lead'), { recursive: true }); fs.mkdirSync(path.join(DATA, 'runs'));
  fs.writeFileSync(path.join(DATA, 'squiggles/lead/squiggle.json'), JSON.stringify({ name: 'Lead', role: 'Demo', cwd: '~', every: 0, lead: true, permissionMode: 'auto' }));
  fs.writeFileSync(path.join(DATA, 'squiggles/lead/charter.md'), CHARTER); fs.writeFileSync(path.join(DATA, 'squiggles/lead/journal.md'), '');
  fs.writeFileSync(path.join(DATA, 'goals.json'), JSON.stringify({ active: [], hold: [], todo: [], done: [] })); fs.writeFileSync(path.join(DATA, 'tasks.json'), JSON.stringify({ last: 0, tasks: [] }));
  port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); }); assert.notEqual(port, 4317);
  server = spawn(process.execPath, ['server.mjs'], { cwd: APP, stdio: 'ignore', env: { ...process.env, HOME: room, SQUIGGLES_HOME: DATA, PORT: String(port), TAILSCALE_BIN: path.join(BIN, 'tailscale'), PATH: `${BIN}:${process.env.PATH}` } });
  for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/api/health`).then(() => true, () => false)); i++) { if (i > 300) throw new Error('server not up'); await new Promise((r) => setTimeout(r, 100)); }
  const set = await fetch(`http://127.0.0.1:${port}/api/passcode`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` }, body: JSON.stringify({ op: 'set', code: 'demo-code-not-real' }) });
  FAR.cookie = (set.headers.get('set-cookie') || '').split(';')[0];
});
after(async () => { if (server && server.exitCode === null) { server.kill('SIGKILL'); await new Promise((r) => server.once('exit', r)); } fs.rmSync(room, { recursive: true, force: true }); });
const get = (p, headers = {}) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: p, headers }, (r) => { const c = []; r.on('data', (b) => c.push(b)).on('end', () => ok({ code: r.statusCode, h: r.headers, body: Buffer.concat(c) })); }).on('error', no));

test('the page gets brotli from afar, gzip where a browser has no brotli, plain on this Mac, nothing when unchanged', async () => {
  const file = fs.readFileSync(path.join(APP, 'ui/board.js')), p = '/ui/board.js';
  const br = await get(p, { 'accept-encoding': 'gzip, br', ...FAR }); assert.equal(br.h['content-encoding'], 'br', `${br.code}`); assert.ok(zlib.brotliDecompressSync(br.body).equals(file));
  const gz = await get(p, { 'accept-encoding': 'gzip', ...FAR }); assert.equal(gz.h['content-encoding'], 'gzip'); assert.ok(zlib.gunzipSync(gz.body).equals(file)); assert.ok(br.body.length < gz.body.length);
  const here = await get(p, { 'accept-encoding': 'gzip, br' }); assert.equal(here.h['content-encoding'], undefined); assert.ok(here.body.equals(file));
  const same = await get(p, { 'accept-encoding': 'gzip, br', ...FAR, 'if-none-match': br.h.etag }); assert.equal(same.code, 304); assert.equal(same.body.length, 0);
});
test('a changed page file goes out new, not from the squeezed copy', async () => {
  const f = path.join(APP, 'ui/settings.js'), h = { 'accept-encoding': 'br, gzip', ...FAR }; await get('/ui/settings.js', h);
  fs.appendFileSync(f, '\n// changed\n'); assert.ok(zlib.brotliDecompressSync((await get('/ui/settings.js', h)).body).equals(fs.readFileSync(f)));
});
test('the short squiggles list keeps only what a tile shows; the full one is whole', async () => {
  const lean = JSON.parse((await get('/api/squiggles?lean')).body).find((s) => s.id === 'lead'), full = JSON.parse((await get('/api/squiggles')).body).find((s) => s.id === 'lead');
  assert.equal(lean.cut, true); assert.equal(lean.charter, 'What you care about: speed.\nWhat you guard: the page.'); assert.equal(lean.name, 'Lead');
  assert.equal(full.charter, CHARTER); assert.equal(full.cut, undefined);
});
test('the sheet never opens on a shortened charter, since Save writes it back', async () => {
  const src = fs.readFileSync(path.join(SRC, 'ui/room.js'), 'utf8'), head = /^async function openSheet\(id\) \{\n[\s\S]*?(?=\n  const s = S\.sq\[id\])/m.exec(src)[0];
  const open = (refreshMeta, cut) => { const toasts = [], S = { sq: { ann: { name: 'Ann', cut } } }, el = { dataset: {} }; return new Function('refreshMeta', 'allGens', 'S', '$', 'toast', `${head}\n return 'open'; }; return openSheet('ann');`)(refreshMeta, async () => {}, S, () => el, (t) => { toasts.push(t); }).then((r) => [r, toasts.length]); };
  assert.deepEqual(await open(async () => { throw new Error('offline'); }, true), [undefined, 1]); assert.deepEqual(await open(async () => {}, false), ['open', 0]);
});
