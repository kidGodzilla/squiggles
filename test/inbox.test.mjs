import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInbox } from '../inbox.mjs';

test('inbox pastes text and hands binaries over by path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-'));
  const old = Date.now() / 1000 - 60;
  const put = (n, b) => { fs.writeFileSync(path.join(dir, n), b); fs.utimesSync(path.join(dir, n), old, old); };
  put('note.md', 'hello café');
  put('scan.pdf', Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\nstream', 'latin1'));
  put('blob', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 1]));
  put('bad.txt', Buffer.from([0xff, 0xfe, 0x41]));
  const ib = createInbox(dir), got = Object.fromEntries(ib.take().map((n) => [n.name, n]));
  assert.equal(got['note.md'].text, 'hello café');
  assert.equal(got['note.md'].path, undefined);
  for (const n of ['scan.pdf', 'blob', 'bad.txt']) {
    assert.ok(got[n].path && fs.existsSync(got[n].path), n);
    assert.ok(got[n].text.includes(got[n].path), n);
    assert.ok(!got[n].text.includes('%PDF') && !got[n].text.includes('PK'), n);
  }
  assert.match(got['scan.pdf'].text, /^\(PDF file, /);
  put('scan.pdf', '%PDF-1.4'); const again = ib.take()[0]; // same name again keeps its extension in read/
  assert.match(path.basename(again.path), /^scan-.+\.pdf$/);
  fs.rmSync(dir, { recursive: true });
});
