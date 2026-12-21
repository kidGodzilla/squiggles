// messages between two people. One log per pair, in a folder every squiggle but the lead is fenced from.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChatPeople } from '../chat-people.mjs';
import { personDm, recent, route, streamFor } from '../chat.mjs';
import { privatePaths } from '../fence.mjs';

const root = () => fs.mkdtempSync(path.join(os.tmpdir(), 'people-')), PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('one thread per pair, the same from both sides; a third person has their own', () => {
  const p = createChatPeople(root());
  p.post('thomas', 'owner', 'hi', { now: 1 }); p.post('owner', 'thomas', 'hello', { now: 2 }); p.post('ana', 'owner', 'me too', { now: 3 });
  const t = (a, b) => p.rows(a, b).map((r) => `${r.from.id}: ${r.text}`);
  assert.deepEqual(t('owner', 'thomas'), ['thomas: hi', 'owner: hello']); assert.deepEqual(t('thomas', 'owner'), t('owner', 'thomas'));
  assert.deepEqual(t('ana', 'owner'), ['ana: me too']); assert.deepEqual(t('ana', 'thomas'), []);
  assert.throws(() => p.post('owner', 'owner', 'x'), /yourself/); assert.throws(() => p.post('', 'owner', 'x'), /two people/);
});
test('ids that look alike never share a log, and none leaves the folder', () => {
  const r = root(), p = createChatPeople(r);
  p.post('a-b', 'c', 'one'); assert.deepEqual(p.rows('a', 'b-c'), []); p.post('../../x', 'c', 'two');
  assert.equal(fs.readdirSync(path.join(r, 'squiggles/_people/private')).filter((f) => f !== 'key').length, 2);
});
test('attachments: only the pair, only its own names, and nobody else can open the files', () => {
  const r = root(), p = createChatPeople(r); p.post('thomas', 'owner', 'pic', { images: [PNG] });
  const [url] = p.rows('owner', 'thomas')[0].imgs, name = url.split('/').pop(); assert.equal(url, `/api/chat/file/thomas/${name}`);
  assert.equal(p.file('owner', 'thomas', name).type, 'image/png'); assert.equal(p.file('ana', 'thomas', name), null);
  for (const bad of ['../owner+thomas.jsonl', 'chat-../../x', '', '.']) assert.equal(p.file('owner', 'thomas', bad), null, bad);
  const d = path.join(r, 'squiggles/_people/private'); for (const f of [d, path.join(d, 'owner+thomas.jsonl')]) assert.equal(fs.statSync(f).mode & 0o77, 0, f);
});
// a recursive search from a folder above passes the fence, so nothing in the folder may be readable.
test('on disk no words, file names or pictures can be read, and both people still read them', () => {
  const r = root(), p = createChatPeople(r), secret = 'the zebra plan', png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(secret)]);
  p.post('thomas', 'owner', secret, { now: 1, images: [`data:image/png;name=zebra.png;base64,${png.toString('base64')}`] });
  const all = fs.readdirSync(r, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)); assert.equal(all.length, 3, 'the key, the log and the picture');
  for (const f of all) { assert.doesNotMatch(f, /zebra/); assert.equal(fs.readFileSync(f).includes('zebra'), false, f); assert.equal(fs.readFileSync(f).includes(Buffer.from('zebra').toString('base64').slice(0, 5)), false, f); assert.equal(fs.statSync(f).mode & 0o77, 0, f); }
  for (const q of [p, createChatPeople(r)]) for (const [me, other] of [['owner', 'thomas'], ['thomas', 'owner']]) { // after a restart too
    const [m] = q.rows(me, other); assert.equal(m.text, secret); assert.deepEqual(q.file(me, other, m.imgs[0].split('/').pop()).body, png);
  }
});
test('a line moved to another thread stays unreadable, and a lost key is never replaced', () => {
  const r = root(), p = createChatPeople(r), d = path.join(r, 'squiggles/_people/private'); p.post('thomas', 'owner', 'hi');
  fs.copyFileSync(path.join(d, 'owner+thomas.jsonl'), path.join(d, 'ana+owner.jsonl')); assert.deepEqual(p.rows('ana', 'owner'), []);
  fs.rmSync(path.join(d, 'key')); const q = createChatPeople(r); assert.equal(fs.existsSync(path.join(d, 'key')), false); assert.throws(() => q.post('thomas', 'owner', 'again'), /key/);
});
test('an id with a thread is known, so a new person never gets it', () => {
  const p = createChatPeople(root()); p.post('thomas', 'owner', 'hi');
  assert.equal(p.has('thomas'), true); assert.equal(p.has('owner'), true); assert.equal(p.has('thom'), false); assert.equal(p.has('ana'), false);
});
test('the folder is there from the start, the fence closes it to a squiggle, and it stays out of the repo', () => {
  const r = root(); fs.mkdirSync(path.join(r, 'squiggles/iris'), { recursive: true }); fs.writeFileSync(path.join(r, 'squiggles/iris/squiggle.json'), '{}');
  createChatPeople(r); const d = path.join(r, 'squiggles/_people/private');
  assert.ok(fs.existsSync(d)); assert.ok(privatePaths('iris', r).includes(d));
  assert.match(fs.readFileSync(path.resolve(import.meta.dirname, '../.gitignore'), 'utf8'), /^squiggles\/$/m);
});
test("chat: a person DM reads the pair's log, wakes only who is @named, and a squiggle's turn for it counts for nobody", () => {
  const squiggles = [{ id: 'iris', name: 'Iris' }], humans = [{ id: 'owner', name: 'Owner' }, { id: 'thomas', name: 'Thomas' }], o = { squiggles, humans, goals: [], tasks: [], lead: 'boss' };
  assert.equal(personDm('dm:thomas', squiggles), true); assert.equal(personDm('dm:iris', squiggles), false); assert.equal(personDm('ch:x', squiggles), false);
  assert.deepEqual(route('dm:thomas', 'hi', o).to, []); assert.deepEqual(route('dm:thomas', 'hi @iris', o).to, ['iris']); assert.throws(() => route('dm:nobody', 'hi', o));
  const roomRows = () => [{ ts: 5, k: 'post', from: { kind: 'human', id: 'thomas' }, text: 'hi' }], events = () => [{ ts: 6, k: 'in', from: 'owner', human: 'owner', ch: 'dm:thomas', text: 'hi @iris' }, { ts: 7, k: 'text', text: 'on it' }];
  assert.deepEqual(streamFor('dm:thomas', { ...o, events, roomRows }).map((m) => [m.from.id, m.text]), [['thomas', 'hi']]);
  assert.deepEqual(recent(['dm:thomas'], { ...o, who: 'owner', events, roomRows })['dm:thomas'], [5]);
});
