import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createMeetings } from '../meetings.mjs';

test('explicit meeting dates reject impossible days and preserve a clock-change hour', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'meeting-at-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const meetings = createMeetings(root);
  const add = (at) => meetings.op({ op: 'add', title: 'Fixture', attendees: ['fixture'], at });
  assert.throws(() => add('2026-02-30T09:00'), /bad date/);
  assert.throws(() => add('2026-03-08T24:00'), /bad date/);
  const saved = add('2026-03-08T02:30');
  assert.equal(saved.at, '2026-03-08T02:30');
  assert.throws(() => meetings.op({ op: 'edit', id: saved.id, at: '2026-02-29T09:00' }), /bad date/);
});
