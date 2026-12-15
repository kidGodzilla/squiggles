// A JavaScript array call (out.push(x)) beside git text and a $ isn't an upload. Every real upload form stays refused,
// on its own and in the same command as that JavaScript.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commandReason, REASONS, withoutArrayCalls } from '../fence.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'array-home-')), repo = fs.mkdtempSync(path.join(os.tmpdir(), 'array-repo-'));
after(() => { for (const d of [home, repo]) fs.rmSync(d, { recursive: true, force: true }); });
execFileSync('git', ['-C', repo, 'init', '-q']);
for (const [k, v] of [['p', 'push'], ['q', 'p'], ['r', '!git push origin']]) execFileSync('git', ['-C', repo, 'config', `alias.${k}`, v]);
const reason = (c) => commandReason(c, repo, home);
const JS = "const out = [];\nout.push(execSync(`git show ${ref}:a.html`));\nrows[0].push(1); f(x)?.push(2);";
const write = `cat > /tmp/x/run.mjs <<'E'\n${JS}\nE`;

const UPLOADS = {
  plain: ['git push', 'git push origin main', 'git push -f', '(git push)', 'cd x && git push', 'git status; git push', 'git send-pack origin main', 'git subtree push --prefix x origin main', 'git lfs push origin main', '/usr/bin/git push'],
  'flags before the verb': ['git --no-pager push', 'git -c core.sshCommand=ssh push', 'git -c "user.name=A B" push', 'git --git-dir .git push', 'git --git-dir=.git --work-tree=. push', 'git -P -c a=b push origin'],
  'git -C': ['git -C ~/app push', 'git -C "a b" push', 'git -C a -C b push', 'git -C $(pwd -P) push', 'git -C a -c k=v push dokku@host:app main'],
  'env prefixes': ['GIT_SSH_COMMAND=ssh git push', 'A=1 B="2 3" git push', 'env A=1 git push', 'env -i git push', 'env -C x git push', 'sudo git push', 'nohup git push &', 'command git push', 'time git push'],
  'sh -c': ["sh -c 'git push'", 'bash -lc "git push origin main"', "zsh -c 'cd x && git -C \"a b\" push'", "env A=1 sh -c 'git push'", 'eval "git push"', "bash -c \"sh -c 'git push'\"", "bash <<< 'git push'", "bash <<'S'\ngit push\nS"],
  scripts: ["cat > up.sh <<'S'\n#!/bin/sh\ngit push\nS\nsh up.sh", "printf 'git push' > up.sh; sh up.sh", "echo 'git push' | sh", "cat > up.mjs <<'S'\nexecSync('git push origin main');\nS\nnode up.mjs", "node -e \"require('child_process').execSync('git push')\"", "python3 -c \"import os; os.system('git push')\""],
  aliases: ['git p', 'git q origin', 'git r', 'git -c alias.z=push z', 'git config alias.z push; git z', "git config alias.z '!git push'", 'alias g=git; g push', "alias g='git -C /tmp'; g push", String.raw`printf '[alias]\n z = push\n' >> .git/config; git z`],
  indirect: ['c=push; git $c', 'git $(echo push)', 'git pu`echo sh`', '$(which git) push', 'f() { git "$@"; }; f push', 'echo push | xargs git', "git pu'sh'", 'git pu\\sh', 'git \\\npush'],
};
for (const [form, list] of Object.entries(UPLOADS)) test(`still refused: ${form}`, () => {
  for (const c of list) {
    assert.equal(reason(c), REASONS.push, c);
    assert.equal(reason(`${write}\n${c}`), REASONS.push, `after a script: ${c}`);
    assert.equal(reason(`${c}\n${write}`), REASONS.push, `before a script: ${c}`);
    assert.equal(reason(`node -e 'a.push(1)'; ${c}`), REASONS.push, `after node -e: ${c}`);
  }
});

test('a JavaScript array call passes', () => {
  for (const c of [write, `${write}\nnode /tmp/x/run.mjs; git show HEAD:a > "$S/a"`, `cat <<'E' > /tmp/x/run.js\n${JS}\nE`, `cat > "$S/page.html" <<'E'\n${JS}\nE`, "cat > x.mjs <<E\nout.push('$S', 1); // git\nE",
    `cat >> run.cjs <<-'E'\n${JS}\n\tE`, `node - <<'E'\n${JS}\nE`, `node --input-type=module <<'E'\n${JS}\nE`, "git log -1; node -e 'const a=[]; a.push(`${process.argv[1]}`)'",
    `${write}\n${write.replaceAll('run.mjs', 'two.mjs')}`])
    assert.equal(reason(c), '', c);
});

test('a git helper function, or a name that only contains the letters, does not stop it passing', () => {
  for (const js of ["const git = (...a) => execFileSync('git', a, { cwd: `${x}` });\nout.push(git('show', 'HEAD:a'));", "import { execSync } from 'child_process';\nout.push(execSync(`git show ${x}`));", "import { digits } from './digital.mjs';\nout.push(`git show ${x}`);"])
    assert.equal(reason(`cat > x.mjs <<'E'\n${js}\nE`), '', js);
});

