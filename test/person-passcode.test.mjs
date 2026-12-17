// A person's own passcode: whose session it opens, what it never counts as, and the gate in front of every route.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePasscode } from '../passcode.mjs';
import { sender, personRefusal, personOpRefusal, personCodeRefusal, goneRefusal } from '../gates.mjs';

const ROOM = '24682468', ANA = 'ana-own-code', SAM = 'sam-own-code-1';
const setup = (store = null) => {
  let t = 1e12; const people = new Set(['owner', 'ana', 'sam']);
  const pc = makePasscode({ read: () => store, write: (p) => { store = p; }, now: () => t, known: (id) => people.has(id) });
  return { pc, people, get store() { return store; }, tick: (ms) => { t += ms; } };
};
const remote = (cookie) => ({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '100.64.0.9', 'sec-fetch-site': 'same-origin', ...(cookie && { cookie }) } });
const here = (cookie) => ({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'sec-fetch-site': 'same-origin', ...(cookie && { cookie }) } });
const cli = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'user-agent': 'node' } };
const cookieOf = (r) => r.cookie.split(';')[0];
const withAna = () => { const s = setup(); s.pc.op(cli, { op: 'set', code: ROOM }); s.pc.op(cli, { op: 'person-set', human: 'ana', code: ANA, old: ROOM }); return s; };
const enter = (s, code) => { const x = s.pc.op(remote(), { op: 'unlock', code }); return { ...x, req: remote(cookieOf(x)) }; };

test('their own passcode opens a session as them; the room passcode names nobody', () => {
  const s = withAna(), a = enter(s, ANA), o = enter(s, ROOM);
  assert.equal(a.body.person, 'ana'); assert.equal(s.pc.who(a.req), 'ana'); assert.equal(s.pc.status(a.req).person, 'ana');
  assert.equal(o.body.person, undefined); assert.equal(s.pc.who(o.req), '');
  assert.deepEqual(s.pc.status(o.req).codes, ['ana']);
  assert.equal(s.pc.status(a.req).codes, undefined, 'only the owner sees who has one');
  assert.equal(s.pc.status(remote()).codes, undefined, 'a locked page sees nothing');
});

test("a person's session never merges, runs an ask or counts as the owner", () => {
  const s = withAna(), a = enter(s, ANA), o = enter(s, ROOM);
  assert.throws(() => s.pc.session(a.req), (e) => e.code === 403 && e.unlock);
  assert.throws(() => s.pc.owner(here(cookieOf(a))), (e) => e.code === 401 && e.unlock);
  assert.equal(s.pc.session(o.req), true); assert.equal(s.pc.owner(here(cookieOf(o))), true);
});

test('stored with its own salt and hash, kept over a restart; editing the file later adds nobody', () => {
  const s = withAna(), c = s.store.codes.ana;
  assert.deepEqual(Object.keys(c).sort(), ['hash', 'salt']); assert.match(c.hash, /^[0-9a-f]{64}$/); assert.notEqual(c.salt, s.store.salt);
  const again = setup(structuredClone(s.store));
  assert.equal(enter(again, ANA).body.person, 'ana');
  again.store.codes.sam = { ...c }; again.people.delete('ana');
  assert.throws(() => enter(again, ANA), /wrong passcode/);
  const odd = setup({ ...structuredClone(s.store), codes: { owner: { ...c }, sam: { salt: 'x', hash: 'short' } } });
  assert.throws(() => enter(odd, ANA), /wrong passcode/, 'no second owner code, and a damaged entry is dropped');
});

test('a code whose person left is a wrong code, never a session with no name', () => {
  const s = withAna(); s.people.delete('ana');
  assert.throws(() => enter(s, ANA), (e) => e.code === 401 && e.message === 'wrong passcode');
});

