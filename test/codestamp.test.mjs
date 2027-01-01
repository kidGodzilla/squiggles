import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codeStamp, codeChanged } from '../codestamp.mjs';

test('restart only when server code changed: UI and prompts do not count', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-')), w = (f, s = 'x') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
  for (const f of ['server.mjs', 'board.mjs', 'ui/room.js', 'ui/cast.js', 'ui/gen/a.js', 'prompts/lead.md', 'package.json']) w(f);
  const s0 = codeStamp(root), later = (f) => { const t = new Date(Date.now() + 5000); fs.utimesSync(path.join(root, f), t, t); };
  later('ui/room.js'); later('prompts/lead.md'); w('test/x.test.mjs'); w('docs/handoff.md');
  assert.deepEqual(codeChanged(root, s0), []);
  later('board.mjs'); w('cost.mjs'); later('ui/gen/a.js');
  assert.deepEqual(codeChanged(root, s0).sort(), ['board.mjs', 'cost.mjs', 'ui/gen/a.js']);
  fs.rmSync(root, { recursive: true });
});

test('the voice module the server requires counts as server code', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-')), f = path.join(root, 'voice', 'kokoro.cjs');
  fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, 'x');
  const s0 = codeStamp(root), t = new Date(Date.now() + 5000); fs.utimesSync(f, t, t);
  assert.deepEqual(codeChanged(root, s0), ['voice/kokoro.cjs']);
  fs.rmSync(root, { recursive: true });
});

test('claude/, cursor/ and codex/ modules the server imports count as server code', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-')), fs3 = ['claude', 'cursor', 'codex', 'muse'].map((d) => path.join(root, d, 'guard.mjs'));
  for (const f of fs3) { fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, 'x'); }
  const s0 = codeStamp(root), t = new Date(Date.now() + 5000); for (const f of fs3) fs.utimesSync(f, t, t);
  assert.deepEqual(codeChanged(root, s0).sort(), ['claude/guard.mjs', 'codex/guard.mjs', 'cursor/guard.mjs', 'muse/guard.mjs']);
  fs.rmSync(root, { recursive: true });
});
