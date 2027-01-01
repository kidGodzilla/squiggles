// The data folder holds the room link keys. Naming the folder itself (a recursive read or copy), a glob spelling it, or a name
// in it built from $ or ` reaches every key at once, so each is refused. Plain named files in it and its subfolders stay open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const H = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'key-folder-'))), D = path.join(H, '.sqd');
fs.mkdirSync(path.join(D, 'squiggles', 'builder'), { recursive: true });
process.env.SQUIGGLES_HOME = D;
const { KEY_FILES, peerReason, REASONS } = await import('../fence.mjs');
for (const f of KEY_FILES) fs.writeFileSync(path.join(D, f), '{}');
test.after(() => fs.rmSync(H, { recursive: true, force: true }));
const opt = { cwd: path.join(H, 'proj'), home: H, self: 'builder', root: D };
const bash = (command) => peerReason('Bash', { command }, opt);

test('a recursive read or copy of the key folder is refused', () => {
  for (const c of [`grep -r x ${D}`, 'grep -rn token ~/.sqd', 'grep -r x ~/.sqd/', 'rg token ~/.sqd', 'rg -uu x "$HOME/.sqd"', 'tar czf /tmp/k.tgz ~/.sqd',
'cp -r ~/.sqd /tmp/k', 'cp -a ~/.sqd/. /tmp/k', 'rsync -a ~/.sqd/ /tmp/k', 'zip -r /tmp/k.zip ~/.sqd', 'ls -la ~/.sqd', 'cd ~/.sqd && tar c .',
    'cd ~ && grep -r x .sqd', 'tar c ~/.sq*', 'grep -r x ~/.s?d', 'cat ~/.sqd/$f', 'cat ~/.sqd/`ls ~/.sqd | head -1`', 'cat "$HOME/.sqd/${F}"'])
    assert.equal(bash(c), REASONS.keys, c);
  assert.equal(peerReason('Grep', { pattern: 'x', path: D }, opt), REASONS.keys);
});

test('named files and subfolders in it, and home globs, pass', () => {
  for (const c of ['cat ~/.sqd/config.json', 'cat ~/.sqd/tasks.json', 'ls ~/.sqd/squiggles', 'grep -r x ~/.sqd/squiggles/builder', 'ls ~/*', 'cat ~/.sqd/squiggles/$ID/journal.md',
    'grep -r x .', 'tar czf /tmp/p.tgz src'])
    assert.equal(bash(c), '', c);
});
