// Text that can't run isn't refused: a doc comment on its way into a script file, the | in a quoted search pattern, an upload
// named in what a squiggle says or writes down. Beside each, the real thing it looks like stays refused.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commandReason, KEY_FILES, peerReason, readShell, REASONS, withoutDocs, withoutText, wholePatterns } from '../fence.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), H = `node ${ROOT}/bin/agents.mjs`;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'false-home-')));
after(() => fs.rmSync(home, { recursive: true, force: true }));
const DATA = path.join(home, 'data');
for (const d of ['admin/src', 'wt/a', 'Downloads', 'Documents', 'data']) fs.mkdirSync(path.join(home, d), { recursive: true });
const at = (cwd) => (c) => commandReason(c, cwd, home);
const inHome = at(home), inRepo = at(path.join(home, 'admin')), inRoot = at(ROOT);
const passes = (reason, list) => { for (const c of list) assert.equal(reason(c), '', c); };
const refused = (reason, list, why) => { for (const c of list) { const r = reason(c); assert.ok(why ? r === why : r, `allowed: ${c}`); } };

const DOC = '/** Stored policy or null, never cached. */\nconst a = 1;\n/**\n * Two lines.\n */\nconst b = 2;';

test('a doc comment going into a script file, node or python passes', () => {
  passes(inRepo, [`cat > src/a.js <<'EOF'\n${DOC}\nEOF`, `cat > src/a.test.mjs <<"EOF"\n${DOC}\nEOF\nnode --test src/a.test.mjs`, `cat >> src/a.ts <<-'EOF'\n\t${DOC}\n\tEOF`,
    `python3 - <<'EOF'\ns = s.replace('''x''',\n'''/** Stored policy. */\nx''')\nEOF`, `node - <<'EOF'\n${DOC}\nEOF`, `mkdir -p src && cat > src/a.css <<'EOF'\n${DOC}\nEOF`]);
});

test('the same opener as a path stays refused', () => {
  refused(inRepo, ['ls /**', 'cat /** ', 'grep x /** y */', `cat > a.sh <<'EOF'\ncat /** x */\nEOF`, `cat > a.sh <<'EOF'\n${DOC}\nEOF`, `bash <<'EOF'\n${DOC}\nEOF`, `cat > a.js <<'EOF' | sh\n${DOC}\nEOF`,
    `cat <<'EOF' | sh\n${DOC}\nEOF`, `sh -c 'cat \\\n/** x */'`, `cat > a.js <<EOF\n${DOC}\nEOF`, `cat > a.js <<'EOF'\n${DOC}\nEOF\nls /**`, `cat > a.js <<'EOF'\nexecSync('cat /** x */')\nEOF`,
    `cat > a.js <<'EOF'\nexecSync(\`cat \\\n/** x */\`)\nEOF`, `cat > a.js <<'EOF'\n${DOC}\n`, `cat > a.js <<'EOF'\n${DOC}\nreadFileSync('${home}/Downloads/x')\nEOF`, `cat > a.js <<'EOF'\n/** \nEOF`]);
});

test('a lone * in code is no glob over the key files; a name, or a * a shell reads, stays refused', () => {
  const keys = (command) => peerReason('Bash', { command }, { cwd: DATA, root: DATA, home, self: 'builder' });
  const js = `${DOC}\nconst ms = days * DAY;`, file = `cat > /tmp/a.js <<'EOF'\n${js}\nEOF`;
  passes(keys, [file, `python3 - <<'EOF'\nx = 2 * y\nEOF`, `node - <<'EOF'\n${js}\nEOF`]);
  refused(keys, ['cat *', 'cat * x', `${file}\ncat *`, `cat * x\n${file}`, `cat > /tmp/a.sh <<'EOF'\ncat * x\nEOF`, `bash <<'EOF'\ncat * x\nEOF`, `cat > /tmp/a.js <<EOF\n$(cat * x)\nEOF`,
    `cat > /tmp/a.js <<'EOF' | sh\ncat * x\nEOF`, "node - <<'EOF'\nexecSync(`cat * x`)\nEOF", "node - <<'EOF'\nexecSync(`cat \\\n * x`)\nEOF", "node - <<'EOF'\nexecSync(`\ncat * x\n`)\nEOF",
    ...KEY_FILES.flatMap((f) => [`cat ${f}`, `node - <<'EOF'\n${js}\nreadFileSync('${f}')\nEOF`, `cat > /tmp/a.js <<'EOF'\n${js}\nreadFileSync('${DATA}/${f}')\nEOF`])], REASONS.keys);
});

