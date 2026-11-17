import test from 'node:test';
import assert from 'node:assert/strict';
import { dreamDue, dreamSeed, dreamPrompt, DREAM_EVERY } from '../dream.mjs';

test('first sight seeds a staggered dreamAt and does not dream', () => {
  const r = {}, now = Date.parse('2026-11-10T09:00:00Z');
  assert.equal(dreamDue(r, 'builder', now), false);
  const ago = now - Date.parse(r.dreamAt);
  assert.ok(ago >= 0 && ago < DREAM_EVERY);
});

test('dreams once a week after the last dream', () => {
  const now = Date.parse('2026-11-10T09:00:00Z');
  assert.equal(dreamDue({ dreamAt: new Date(now - DREAM_EVERY + 60000).toISOString() }, 'x', now), false);
  assert.equal(dreamDue({ dreamAt: new Date(now - DREAM_EVERY).toISOString() }, 'x', now), true);
});

test('seeds spread the team over several days', () => {
  const now = 0, ids = ['admin', 'adminb', 'apps', 'atlas', 'builder', 'lead', 'logs', 'ops', 'seo', 'support', 'ux', 'writer'];
  assert.ok(new Set(ids.map((i) => dreamSeed(i, now))).size >= 4);
});

test('prompt points at the squiggle\'s own transcript and forbids rewriting old journal entries', () => {
  const p = dreamPrompt({ id: 'seo', at: 'now', cli: 'node /a/bin/agents.mjs', runs: '/a/runs' });
  assert.match(p, /node \/a\/bin\/agents\.mjs tail seo 3000 \| grep/);
  assert.match(p, /\/a\/runs\/seo\.jsonl/);
  assert.match(p, /Never rewrite old journal entries/);
  assert.match(p, /No new work/);
});
