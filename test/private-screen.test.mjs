// Screen captures can show private data: once private rules are on, non-Claude squiggles can't grab this Mac's windows
// or read runs/screens. Sharing a file or a page stays open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REASONS, privateReason, privateRules, savedRules } from '../fence.mjs';

const H = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ps-'))), P = REASONS.private, data = `${H}/data`;
fs.mkdirSync(`${data}/runs/screens`, { recursive: true });
test.after(() => fs.rmSync(H, { recursive: true, force: true }));
const save = (cfg) => fs.writeFileSync(`${data}/config.json`, JSON.stringify(cfg));
const bash = (command, rules) => privateReason('bash', { command }, H, H, rules);

test('no window captures once private rules are on', () => {
  const rules = privateRules({ privateDirs: ['team'] });
  for (const c of ['node bin/agents.mjs screen capture Safari', 'node $A screen window Google Chrome --as b', 'node bin/agents.mjs screen windows',
    'node bin/agents.mjs screen window Safari --live 2m', 'screencapture -x /tmp/a.png', 'open -W -a bin/ScreenReader.app --args capture Safari /tmp/a.png',
    'sh -c "node bin/agents.mjs screen capture Notes"']) assert.equal(bash(c, rules), P, c);
  for (const c of ['node bin/agents.mjs screen diff 12', 'node bin/agents.mjs screen url http://localhost:5173', 'node bin/agents.mjs screen off',
    'node bin/agents.mjs screen file shots/a.png --as b']) assert.equal(bash(c, rules), '', c);
  assert.equal(bash('screencapture -x a.png', privateRules({ privateTools: ['helpdesk'] })), P);
  assert.equal(bash('screencapture -x a.png', privateRules({})), '');
});

test('runs/screens is private once a folder or machine is', () => {
  const shot = `${data}/runs/screens/annotated-1.png`;
  save({ privateDirs: ['team'] });
  assert.equal(privateReason('Read', { file_path: shot }, H, H, savedRules(data)), P);
  assert.equal(privateReason('bash', { command: `ls ${data}/runs/screens` }, H, H, savedRules(data)), P);
  save({ privateRemote: true });
  assert.equal(privateReason('Read', { file_path: shot }, H, H, savedRules(data)), P);
  save({ privateTools: ['helpdesk'] });
  assert.equal(privateReason('Read', { file_path: shot }, H, H, savedRules(data)), '');
  save({});
  assert.equal(privateReason('Read', { file_path: shot }, H, H, savedRules(data)), '');
});

test('the screen helper by glob, in any case', () => {
  const rules = privateRules({ privateDirs: ['team'] });
  for (const c of ['open -a bin/Scr*Reader.app --args capture Safari', 'open -a "$(ls -d bin/S*.app)" --args capture Safari', 'open -a bin/s?reen*.app',
    'ls bin/*Reader.app', '/usr/sbin/screencap* -x a.png', 'open -a bin/Screen[R]eader.app']) assert.equal(bash(c, rules), P, c);
  for (const c of ['ls bin/*.swift', 'ls test/*.mjs', 'node --test test/*.test.mjs', 'ls bin/Cal*.app', 'cat test/*', 'ls bin/*']) assert.equal(bash(c, rules), '', c);
});