test('a quoted search pattern with a | searches the folders named after it', () => {
  passes(inHome, ['grep -rnE "a|b" admin', "grep -rE 'a|b' admin wt/a | head -5", 'cd ~ && grep -rlE "(a|b);" admin/src 2>/dev/null', 'rg "a|b" admin', 'for d in x; do grep -rE "a|b" admin; done', 'grep -rE "a|b" --include="*.js" admin']);
});

test('a search of the whole home folder stays refused', () => {
  refused(inHome, ['grep -rE "a|b"', 'grep -rE "a|b" .', 'grep -rE "a|b" ~', 'grep -rE "a|b" $HOME', 'grep -rE "a|b" admin ..', 'grep -rE "a|b" admin .', 'grep -rE "a|b" -A 3', 'grep -rE "a|b" --include "*.js"', 'grep -rE "a|b" > out', 'grep -rE "a|b" 2>/dev/null',
    'grep -rE "a|b" # admin', 'rg "a|b"', 'rg "a|b" ~', 'grep -rE "a|b" admin; grep -r x .', 'grep -rE "$(grep -r x .)|b" admin', 'sh -c \'grep -rE "a|b" .\'', 'find . -name "a|b"', 'grep -rE "a|b" admin/..']);
  refused(inHome, ['grep -rE "a|b" Downloads', 'grep -rE "a|Downloads/x" admin']);
});

const SAID = [`${H} suggest "The hook refuses git push in text" /tmp/x`, `A="${H}"\n$A task move t1 doing "ran git push by hand"`, `cd ${ROOT}\ncat >> squiggles/x/journal.md <<'EOF'\n- The hook refused \`git push\`.\nEOF`,
  `cd ${ROOT}; A="node bin/agents.mjs"\n$A suggest "git push: refused"\ncat >> squiggles/x/journal.md <<'EOF'\n- git push\nEOF\ngit status --short; $A tasks x | grep "t1"`,
  `cd ${ROOT} && printf '\\n- guard read git push in my note\\n' >> squiggles/x/journal.md && AGENTS_MINE=1 git commit -q -m j -- squiggles/x/journal.md`, `echo "- the path to git push" >> notes.txt`];

test('an upload named in a task note, a suggestion or a journal passes', () => passes(inRoot, SAID));

test("the harness's own push passes beside git and other commands", () => {
  passes(inRoot, [`git status --short\n${H} push ~/wt/a`, `T=/tmp/a; ls -d $T/x-* 2>/dev/null; git status --short\n${H} push /tmp/wt/a`, `try() { cp a b; echo "$1"; }\ntry x; git status\n${H} push /tmp/wt/a`]);
});

test('a real upload beside that text stays refused', () => {
  const up = ['git push', 'git -C x push origin main', "sh -c 'git push'", 'echo "git push" | sh', 'c=push; git $c', "alias g='git push'; g", 'git $(echo push)', "cat > up.sh <<'S'\ngit push\nS\nsh up.sh"];
  for (const s of [...SAID, `git status\n${H} push /tmp/wt/a`]) for (const u of up) refused(inRoot, [`${s}\n${u}`, `${u}\n${s}`], REASONS.push);
});

