import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import vm from 'node:vm';
import { fence } from '../peers.mjs';

// Background turns nobody asked for (waits, reports) must not list "Handled." or WAITING in Chat or the 1:1.
const read = (f) => fs.readFileSync(new URL(`../ui/${f}`, import.meta.url), 'utf8');
const line = read('chatline.js'), chat = read('chat.js'), room = read('room.js');
const lead = { S: { sq: { lead: { lead: true, name: 'Lead' } }, hist: {} } };
const cut = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));
const WAIT = 'Wait (w1 is over), 1/1/2000, 1:00:00 AM: Sample inventory check\nFixture marker appeared';

const T0 = 1e12;
const shape = (rows) => {
  const ctx = { ...lead, tsOf: (t) => t, STATUS: {} };
  vm.runInNewContext(`${line}; ${cut(chat, 'function agentShape', 'const agentOf')}; this.go = agentShape;`, ctx);
  return Array.from(ctx.go(rows.map(([who, text], i) => who === 'end' ? { kind: 'status', status: 'waiting', text, ts: T0 + i }
    : { kind: 'msg', from: who === 'lead' ? { kind: 'squiggle', id: 'lead' } : who.startsWith('peer:') ? { kind: 'peer', id: who.slice(5) } : { kind: who === 'owner' ? 'human' : 'harness', id: who }, text, ts: T0 + i }), 'lead')
    .map((m) => (m.fold ? `fold ${m.fold.map((x) => x.r).join(' | ')}` : m.text)));
};
const paint = (rows) => {
  const ctx = { ...lead, S: { sq: lead.S.sq, hist: {}, me: 'owner', unread: {} }, B: {}, STATUS_WORD: {}, esc: (s) => s, md: (s) => s, mentionHtml: (s) => s, when: () => '',
    document: { getElementById: () => null }, sends: { echoed() {} }, attHtml: () => '' };
  vm.runInNewContext(`${line}; ${cut(room, 'const chatLine =', 'function appendLine')}; this.go = chatEvent; this.S = S;`, ctx);
  rows.forEach(([who, text], i) => ctx.go('lead', who === 'end' ? { k: 'end', status: 'waiting', note: text, ts: T0 + i } : who === 'lead' ? { k: 'say', text, ts: T0 + i } : { k: 'user', from: who, text, ts: T0 + i }, false));
  return Array.from(ctx.S.hist.lead.map((m) => (m.fold ? `fold ${m.fold.map((x) => x.r).join(' | ')}` : m.plain || m.text)));
};
for (const [name, go] of [['Chat', shape], ['1:1', paint]]) {
  test(`${name}: background turns make one fold, with what they said on the way`, () => {
    assert.deepEqual(go([['owner', 'hi'], ['lead', 'Hello.'],
      ['harness', WAIT], ['lead', 'Sample counts match. Checking totals.'], ['lead', 'Handled.\n\nWAITING: the check'], ['end', 'the check'],
      ['harness', 'Team reports:\n[Fixture Helper · DONE] sample ready'], ['lead', 'Handled.\n\nDONE: installed']]),
    ['hi', 'Hello.', 'fold Sample inventory check | Sample counts match. Checking totals. | [Fixture Helper · DONE] sample ready']);
  });
  test(`${name}: a real message from a background turn stays, without its WAITING line`, () => {
    assert.deepEqual(go([['harness', WAIT], ['lead', 'Looking into it.'], ['lead', 'Need your yes.\n\nWAITING: owner'], ['harness', WAIT], ['lead', 'Handled.']]), ['Need your yes.', 'fold Sample inventory check | Looking into it. | Sample inventory check']);
  });
  test(`${name}: a peer message the lead only acknowledged joins the fold with its room; one answered in words folds above the answer`, () => {
    const north = ['peer:north', fence('north', 'All 14 checks passed.\nNo action.')];
    assert.deepEqual(go([north, ['lead', 'Handled.\n\nDONE: noted']]), ['fold [north room · PEER] All 14 checks passed.']);
    assert.deepEqual(go([north, ['lead', 'Thanks, noted.']]), ['fold [north room · PEER] All 14 checks passed.', 'Thanks, noted.']);
  });
  test(`${name}: what the lead told the owner in their turn never folds`, () => {
    assert.deepEqual(go([['harness', WAIT], ['lead', 'Looking.'], ['owner', 'why?'], ['lead', 'Because.'], ['lead', 'Handled.\n\nWAITING: x']]).filter((x) => !x.startsWith('fold')), ['Looking.', 'why?', 'Because.']);
  });
}
test("only the lead's waiting line is hidden", () => {
  const ctx = {}; vm.runInNewContext(`${line}; this.go = endShown;`, ctx);
  assert.equal(ctx.go(true, 'waiting', 'a check'), false);
  assert.equal(ctx.go(false, 'waiting', 'a check'), true);
});
