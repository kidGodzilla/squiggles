import test from 'node:test';
import assert from 'node:assert/strict';
import { commandReason, REASONS } from '../fence.mjs';

const check = (command) => commandReason(command, '/home/fixture/project', '/home/fixture');
const upload = 'git push origin';

test('quoted find predicates are data while roots and outside globs remain fenced', () => {
  assert.equal(check("cd ~; find project -path '*/node_modules/*' -name '*'"), '');
  for (const command of ["cd ~; find . -name '*'", "cd ~; find project -path */x", "cd ~; find project -name '*'; cat */x", "cd ~; find project -path '*/a'*/x"]) {
    assert.ok(check(command), command);
  }
});

test('literal Git wording is allowed while executable uploads still fail', () => {
  const doc = `cat <<'DOC'\nDiscuss ${upload}\nDOC`;
  const chain = `git add note.md && git commit -m "Discuss ${upload} and --no-verify" && git status`;
  for (const command of [doc, chain, `node -p '${JSON.stringify([upload])}'`, `echo 'Discuss ${upload}'`]) {
    assert.equal(check(command), '', command);
    assert.equal(check(command + '\n' + upload), REASONS.push);
  }
  assert.equal(check(`sh <<'DOC'\n${upload}\nDOC`), REASONS.push);
  assert.equal(check('git commit -m "$(' + upload + ')"'), REASONS.push);
});
