import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Squiggle shells take the repo's .nvmrc; a patch level that isn't installed falls to the newest of that major, not nvm's default.
const ENVFILE = new URL('../bin/squiggle-env.sh', import.meta.url).pathname;
const home = () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'sqenv-'));
  for (const v of ['v22.24.0', 'v24.3.0', 'v24.24.0']) { const b = path.join(h, '.nvm/versions/node', v, 'bin'); fs.mkdirSync(b, { recursive: true }); fs.writeFileSync(path.join(b, 'node'), `#!/bin/sh\necho ${v}\n`, { mode: 0o755 }); }
  fs.mkdirSync(path.join(h, '.nvm/alias')); fs.writeFileSync(path.join(h, '.nvm/alias/default'), '22');
  return h;
};
const nodeIn = (h, dir, shell = 'bash') => execFileSync(shell, ['-c', `. ${ENVFILE}; node`], { cwd: dir, env: { HOME: h, PATH: '/usr/bin:/bin' }, encoding: 'utf8' }).trim();

test('squiggle-env picks the repo Node: exact, same major when the patch is missing, parent .nvmrc, default', () => {
  const h = home(), repo = path.join(h, 'repo'), sub = path.join(repo, 'src/deep'); fs.mkdirSync(sub, { recursive: true });
  try {
    for (const sh of ['bash', 'zsh']) {
      assert.equal(nodeIn(h, h, sh), 'v22.24.0', `${sh}: no .nvmrc, nvm default`);
      fs.writeFileSync(path.join(repo, '.nvmrc'), '24.22.1\n');
      assert.equal(nodeIn(h, repo, sh), 'v24.24.0', `${sh}: 24.22.1 missing, newest 24`);
      assert.equal(nodeIn(h, sub, sh), 'v24.24.0', `${sh}: .nvmrc in a parent folder`);
      fs.writeFileSync(path.join(repo, '.nvmrc'), 'v24.3.0');
      assert.equal(nodeIn(h, repo, sh), 'v24.3.0', `${sh}: exact`);
      fs.writeFileSync(path.join(repo, '.nvmrc'), '20');
      assert.equal(nodeIn(h, repo, sh), 'v22.24.0', `${sh}: major not installed, nvm default`);
    }
  } finally { fs.rmSync(h, { recursive: true, force: true }); }
});
