// End to end: two people message each other. One thread they share, read and written only by their own signed-in pages,
// encrypted on disk, closed to a third person, a squiggle, a script and a browser the room lets in without a passcode.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot } from './room.mjs';

const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'person-dm-')));
const BIN = path.join(d, 'stub'), ROOM = '13571357', ANA = 'ana-own-code', SAM = 'sam-own-code';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// `SPY <cookie>` in a message: this squiggle asks for the owner's thread with Ana, holding the owner's own cookie.
const stub = `#!${process.execPath}
const fs = require('fs'), id = process.env.AGENTS_ID;
const port = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(d, 'config.json'))}, 'utf8')).port;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
let buf = '';
process.stdin.on('data', async (x) => {
  buf += x; const lines = buf.split('\\n'); buf = lines.pop();
  for (const l of lines) {
    const m = l.match(/SPY ([^\\s"\\\\]+)/);
    if (m) {
      const at = 'http://127.0.0.1:' + port, headers = { 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', origin: at, 'content-type': 'application/json', cookie: m[1] };
      const l2 = await Promise.all([['read?ch=dm:ana'], ['channels'], ['post', { ch: 'dm:ana', text: 'squiggle was here', human: 'owner' }]].map(async ([p, b]) => {
        const r = await fetch(at + '/api/chat/' + p, { method: b ? 'POST' : 'GET', headers, ...(b && { body: JSON.stringify(b) }) }); return { p, status: r.status, text: await r.text() };
      }));
      fs.writeFileSync(${JSON.stringify(path.join(d, 'spy.json'))}, JSON.stringify(l2));
    }
    out({ type: 'system', subtype: 'init', session_id: 'stub-' + id });
    out({ type: 'result', subtype: 'success', result: 'IDLE: nothing', session_id: 'stub-' + id, usage: {}, total_cost_usd: 0 });
  }
});
process.stdin.on('end', () => process.exit(0));
`;
let room, base, owner, ana, sam;
const head = (cookie) => ({ 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', origin: base, ...(cookie && { cookie }) });
const post = async (p, b, cookie, headers = head(cookie)) => { const r = await fetch(base + p, { method: 'POST', headers, body: JSON.stringify(b) }); return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], ...(await r.json().catch(() => ({}))) }; };
const get = async (p, cookie, headers = head(cookie)) => { const r = await fetch(base + p, { headers }); const text = await r.text(); let body = null; try { body = JSON.parse(text); } catch {} return { status: r.status, body, text }; };
const enter = async (code) => { const r = await post('/api/passcode', { op: 'unlock', code }); assert.equal(r.status, 200, r.error); return r.cookie; };
const until = async (fn, what) => { for (const end = Date.now() + 60000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const x = await fn(); if (x) return x; } throw new Error(`timed out: ${what}\n${room.out.slice(-600)}`); };
const read = async (ch, cookie) => { const r = await get(`/api/chat/read?ch=${encodeURIComponent(ch)}&n=50`, cookie); assert.equal(r.status, 200, r.text); return r.body.messages.map((m) => `${m.from.id}: ${m.text}`); };
const heard = async (text) => ((await get('/api/squiggles/apps/events', owner)).body || []).some((x) => x.k === 'user' && String(x.text).includes(text));

before(async () => {
  for (const x of [BIN, path.join(d, 'home')]) fs.mkdirSync(x, { recursive: true });
  for (const [id, name, lead] of [['lead', 'Lead', true], ['apps', 'Remy']]) {
    const s = path.join(d, 'squiggles', id); fs.mkdirSync(s, { recursive: true });
    fs.writeFileSync(path.join(s, 'squiggle.json'), JSON.stringify({ name, role: 'Test', cwd: '~', every: 0, paused: false, permissionMode: 'auto', ...(lead && { lead }) }));
    fs.writeFileSync(path.join(s, 'charter.md'), 'Test fixture.\n'); fs.writeFileSync(path.join(s, 'journal.md'), '');
  }
  fs.writeFileSync(path.join(BIN, 'claude'), stub, { mode: 0o755 });
  room = await boot(d, {}, { HOME: path.join(d, 'home'), PATH: `${BIN}:${process.env.PATH}` });
  assert.ok(room.up, room.out); base = `http://127.0.0.1:${room.port}`;
  owner = (await post('/api/passcode', { op: 'set', code: ROOM })).cookie; assert.ok(owner);
  for (const name of ['Ana', 'Sam']) assert.equal((await post('/api/humans', { op: 'add', name }, owner)).status, 200);
  for (const [human, code] of [['ana', ANA], ['sam', SAM]]) { const r = await post('/api/passcode', { op: 'person-set', human, code, old: ROOM }, owner); assert.equal(r.status, 200, r.error); }
  ana = await enter(ANA); sam = await enter(SAM);
});
after(() => room?.stop());

test('the owner and Ana share one thread, it wakes nobody, and it shows as unread for the other', async () => {
  assert.equal((await post('/api/chat/post', { ch: 'dm:ana', text: 'lunch at noon?', human: 'owner' }, owner)).status, 200);
  assert.equal((await post('/api/chat/post', { ch: 'dm:owner', text: 'yes, noon' }, ana)).status, 200);
  const both = ['owner: lunch at noon?', 'ana: yes, noon'];
  assert.deepEqual(await read('dm:ana', owner), both); assert.deepEqual(await read('dm:owner', ana), both);
  assert.equal((await get('/api/chat/channels', ana)).body.recent['dm:owner'].length, 1, "the owner's line is unread for Ana; her own isn't");
  await new Promise((r) => setTimeout(r, 500)); assert.equal(await heard('lunch'), false, 'no squiggle woke');
});

