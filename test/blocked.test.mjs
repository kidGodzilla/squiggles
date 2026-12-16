// Blocked is the team's business: who a BLOCKED note names, and one request told once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { blockedOn, forReview, sameAsk, toldAlready, blockedAsk } from '../blocked.mjs';

const team = [['ops', 'Hugo'], ['site', 'Max'], ['logs', 'Echo'], ['security', 'Ines'], ['admin', 'Cora'], ['qa', 'Zoë'], ['ops-eu', 'Pia'], ['lead', 'Lead', true]].map(([id, name, lead]) => ({ id, name, lead }));
const on = (note, self = 'admin') => blockedOn(note, team, self);

test('a note naming one teammate goes to them', () => {
  assert.equal(on('the deploy token rotated, from Hugo'), 'ops');
  assert.equal(on('Hugo must restore the demo box'), 'ops');
  assert.equal(on('need the box back up (Hugo)'), 'ops');
  assert.equal(on('needs a sign-off from security'), 'security');
  assert.equal(on('@logs: which log has this'), 'logs');
});

test('accented names match whole, and an id never matches a longer one', () => {
  assert.equal(on('a test run from Zoë'), 'qa');
  assert.equal(on('Zoë must rerun it'), 'qa');
  assert.equal(on('from Zoëlle at the bank'), '');
  assert.equal(on('@ops-eu: restart it'), 'ops-eu');
  assert.equal(on('a restart from ops-eu'), 'ops-eu');
});

test('the one asked wins over one only mentioned; two asked, or nobody, is nobody', () => {
  assert.equal(on("Max's branch needs a token from Hugo"), 'ops');
  assert.equal(on('a token from Hugo and a review from Ines'), '');
  assert.equal(on('Hugo and Max are both in this file'), '');
  assert.equal(on('the box is down'), '');
  assert.equal(on(''), ''); assert.equal(on(undefined), '');
});

test('ordinary words, its own name and the lead', () => {
  assert.equal(on('raise the max upload, echo is noisy, ops work'), '');
  assert.equal(on('Cora needs a token'), '');
  assert.equal(on('need a decision from the lead'), 'lead');
  assert.equal(on('need a decision from Lead'), 'lead');
});

test("a note for a meeting's agenda is not a request", () => {
  assert.ok(forReview('for review m12')); assert.ok(!forReview('needs a review from Ines'));
});

test('the same request in other words is one request', () => {
  const a = 'restore the demo box from backup, from Hugo', b = 'Hugo must restore the demo box from its backup';
  assert.ok(sameAsk(a, b)); assert.ok(!sameAsk(a, 'rotate the deploy token, from Hugo')); assert.ok(!sameAsk('', ''));
  assert.ok(sameAsk('нужен новый ключ', 'нужен новый ключ доступа')); assert.ok(!sameAsk('нужен новый ключ', 'сервер упал ночью'));
  const log = [{ to: 'ops', text: a, at: 1000 }];
  assert.ok(toldAlready(log, 'ops', b, 500));
  assert.ok(!toldAlready(log, 'ops', b, 2000)); assert.ok(!toldAlready(log, 'logs', b, 500));
});

test('the teammate reads what is needed and how to wake the sender', () => {
  const m = blockedAsk({ id: 'admin', name: 'Cora' }, 'a token from Hugo', { id: 't5', title: 'New site' });
  assert.match(m, /^Blocked on you for t5 "New site": a token from Hugo/); assert.match(m, /`tell admin /);
});