test('only the array call is blanked, and only in JavaScript', () => {
  // The word anywhere else in the script is read as before.
  for (const js of ["a.push('push'); spawn('git', a, `${x}`)", "spawn('git', ['push', `${x}`])", "a.push(1); exec(`git push ${x}`)", "a.push('git push')"])
    assert.equal(reason(`cat > x.mjs <<'E'\n${js}\nE`), REASONS.push, js);
  // A git library's own call is an upload.
  for (const js of ["import g from 'simple-git'; await g().push('origin', `${b}`)", 'await git.push(`${b}`)', 'git(dir).push(`${b}`)', "const g = require('isomorphic-git'); g.push({ ref: `${b}` })",
    "import { repo } from './git.mjs'; repo.push(`${b}`)", "import { openRepository } from 'es-git'; const remote = r.getRemote('origin'); remote.push([`${b}`])", "const g = require('@npmcli/git'); g.push(`${b}`)",
    "const r = createRequire(x); const g = r('es-git'); g.push(`${b}`)", "const { repo } = await import('../lib/git.mjs'); repo.push(`${b}`)", "import { git as g } from './lib.mjs'; g.push(`${b}`)", "const { git: g } = require('./lib.cjs'); g.push(`${b}`)", "import {\n  git as g,\n} from './lib.mjs';\ng.push(`${b}`)",
    "git(path.join(a, f(b))).push(`${b}`)", "git(')').push(`${b}`)", "git.add('.').commit('x').push(`${b}`)", "git\n  .add('.')\n  ?.push(`${b}`)", "repoGit.add('.').push(`${b}`)", `git('${'x'.repeat(3000)}').push(\`\${b}\`)`])
    assert.equal(reason(`cat > x.mjs <<'E'\n// git\n${js}\nE`), REASONS.push, js);
  // An end word without quotes, or node -e "...": the shell runs $( ) and backticks in there, so it isn't only JavaScript.
  for (const c of ["cat > x.mjs <<E\n$(c='a.push()'; c=${c#a.}; g=git; $g ${c%??} origin main)\nE", "cat > x.mjs <<E\n`c='a.push()'; c=${c#a.}; g=git; $g ${c%??} origin main`\nE", ": > x.mjs <<E\n${c:=a.push()}\nE\nc=${c#a.}; git ${c%??}",
    "cat > x.mjs <<-E\n\t$(c='a.push()'; git ${c#a.})\n\tE", "node - <<E\n$(c='a.push()'; git ${c#a.})\nE", `cat > x.mjs <<E\n${JS}\nE`, 'node -e "$(c=\'a.push()\'; git ${c#a.})"', 'node -e "a.push(`git show $x`)"']) {
    assert.equal(withoutArrayCalls(c), c);
    assert.equal(reason(c), REASONS.push, c);
  }
  // Not a script file, piped or substituted on, or no end word: the text is left whole.
  for (const c of [`cat > x.sh <<'E'\n${JS}\nE`, `bash <<'E'\n${JS}\nE`, `cat <<'E' | sh\n${JS}\nE`, `c=$(cat <<'E'\n${JS}\nE\n)`, `cat > x.mjs <<'E' | sh\n${JS}\nE`, `cat > x.mjs <<'E'\n${JS}`, "c='x.push('; git status $c"]) {
    assert.equal(withoutArrayCalls(c), c);
    assert.equal(reason(c), REASONS.push, c);
  }
  assert.equal(withoutArrayCalls(write), write.replaceAll('.push(', '.add('));
});

test('a long command stays quick', () => {
  for (const c of ['cat > x.mjs <<E\n'.repeat(3500), 'node -a '.repeat(7000), `node${' '.repeat(60000)}`, 'git('.repeat(16000), 'git()'.repeat(13000), 'git.a'.repeat(13000), 'git() '.repeat(10000), `git${'.a'.repeat(30000)}`, 'import '.repeat(9000), 'from "'.repeat(10000), 'git ='.repeat(13000), `import${' '.repeat(60000)}`, 'git a'.repeat(13000),`git${' '.repeat(60000)}`, `cat > x.mjs <<E\n${'a.push('.repeat(8000)}\nE`, `cat > x.mjs <<E\n${'a  .push  ('.repeat(5000)}\nE`]) {
    const t = performance.now(); withoutArrayCalls(c);
    assert.ok(performance.now() - t < 500, c.slice(0, 20));
  }
});

test('through the hook itself: exit 2 for an upload, 0 for the script', () => {
  const run = (command) => spawnSync('sh', [fileURLToPath(new URL('../claude/guard.sh', import.meta.url))], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: repo }), encoding: 'utf8', env: { ...process.env, AGENTS_ID: 'ux' } });
  assert.equal(run(`${write}\ngit -C x push`).status, 2);
  const ok = run(write); assert.equal(ok.status, 0, ok.stderr);
});