test('no two sign-ins share a code, from either side', () => {
  const s = withAna(), set = (b) => s.pc.op(cli, { old: ROOM, ...b });
  assert.throws(() => set({ op: 'person-set', human: 'sam', code: ROOM }), /room passcode/);
  assert.throws(() => set({ op: 'person-set', human: 'sam', code: ANA }), /already has/);
  assert.throws(() => set({ op: 'set', code: ANA }), /someone's own/);
  set({ op: 'person-set', human: 'ana', code: ANA });
  assert.throws(() => s.pc.op(cli, { op: 'person-set', human: 'sam', code: ANA, old: 'wrong-code-1' }), /^Error: wrong passcode$/, 'taken is said only after the room passcode');
  for (const [b, why] of [[{ human: 'owner', code: SAM }, /room's own/], [{ human: 'nobody', code: SAM }, /No such/], [{ human: '__proto__', code: SAM }, /No such/], [{ human: 'sam', code: 'short' }, /8 to 64/]]) assert.throws(() => set({ op: 'person-set', ...b }), why);
  assert.throws(() => setup().pc.op(cli, { op: 'person-set', human: 'sam', code: SAM }), /Set a room passcode first/);
});

test("a person's code never passes for the room's when changing passcodes", () => {
  const s = withAna(), a = enter(s, ANA).req;
  for (const b of [{ op: 'set', code: 'another-one-1' }, { op: 'clear' }, { op: 'local', on: true }, { op: 'person-set', human: 'sam', code: SAM }, { op: 'person-remove', human: 'ana' }]) {
    assert.throws(() => s.pc.op(a, { ...b, old: ANA }), (e) => e.code === 403 && /wrong/.test(e.message)); s.tick(16 * 60000);
  }
  assert.equal(enter(s, ANA).body.person, 'ana');
});

test('one try is one count however many people have a code, and the lockout covers them all', () => {
  const s = withAna(); s.pc.op(cli, { op: 'person-set', human: 'sam', code: SAM, old: ROOM });
  for (let i = 0; i < 4; i++) assert.throws(() => enter(s, '00000000'), /wrong/);
  assert.equal(enter(s, SAM).body.person, 'sam', 'the fifth try still runs');
  for (let i = 0; i < 5; i++) assert.throws(() => enter(s, '00000000'), /wrong/);
  assert.throws(() => enter(s, ANA), (e) => e.code === 429);
});

test("changing or removing a code ends that person's sessions only; a new room passcode ends all and keeps the codes", () => {
  const s = withAna(); s.pc.op(cli, { op: 'person-set', human: 'sam', code: SAM, old: ROOM });
  let a = enter(s, ANA).req; const sam = enter(s, SAM).req, o = enter(s, ROOM).req;
  const stay = () => { assert.equal(s.pc.ok(sam), true); assert.equal(s.pc.ok(o), true); };
  s.pc.op(cli, { op: 'person-set', human: 'ana', code: 'ana-second-1', old: ROOM });
  assert.equal(s.pc.ok(a), false); stay(); assert.throws(() => enter(s, ANA), /wrong/);
  a = enter(s, 'ana-second-1').req; s.pc.op(cli, { op: 'person-remove', human: 'ana', old: ROOM });
  assert.equal(s.pc.ok(a), false); stay(); assert.throws(() => enter(s, 'ana-second-1'), /wrong/);
  s.pc.op(cli, { op: 'set', code: '13571357', old: ROOM });
  assert.equal(s.pc.ok(sam), false); assert.equal(s.pc.ok(o), false);
  const back = enter(s, SAM).req; assert.equal(s.pc.who(back), 'sam');
  s.pc.forget('sam'); assert.equal(s.pc.ok(back), false); assert.equal(s.store.codes, undefined);
  s.pc.op(cli, { op: 'person-set', human: 'ana', code: ANA, old: '13571357' }); s.pc.op(cli, { op: 'clear', old: '13571357' });
  s.pc.op(cli, { op: 'set', code: ROOM }); assert.throws(() => enter(s, ANA), /wrong/, 'turning the passcode off drops them');
});

test('the gate: a person reads and talks, every other write is closed, and the owner keeps all', () => {
  const at = (method, path, person) => personRefusal({ method, path, person })?.status || 0;
  for (const path of ['/api/squiggles/juno/send', '/api/chat/post', '/api/chat/list', '/api/react', '/api/passcode']) assert.equal(at('POST', path, 'ana'), 0, path);
  for (const path of ['/api/merge', '/api/tasks', '/api/asks', '/api/picks', '/api/room', '/api/humans', '/api/restart', '/api/squiggles/juno/stop', '/api/squiggles/a/b/send', '/api/chat/post/x', '/api/something-new']) assert.equal(at('POST', path, 'ana'), 403, path);
  for (const m of ['PUT', 'PATCH', 'DELETE']) assert.equal(at(m, '/api/room', 'ana'), 403, m);
  assert.equal(at('GET', '/api/tasks', 'ana'), 0); assert.equal(at('HEAD', '/api/tasks', 'ana'), 0);
  for (const who of ['', 'owner']) assert.equal(at('POST', '/api/merge', who), 0);
  for (const op of ['unlock', 'lock']) assert.equal(personOpRefusal({ op, person: 'ana' }), null);
  for (const op of ['set', 'clear', 'local', 'person-set', 'person-remove', 'new-one']) assert.equal(personOpRefusal({ op, person: 'ana' }).status, 403, op);
  assert.equal(personOpRefusal({ op: 'set' }), null);
});

test("a person's session wins over the name in the request; a squiggle's turn wins over both", () => {
  const people = [{ id: 'owner' }, { id: 'ana' }, { id: 'sam' }];
  assert.deepEqual(sender({ page: true, human: 'sam', person: 'ana', people }), { from: 'owner', human: 'ana' });
  assert.deepEqual(sender({ page: true, human: 'sam', person: 'gone', people }), { from: 'terminal' }, 'never the owner by default');
  assert.deepEqual(sender({ page: true, human: 'sam', people }), { from: 'owner', human: 'sam' });
  assert.deepEqual(sender({ caller: 'juno', page: true, person: 'ana', people }), { from: 'juno' });
});

test("only the owner's page sets a code; someone removed from the room is locked out", () => {
  assert.equal(personCodeRefusal({ page: true }), null);
  assert.match(personCodeRefusal({ caller: 'lead', page: true }).error, /Only the owner/);
  assert.match(personCodeRefusal({}).error, /in the browser/);
  const people = [{ id: 'owner' }, { id: 'ana' }];
  assert.equal(goneRefusal({ path: '/api/tasks', person: 'ana', people }), null);
  assert.equal(goneRefusal({ path: '/api/tasks', person: '', people }), null);
  assert.equal(goneRefusal({ path: '/api/tasks', person: 'sam', people }).status, 401);
  for (const path of ['/', '/ui/room.js', '/api/passcode']) assert.equal(goneRefusal({ path, person: 'sam', people }).page, true);
});
