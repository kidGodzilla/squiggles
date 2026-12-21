// The room link keys (peers.json, hub.json, machines.json in the data folder) are read only by the server. Every squiggle,
// the lead too, is refused them by every guard, the Claude settings deny them twice more, and no screen shows them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const D = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keys-data-')));
process.env.SQUIGGLES_HOME = D;
const { KEY_FILES, keyPaths, peerReason, REASONS } = await import('../fence.mjs');
const { check, withHook } = await import('../claude/guard.mjs');
const { check: codexCheck } = await import('../codex/guard.mjs');
const { check: cursorCheck } = await import('../cursor/guard.mjs');
const { screenRefusal } = await import('../gates.mjs');
const keys = KEY_FILES.map((f) => path.join(D, f));
for (const k of keys) fs.writeFileSync(k, '{}');
test.after(() => fs.rmSync(D, { recursive: true, force: true }));

test('every squiggle and the lead are refused the keys, by path, command, glob and link', () => {
  for (const self of ['builder', 'lead', 'security']) {
    for (const k of keys) {
      assert.equal(peerReason('Read', { path: k }, { cwd: D, self }), REASONS.keys, `${self} ${k}`);
      assert.equal(peerReason('Bash', { command: `cat ${k}` }, { cwd: D, self }), REASONS.keys);
    }
    for (const c of ['cat peers.json', 'cd runs && cat ../hub.json', `cat ~/${path.basename(D)}/machines.json`, 'cat *.json', 'jq . {peers,hub}.json', 'cat "peers.json"'])
      assert.equal(peerReason('Bash', { command: c }, { cwd: D, self, home: path.dirname(D) }), REASONS.keys, `${self}: ${c}`);
  }
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'))), l = path.join(dir, 'x');
  try { fs.symlinkSync(keys[0], l); assert.equal(peerReason('Read', { path: l }, { cwd: D, self: 'kit' }), REASONS.keys); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('your own terminal and ordinary work pass', () => {
  assert.deepEqual(keyPaths(''), []);
  assert.equal(peerReason('Read', { path: keys[0] }, { cwd: D, self: '' }), '');
  for (const c of ['cat package.json', 'grep -r x .', 'cat tasks.json', 'node --test test/machines.test.mjs'])
    assert.equal(peerReason('Bash', { command: c }, { cwd: process.cwd(), self: 'builder' }), '', c);
});

test('the Claude, Codex and Cursor guards refuse them', () => {
  assert.equal(check({ tool_name: 'Read', tool_input: { file_path: keys[1] }, cwd: D }, 'lead'), REASONS.keys);
  assert.equal(check({ tool_name: 'Bash', tool_input: { command: 'cat hub.json' }, cwd: D }, 'builder'), REASONS.keys);
  const was = process.env.AGENTS_ID; process.env.AGENTS_ID = 'coder';
  try {
    assert.equal(codexCheck({ tool_name: 'Bash', tool_input: { command: `cat ${keys[0]}` }, cwd: D }), REASONS.keys);
    assert.equal(cursorCheck({ tool_name: 'Read', tool_input: { path: keys[2] }, cwd: D }), REASONS.keys);
  } finally { if (was === undefined) delete process.env.AGENTS_ID; else process.env.AGENTS_ID = was; }
});

test('Claude settings deny Read, and the sandbox denyRead only where a sandbox is set', () => {
  const plain = withHook({});
  for (const k of keys) assert.ok(plain.permissions.deny.includes(`Read(/${k})`), k);
  assert.equal(plain.sandbox, undefined, 'no sandbox turned on by the fence');
  const s = withHook({ sandbox: { enabled: true, filesystem: { denyRead: ['~/.ssh'] } } });
  assert.equal(s.sandbox.enabled, true);
  assert.deepEqual(s.sandbox.filesystem.denyRead, ['~/.ssh', ...keys]);
});

test('no screen shows them, the owner included', () => {
  for (const k of keys) for (const caller of ['', 'builder'])
    assert.equal(screenRefusal({ id: 'x', kind: 'file', file: k, caller, claude: true, ownerClaude: true }, { cwd: D, home: os.homedir(), dir: D })?.status, 403, `${caller} ${k}`);
});