test('text that could still run stays refused', () => {
  const note = (f, after_ = '') => `cat > ${f} <<'EOF'\ngit push\nEOF\n${after_}`;
  refused(inRoot, [note('/tmp/up.md', 'sh /tmp/up.md'), note('/tmp/up.md', '. /tmp/up.md'), note('/tmp/up.md', 'cat /tmp/up.md > /tmp/a.sh'), note('/tmp/up.md', 'cat /tmp/*.md > /tmp/a.sh'), note('/tmp/up.md', 'cat /tmp/up.md | sh'), note('/tmp/up.md', 'cp /tmp/up.md /tmp/a.sh'),
    note('/tmp/up.md', 'sh < /tmp/*.md'), note('/tmp/up.md', 'chmod +x /tmp/*.md'), note('/tmp/up.md', 'x=$(cat /tmp/*.md)'), note('/tmp/up.md', 'git -c core.pager=sh log'), note('/tmp/up.md', 'git config include.path /tmp/x'), note('/tmp/up.sh'), note('/tmp/up.txt.sh'), note('/tmp/up'),
    "cat <<'EOF' > /tmp/up.md | sh\ngit push\nEOF", "cat > /tmp/up.md <<EOF\n$(git push)\nEOF", "cat <<'EOF' | sh\ngit push\nEOF",
    "printf 'git push' >> /tmp/up.md\nsh /tmp/up.md", "printf 'git push' >> /tmp/up.sh", "printf 'git push' > /tmp/up.md | sh", "printf \"$(git push)\" >> a.md", "printf 'x' >> a.md\nGIT_DIR=x git commit -m 'git push'",
    "printf 'source x' >> a.md; git push", "echo 'git push' >> a.md\n. a.md", "printf 'git push' >> a.md b.md"], REASONS.push);
  refused(inRoot, [`${H} suggest "$(git push)"`, `${H} suggest "\`git push\`"`, `${H} job "fix" --test "git push"`, `${H} ask run "git push" "why"`, `${H} suggest "git push"; $_`, `${H} suggest "git push"; sh -c "$_"`, `node /tmp/agents.mjs suggest "git push"`,
    `cd /tmp; node bin/agents.mjs suggest "git push"`, `A=sh\n$A -c "git push"`, `A="${H}"; A="sh -c"\n$A task "git push"`, `A="${H}"; read A\n$A task "git push"`, `node() { sh -c "$3"; }\n${H} suggest "git push"`, `alias node=sh\n${H} suggest "git push"`,
    `PATH=/tmp:$PATH\n${H} suggest "git push"`, `(${H} suggest "git push") | sh`, `${H} suggest "git push" > /tmp/a.sh`, `A="${H}"; for A in git; do $A push origin; done`, `A="${H}"; read A; git status; $A push origin`], REASONS.push);
});

test('anything unusual is left whole', () => {
  for (const c of ['echo `x`', "echo $'a'", 'diff <(a) <(b)', 'a=(b c)', 'echo "open', "cat <<'E'\nno end", 'case x in y) z;; esac', 'echo ${a:-b}', 'echo )', "cat <<'A' <<'B'\nA\nB", 'echo a\\\nb', "echo 'a' # it's"]) {
    assert.equal(readShell(c), null, c);
    for (const f of [withoutDocs, wholePatterns]) assert.equal(f(c, null), c);
    assert.equal(withoutText(c, null, ROOT), c);
  }
});

test('a long command stays quick', () => {
  for (const c of ["cat > a.js <<'E'\n/** a */\nE\n".repeat(2300), 'grep "a|b" x;'.repeat(5000), `A="${H}"\n${'$A suggest "git push"\n'.repeat(2500)}`, `cat > a.js <<'E'\n${'/** '.repeat(16000)}\nE`, `cat > a.js <<'E'\n${' '.repeat(60000)}\nE`,
    '$('.repeat(32000), '"$('.repeat(21000), '('.repeat(64000), "cat > a.md <<'E'\nE\n".repeat(3400), 'A=1;'.repeat(16000)]) {
    const t = performance.now(), r = readShell(c); withoutDocs(c, r); wholePatterns(c, r); withoutText(c, r, ROOT);
    assert.ok(performance.now() - t < 1000, `${c.slice(0, 30)} ${performance.now() - t}`);
  }
});

test('through the hook itself: exit 0 for the text, 2 for the real thing', () => {
  const run = (command, cwd) => spawnSync('sh', [path.join(ROOT, 'claude/guard.sh')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8', env: { ...process.env, HOME: home, SQUIGGLES_HOME: DATA, AGENTS_ID: 'builder' } });
  const doc = `cat > src/a.js <<'EOF'\n${DOC}\nEOF`;
  for (const [c, cwd] of [[doc, path.join(home, 'admin')], ['grep -rE "a|b" admin', home], [SAID[0], ROOT], [`git status\n${H} push /tmp/wt/a`, ROOT]]) { const r = run(c, cwd); assert.equal(r.status, 0, c + r.stderr); }
  for (const [c, cwd] of [[`${doc}\nls /**`, path.join(home, 'admin')], ['grep -rE "a|b" .', home], [`${SAID[0]}\ngit push`, ROOT]]) assert.equal(run(c, cwd).status, 2, c);
});
