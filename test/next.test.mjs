import test from 'node:test';
import assert from 'node:assert/strict';
import { beatDue, keepGoing, nextTask, nextText } from '../next.mjs';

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