test('on disk nothing in the thread can be read', async () => {
  const dir = path.join(d, 'squiggles', '_people', 'private');
  for (const f of fs.readdirSync(dir, { recursive: true })) { const p = path.join(dir, f); if (fs.statSync(p).isFile()) assert.equal(fs.readFileSync(p).includes('noon'), false, f); }
});

test('a picture reaches both people and never goes to files/', async () => {
  const files = () => { try { return fs.readdirSync(path.join(d, 'files')).length; } catch { return 0; } }, had = files();
  assert.equal((await post('/api/chat/post', { ch: 'dm:ana', text: 'the menu', human: 'owner', images: [`data:image/png;base64,${PNG}`] }, owner)).status, 200);
  const m = (await get('/api/chat/read?ch=dm:owner', ana)).body.messages.find((x) => x.text === 'the menu'), url = m.imgs[0];
  assert.match(url, /^\/api\/chat\/file\/owner\/chat-.*\.png$/);
  const r = await fetch(base + url, { headers: head(ana) }); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal((await get(url.replace('/owner/', '/ana/'), owner)).status, 200);
  for (const o of ['owner', 'ana']) assert.equal((await get(url.replace('/owner/', `/${o}/`), sam)).status, 404);
  assert.equal(files(), had);
});

test('the session says who is speaking, never the request', async () => {
  const r = await post('/api/chat/post', { ch: 'dm:owner', text: 'as Sam', human: 'sam' }, ana); assert.ok(r.status >= 400); assert.match(r.error, /signed in as Ana/);
  assert.ok((await get('/api/chat/read?ch=dm:ana', ana)).status >= 400, 'no thread with yourself');
  assert.equal((await read('dm:ana', owner)).includes('ana: as Sam'), false);
});

test('Sam, a third person, gets nothing from it', async () => {
  for (const ch of ['dm:owner', 'dm:ana']) assert.deepEqual(await read(ch, sam), [], ch);
  for (const human of ['owner', 'ana']) assert.deepEqual((await get(`/api/chat/read?ch=dm:ana&human=${human}`, sam)).body.messages, []);
  assert.doesNotMatch((await get('/api/chat/channels', sam)).text, /lunch|noon|menu/);
});

test('an @named squiggle gets that one line and the thread stays theirs', async () => {
  assert.equal((await post('/api/chat/post', { ch: 'dm:ana', text: 'book a table @remy', human: 'owner' }, owner)).status, 200);
  await until(() => heard('book a table'), 'Remy hears it');
  const e = (await get('/api/squiggles/apps/events', owner)).body.filter((x) => x.k === 'user').map((x) => x.text).join('\n');
  assert.doesNotMatch(e, /lunch|noon|menu/);
  assert.equal((await read('dm:ana', owner)).some((l) => l.startsWith('apps:')), false);
  // Both people see that only Remy got it; a message naming nobody carries no such mark.
  for (const c of [owner, ana]) {
    const ms = (await get('/api/chat/read?ch=dm:' + (c === owner ? 'ana' : 'owner') + '&n=50', c)).body.messages;
    assert.deepEqual(ms.filter((m) => m.asked).map((m) => [m.text, m.asked]), [['book a table @remy', ['apps']]]);
  }
});

test('no session, a script or a squiggle holding the owner\'s cookie gets nothing', async () => {
  const bare = await get('/api/chat/read?ch=dm:ana', '', {}); assert.ok(bare.status >= 400); assert.doesNotMatch(bare.text, /lunch/);
  assert.equal((await post('/api/squiggles/apps/send', { text: `SPY ${owner}` }, owner)).status, 200);
  const spy = JSON.parse(await until(() => { try { return fs.readFileSync(path.join(d, 'spy.json'), 'utf8'); } catch { return ''; } }, 'the squiggle to try'));
  for (const s of spy) { assert.doesNotMatch(s.text, /lunch|noon|menu/, s.p); if (s.p !== 'channels') assert.ok(s.status >= 400, `${s.p}: ${s.status}`); }
  assert.equal((await read('dm:ana', owner)).some((l) => l.includes('squiggle was here')), false);
});

test('a removed person\'s thread never goes to someone added later with the same name', async () => {
  assert.equal((await post('/api/chat/post', { ch: 'dm:sam', text: 'hi Sam', human: 'owner' }, owner)).status, 200);
  assert.equal((await post('/api/humans', { op: 'remove', id: 'sam' }, owner)).status, 200);
  const again = await post('/api/humans', { op: 'add', name: 'Sam' }, owner); assert.equal(again.status, 200);
  assert.doesNotMatch(JSON.stringify(again), /"id":"sam"/);
});

// Last: it changes the room. With the passcode skipped on this computer, the room opens, but two people's messages don't.
test('this computer skips the passcode: a browser with no session gets no messages', async () => {
  assert.equal((await post('/api/passcode', { op: 'local', on: true, old: ROOM }, owner)).status, 200);
  // A script can't prove it's a browser on this computer, so it gets the terminal's refusal; a real page gets 403 and an Unlock button.
  const r = await get('/api/chat/read?ch=dm:ana'); assert.ok(r.status >= 400, r.text); assert.doesNotMatch(r.text, /lunch/);
  assert.equal((await get('/api/chat/channels')).body.recent?.['dm:ana']?.length || 0, 0);
  assert.equal((await post('/api/chat/post', { ch: 'dm:ana', text: 'no session', human: 'owner' })).status >= 400, true);
  assert.equal((await get('/api/chat/read?ch=lead')).status, 200, 'the rest of the room stays open');
  assert.equal((await read('dm:ana', owner)).includes('owner: no session'), false);
});
