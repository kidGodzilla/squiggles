import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createBoard } from '../board.mjs';
import { ideasDue, ideasBrief, IDEAS_EVERY, RIPE_AFTER } from '../ideas.mjs';
import { dreamPrompt } from '../dream.mjs';

const day = 864e5, now = Date.parse('2026-11-10T09:00:00Z'), iso = (ms) => new Date(ms).toISOString().slice(0, 10);

test('the weekly digest seeds on first sight, then comes due a week later', () => {
  const st = {};
  assert.equal(ideasDue(st, now), false);
  assert.ok(st['*ideasAt']);
  assert.equal(ideasDue(st, now + IDEAS_EVERY - 1000), false);
  assert.equal(ideasDue(st, now + IDEAS_EVERY), true);
});

test('the digest lists only open big ideas old enough for the team to weigh in, with their voices', () => {
  const tasks = [
    { id: 't1', kind: 'suggestion', size: 'big', title: 'Move squiggles to work windows', by: 'builder', created: iso(now - 4 * day), voices: [{ by: 'ops', text: 'fine for servers, not for alerts' }] },
    { id: 't2', kind: 'suggestion', size: 'big', title: 'Too fresh', by: 'ux', created: iso(now) },
    { id: 't3', kind: 'suggestion', title: 'A small one', by: 'ux', created: iso(now - 9 * day) },
    { id: 't4', kind: 'suggestion', size: 'big', title: 'Already declined', by: 'ux', created: iso(now - 9 * day), decision: 'declined' },
  ];
  const b = ideasBrief(tasks, now, (x) => ({ builder: 'Builder', ops: 'Otto' })[x] || x);
  assert.match(b, /t1 Move squiggles to work windows \(by Builder\)/);
  assert.match(b, /Otto: fine for servers, not for alerts/);
  assert.match(b, /pick ask/);
  assert.doesNotMatch(b, /t2|t3|t4/);
  assert.equal(ideasBrief(tasks.slice(1), now), '');
  assert.ok(RIPE_AFTER < IDEAS_EVERY);
});

test('a dream wake ends with the ideas round', () => {
  const p = dreamPrompt({ id: 'seo', at: 'x', cli: 'node /a/bin/agents.mjs', runs: '/a/runs' });
  assert.match(p, /suggestions big/);
  assert.match(p, /suggestion back <id>/);
  assert.match(p, /suggest --big/);
});

test('suggestion back: one voice per squiggle, not on your own idea, not once decided', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ideas-'));
  const b = createBoard(dir, () => {});
  const s = b.taskOp({ op: 'suggest', title: 'Share one review panel across goals', by: 'builder', size: 'big' });
  assert.equal(s.size, 'big');
  assert.equal(b.taskOp({ op: 'suggest', title: 'A plain small suggestion entirely', by: 'ux' }).size, undefined);
  b.taskOp({ op: 'back', id: s.id, by: 'ops', text: 'yes, saves a run' });
  const r = b.taskOp({ op: 'back', id: s.id, by: 'ops', text: 'yes, but not for gated repos' });
  assert.deepEqual(r.voices.map((v) => [v.by, v.text]), [['ops', 'yes, but not for gated repos']]);
  assert.throws(() => b.taskOp({ op: 'back', id: s.id, by: 'builder', text: 'mine' }), /your own idea/);
  assert.throws(() => b.taskOp({ op: 'back', id: s.id, by: 'ux', text: '' }), /say why/);
  b.taskOp({ op: 'decline', id: s.id, why: 'not now', by: 'lead' });
  assert.throws(() => b.taskOp({ op: 'back', id: s.id, by: 'ux', text: 'late' }), /not an open suggestion/);
  fs.rmSync(dir, { recursive: true, force: true });
});
