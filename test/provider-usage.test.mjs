import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { codexUsage, museUsage, googleUsage, collectProviderUsage } from '../provider-usage.mjs';

test('Codex identifies windows by duration and converts reset seconds', () => {
  assert.deepEqual(codexUsage({ rateLimits: {
    primary: { usedPercent: 31, resetsAt: 1700000000, windowDurationMins: 10080, account: 'fixture' },
    secondary: { usedPercent: 12, resetsAt: 1700000100, windowDurationMins: 300 },
  } }), {
    fiveHour: { used: 0.12, resetsAt: 1700000100000 },
    weekly: { used: 0.31, resetsAt: 1700000000000 },
  });
});

test('Muse preserves reset milliseconds and treats malformed and absent windows as unknown', () => {
  assert.deepEqual(museUsage({ account: 'fixture', allowance: {
    window: { usedPercent: 0, resetsAtMs: 1700000100000 },
    weekly: { used_percent: 32, resets_at_ms: 1700000000000 },
  } }), { fiveHour: { used: 0, resetsAt: 1700000100000 }, weekly: { used: 0.32, resetsAt: 1700000000000 } });
  assert.deepEqual(museUsage({ allowance: { window: { usedPercent: '12' } } }), { fiveHour: null, weekly: null });
});

test('Google reports the tightest bucket per window, with the reset from that same bucket', () => {
  assert.deepEqual(googleUsage({ command: { data: { groups: [
    { name: 'fixture', buckets: [
      { window: '5h', remaining_fraction: 0.75, reset_time: '2026-12-24T08:00:00Z' },
      { window: 'weekly', remaining_fraction: 0.5 },
    ] },
    { buckets: [
      { window: '5h', remaining_fraction: 0.5, reset_time: '2026-12-24T09:00:00Z' },
      { window: 'weekly', remaining_fraction: -0.25 },
      { window: 'other', remaining_fraction: 0 },
    ] },
  ] } } }), {
    fiveHour: { used: 0.5, resetsAt: Date.parse('2026-12-24T09:00:00Z') },
    weekly: { used: 0.5, resetsAt: null },
  });
});

test('collectors use only quota commands and return sanitized readings and failures', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function fixture(name, source) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!${process.execPath}\n${source}`, { mode: 0o700 });
    return file;
  }
  const codex = fixture('codex', `
    if (process.argv.slice(2).join(' ') !== 'app-server') process.exit(1);
    const methods = ['initialize', 'initialized', 'account/rateLimits/read'];
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const msg = JSON.parse(line);
      if (msg.method !== methods.shift()) process.exit(1);
      if (msg.id === 1) console.log(JSON.stringify({ id: 1, result: {} }));
      if (msg.id === 2) console.log(JSON.stringify({ id: 2, result: {
        rateLimits: { primary: { usedPercent: 40, resetsAt: 1700000000 } }, private: 'fixture-account'
      } }));
    });
  `);
  const muse = fixture('muse', `
    if (process.argv.slice(2).join(' ') !== 'usage --json') process.exit(2);
    console.error('not signed in: fixture-account');
    process.exit(1);
  `);
  const google = fixture('agy', `
    if (process.argv.slice(2).join(' ') !== 'usage --json') process.exit(2);
    console.log(JSON.stringify({ account: 'fixture-account', command: { data: { groups: [
      { buckets: [{ window: 'weekly', remaining_fraction: 0.5 }] }
    ] } } }));
  `);
  const rows = await collectProviderUsage({ codex, muse, google });
  const beforeReset = await collectProviderUsage({ codex, muse, google }, () => 1699999999999);
  assert.equal(beforeReset[0].text, 'Codex: 5-hour 40% used, resets 2023-11-14 22:13 UTC · Weekly no reading');
  assert.deepEqual(rows.map((r) => r.text), [
    'Codex: 5-hour 40% used, reset unknown · Weekly no reading',
    'Muse: signed out',
    'Google: 5-hour no reading · Weekly 50% used, reset unknown',
  ]);
  assert.doesNotMatch(JSON.stringify(rows), /fixture-account/);
  const failed = await collectProviderUsage({ codex: dir + '/missing', muse, google });
  assert.equal(failed[0].text, 'Codex: unavailable');
});

test('Team renders local usage while provider readings are pending', async () => {
  const source = fs.readFileSync(new URL('../ui/board.js', import.meta.url), 'utf8');
  const loadUsage = /^async function loadUsage\(\) \{[\s\S]*?^}$/m.exec(source)[0];
  const providers = Promise.withResolvers();
  const painted = Promise.withResolvers();
  const B = { usageAt: 0 };
  const local = { weeks: [{}] };
  const rows = [{ text: 'Codex: 5-hour 40% used, reset unknown' }];
  const load = vm.runInNewContext(loadUsage + '\nloadUsage()', {
    B,
    api: (url) => {
      if (url === '/usage?days=7&providers=0') return Promise.resolve(local);
      assert.equal(url, '/usage/providers');
      return providers.promise;
    },
    renderUsage: () => { if (B.usage) painted.resolve(); },
  });
  // Await only the local continuation. Awaiting load here would also wait for providers.
  await Promise.resolve();
  assert.equal(B.usage, local);
  await painted.promise;
  assert.equal(B.usageProviders, undefined);
  providers.resolve(rows);
  await load;
  assert.equal(B.usageProviders, rows);
});
