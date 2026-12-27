import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { autoWakeEnabled, beatDue, keepGoing, nextTask, nextText } from '../next.mjs';
import { roomRefusal } from '../gates.mjs';

test('automatic wakes default off and share one protected room setting', () => {
  for (const room of [{}, { autowake: 'off' }, { autowake: true }]) assert.equal(autoWakeEnabled(room), false);
  assert.equal(autoWakeEnabled({ autowake: 'on' }), true);
  assert.equal(roomRefusal({ action: 'autowake', caller: 'worker' }).status, 403);
  assert.equal(roomRefusal({ action: 'autowake', caller: 'leader', lead: true }), null);
  const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  assert.match(read('server.mjs'), /if \(autoWakeEnabled\(cfg\)\) try \{ continueTasks\(all\)/);
  assert.match(read('ui/settings.js'), /\['autowake', '#autowakeOn'/);
  assert.match(read('ui/index.html'), /id="autowakeOn"/);
  assert.match(read('bin/agents.mjs'), /action: 'autowake', value: a\[1\]/);
});

test('the first heartbeat waits an hour from boot or the first owner message and works while away', () => {
  const bootAt = 1e12, sig = 'new';
  assert.equal(beatDue({}, { sig, bootAt, now: bootAt + 30_000 }), false);
  assert.equal(beatDue({}, { sig, bootAt, now: bootAt + 3600_000 }), true);
  const firstUserAt = bootAt + 120_000;
  assert.equal(beatDue({ firstUserAt }, { sig, bootAt, now: bootAt + 3600_000 }), false);
  assert.equal(beatDue({ firstUserAt, userAt: firstUserAt }, { sig, bootAt, now: firstUserAt + 3600_000 }), true);
});

test('the lead wakes itself when the team sits idle: hourly while the board moves, else every 6 hours', () => {
  const H = 3600e3, t0 = Date.parse('2026-12-24T00:00:00Z'), r = { status: 'idle', lastEnd: new Date(t0).toISOString() }, at = (ms, more = {}, working = false, sig = 'a') => beatDue({ ...r, ...more }, { working, sig, now: t0 + ms });
  assert.ok(!at(H - 1)); assert.ok(at(H));
  assert.ok(!at(9 * H, {}, true)); assert.ok(!at(9 * H, { status: 'working' })); assert.ok(!at(9 * H, { retry: { n: 0 } }));
  assert.ok(!at(5 * H, { beat: 'a' })); assert.ok(at(6 * H, { beat: 'a' })); assert.ok(at(H, { beat: 'a' }, false, 'b'));
});

const goals = { active: [{ id: 'a' }], todo: [{ id: 'later' }], hold: [{ id: 'h' }], done: [{ id: 'd' }] };
const t = (id, status, goal = 'a', more = {}) => ({ id, status, goal, owner: 'bo', title: id, ...more });

test('picks what is under way, then active goals before next-up ones', () => {
  assert.equal(nextTask('bo', [t('1', 'todo', 'later'), t('2', 'todo'), t('3', 'doing', 'later')], goals).id, '3');
  assert.equal(nextTask('bo', [t('1', 'todo', 'later'), t('2', 'todo')], goals).id, '2');
});

test('leaves alone what is waiting, blocked, in review, held, finished, split or somebody else\'s', () => {
  const none = [t('1', 'waiting'), t('2', 'blocked'), t('3', 'review'), t('4', 'done'), t('5', 'todo', 'h'), t('6', 'todo', 'd'), t('7', 'todo', 'a', { owner: 'al' }), t('8', 'todo', 'a', { kind: 'suggestion' })];
  assert.equal(nextTask('bo', none, goals), null);
  assert.equal(nextTask('bo', [t('9', 'todo'), t('10', 'waiting', 'a', { parent: '9' })], goals), null, 'a parent waits for its parts');
});

test('starts the next task after DONE or IDLE only, never for the lead or a paused squiggle', () => {
  const at = (o) => keepGoing({}, { id: 'bo', status: 'done', tasks: [t('1', 'todo')], goals, sig: 's', ...o });
  assert.equal(at({}).start.id, '1'); assert.equal(at({ status: 'idle' }).start.id, '1');
  for (const o of [{ status: 'blocked' }, { status: 'waiting' }, { status: 'error' }, { lead: true }, { paused: true }, { tasks: [] }]) assert.equal(at(o), null);
  assert.match(nextText(t('1', 'todo')), /^next task: 1 /);
});

test('two starts that change nothing stop it, once; any change on its notes starts it again', () => {
  const r = {}, go = (sig) => keepGoing(r, { id: 'bo', status: 'done', tasks: [t('1', 'todo')], goals, sig });
  assert.ok(go('x').start); assert.ok(go('x').start);
  assert.ok(go('x').stalled); assert.equal(go('x'), null); assert.equal(go('x'), null);
  assert.ok(go('y').start);
});
