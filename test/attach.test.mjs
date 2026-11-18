import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAttach, isImage } from '../attach.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attach-')), at = createAttach(dir);
const url = (type, body, name) => `data:${type}${name ? `;name=${encodeURIComponent(name)}` : ''};base64,${Buffer.from(body).toString('base64')}`;

test('PDFs keep their name and go to Claude as a document block', () => {
  const f = at.save(url('application/pdf', '%PDF-1.4 hi', 'Q3 Report (final).pdf'));
  assert.match(f, /^chat-\d{14}-[a-z0-9]{4}-q3-report-final\.pdf$/);
  assert.equal(fs.readFileSync(path.join(dir, f), 'latin1'), '%PDF-1.4 hi');
  const b = at.block(f);
  assert.equal(b.type, 'document'); assert.equal(b.source.media_type, 'application/pdf');
  assert.equal(isImage(f), false);
});

test('text files save with their own extension and go by path only', () => {
  const f = at.save(url('text/plain', 'a,b\n1,2', 'rooms.csv'));
  assert.match(f, /-rooms\.csv$/); assert.equal(at.block(f), null);
  assert.match(at.save(url('text/markdown', '# hi', 'notes.md')), /-notes\.md$/);
  assert.match(at.save(url('text/plain', 'x')), /^chat-\d{14}-[a-z0-9]{4}\.txt$/);
});

test('images unchanged: no name, image block', () => {
  const f = at.save(url('image/png', 'png'));
  assert.match(f, /^chat-\d{14}-[a-z0-9]{4}\.png$/);
  assert.equal(at.block(f).type, 'image'); assert.ok(isImage(f));
});

test('hub names are kept only when fresh and the same type (t6139)', () => {
  assert.equal(at.save(url('application/pdf', '%PDF', 'a.pdf'), 'chat-20261118120000-abcd-a.pdf'), 'chat-20261118120000-abcd-a.pdf');
  assert.notEqual(at.save(url('application/pdf', '%PDF', 'a.pdf'), 'chat-20261118120000-abcd-a.pdf'), 'chat-20261118120000-abcd-a.pdf');
  assert.notEqual(at.save(url('image/png', 'p'), 'chat-20261118120000-abce-a.pdf'), 'chat-20261118120000-abce-a.pdf');
});

test('other types are refused', () => {
  assert.throws(() => at.save(url('application/zip', 'PK', 'x.zip')), /images .*PDFs or text/);
  assert.throws(() => at.save('not a url'), /images .*PDFs or text/);
});
