// The user's step is one line of plain words: a command gets a Run button, the rest goes in More.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createBoard } from '../board.mjs';
import * as N from '../needs.mjs';

const CMD = 'Run xcrun notarytool store-credentials site --apple-id me, then tell Ann';
const rig = (t, tasks = [{ id: 't1', title: 'x', goal: 'g', owner: 'ops', status: 'doing' }]) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepline-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'G' }] }));
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks }));
  return createBoard(dir, () => {}, { whoIs: (w) => ({ owner: 'owner', remy: 'ops', ops: 'ops' })[String(w).toLowerCase()] || null });
};
const step = (b, list, act, rest) => b.taskOp({ op: list, id: 't1', act, ...rest });
const BAD = {
  'a command': [CMD, /command or code/], 'backticks': ['Run `make` in Terminal', /command or code/], 'a flag': ['Start the app with --debug on', /command or code/],
  'a setting': ['Set TOKEN=abc on the app', /command or code/], 'a path': ['Open ~/site/notes and read it', /command or code/], 'a file': ['Edit config.json on the server', /command or code/],
  'a link': ['Open https://example.com/consent and press Accept', /link/], 'a bare host': ['Open dash.cloudflare.com and delete the key', /link/],
  'a hash': ['Deploy 3fa91c07 to the old portal', /hash/], 'a long key': ['Paste ab12cd34ef56ab12cd34ef56 in the field', /hash/],
  '16 words': ['one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen', /16 words/], 'two lines': ['Open Stripe\nPress Save', /more than one line/],
};
for (const [name, [line, why]] of Object.entries(BAD)) test('refused, on both lists and by tag: ' + name, (t) => {
  const b = rig(t);
  for (const list of ['needs', 'after']) {
    assert.throws(() => step(b, list, 'add', { text: 'Owner: ' + line }), (e) => why.test(e.message) && /ask run/.test(e.message) && /More/.test(e.message));
    step(b, list, 'add', { text: 'Remy: ' + line });
    assert.throws(() => step(b, list, 'tag', { n: 1, who: 'Owner' }), why);
    assert.equal(b.tasks()[0][list][0].who, 'ops');
  }
});
for (const line of ['Sign in to Claude again, 2 minutes', 'Merge the Node.js update first', 'Check iOS 27.2 on your iPhone, 5 minutes', 'Stripe > Settings > Billing: turn on receipts', 'Sign in to the Apple notary tool (and/or Xcode)', 'Pay the $199 renewal - 3 minutes',
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'])
  test('accepted: ' + line, (t) => { const b = rig(t); step(b, 'needs', 'add', { text: 'Owner: ' + line }); assert.equal(b.tasks()[0].needs[0].t, line); });

const old = () => [
  { id: 't1', title: 'Ship', goal: 'g', owner: 'ops', status: 'waiting', needs: [{ t: CMD, who: 'owner', more: '1. Open Terminal', done: false }, { t: 'Turn on receipts', who: 'owner', done: false }, { t: 'npm run sync', who: 'ops', done: false }] },
  { id: 't2', title: 'Nobody', goal: 'g', status: 'waiting', after: [{ t: CMD, done: false }] },
  { id: 't3', title: 'Over', goal: 'g', owner: 'ops', status: 'done', needs: [{ t: CMD, who: 'owner', done: false }], after: [{ t: 'Open https://a.com', who: 'owner', done: false }, { t: CMD, who: 'owner', done: true }] },
];
test('an old rule-breaking step is out of Review and listed to its owner', (t) => {
  const b = rig(t, old()), l = N.needsList({ tasks: b.view() });
  assert.deepEqual(l.filter((n) => n.kind === 'step').map((n) => n.text), ['Turn on receipts']);
  assert.ok(!JSON.stringify(l).includes('xcrun'));
  const ops = N.rewriteBrief(b.view(), 'ops', false);
  assert.match(ops, /needs t1 edit 1/); assert.match(ops, /after t3 edit 1/); assert.match(ops, /ask run/);
  assert.doesNotMatch(ops, /t2|needs t1 edit [23]|needs t3|after t3 edit 2/);
  assert.match(N.rewriteBrief(b.view(), 'lead', true), /after t2 edit 1/);
  assert.equal(N.rewriteBrief(b.view(), 'ada', false), '');
});
test('the mark is only on what is read; edit clears it and keeps More, owner and place', (t) => {
  const b = rig(t, old());
  assert.match(b.view()[0].needs[0].rewrite, /command/); assert.equal(b.view()[0].needs[1].rewrite, undefined); assert.equal(b.view()[0].needs[2].rewrite, undefined);
  assert.throws(() => step(b, 'needs', 'edit', { n: 1, text: 'curl -s the page' }), /command/);
  assert.throws(() => step(b, 'needs', 'edit', { n: 9, text: 'x' }), /no need 9/); assert.throws(() => step(b, 'needs', 'edit', { n: 1, text: ' ' }), /edit 1/);
  step(b, 'needs', 'edit', { n: 1, text: 'Sign in to the Apple notary tool, 3 minutes' });
  assert.deepEqual(b.tasks()[0].needs[0], { t: 'Sign in to the Apple notary tool, 3 minutes', who: 'owner', more: '1. Open Terminal', done: false });
  assert.equal(b.view()[0].needs[0].rewrite, undefined);
  step(b, 'needs', 'edit', { n: 3, text: 'npm run sync --all' }); // a squiggle's own step may hold a command
  assert.ok(!JSON.stringify(b.tasks()).includes('rewrite'));
});
test('a task does not go to review with one', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'stepline-repo-')); t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  for (const a of [['init', '-q', '-b', 'main'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'base'], ['branch', 't1-x']]) execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' });
  const b = rig(t, old()); assert.throws(() => b.taskOp({ op: 'move', id: 't1', status: 'review', branch: `${repo}:t1-x` }), /needs step 1 on t1 is .*it holds a command/);
});
test('More for the user holds no blanks', (t) => {
  const b = rig(t); step(b, 'needs', 'add', { text: 'Owner: set the webhook' });
  assert.throws(() => step(b, 'needs', 'more', { n: 1, text: 'Paste <secret>' }), /<secret>/);
  step(b, 'needs', 'more', { n: 1, text: 'Open https://example.com and press Save' });
});
test('the prompt says so', () => assert.match(fs.readFileSync(new URL('../prompts/squiggle.md', import.meta.url), 'utf8'), /15 plain words at most/));
