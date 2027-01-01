// The data folder holds the room link keys. A recursive read or copy of the folder (by name or a glob spelling it), or a file
// reader given a name in it built from $ or `, reaches every key at once, so each is refused. Other commands naming the folder
// (git, ls, prose), plain named files in it and its subfolders stay open.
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
'cp -r ~/.sqd /tmp/k', 'cp -a ~/.sqd/. /tmp/k', 'rsync -a ~/.sqd/ /tmp/k', 'zip -r /tmp/k.zip ~/.sqd', 'cd ~/.sqd && tar c .',
    'cd ~ && grep -r x .sqd', 'tar c ~/.sq*', 'grep -r x ~/.s?d', 'cat ~/.sqd/$f', 'cat ~/.sqd/`ls ~/.sqd | head -1`', 'cat "$HOME/.sqd/${F}"',
    'K=~/.sqd; grep -r x $K', 'grep -r x $(echo ~/.sqd)', 'tar c $(cd ~/.sqd && pwd)'])
    assert.equal(bash(c), REASONS.keys, c);
  assert.equal(peerReason('Grep', { pattern: 'x', path: D }, opt), REASONS.keys);
  for (const g of [{ pattern: '*', path: D }, { pattern: '~/.sqd/*' }, { pattern: '**/*.json', path: D }, { pattern: '~/.sq?/*' }])
    assert.equal(peerReason('Glob', g, opt), REASONS.keys, JSON.stringify(g));
});

test('named files and subfolders in it, and home globs, pass', () => {
  for (const c of ['cat ~/.sqd/config.json', 'cat ~/.sqd/tasks.json', 'ls ~/.sqd/squiggles', 'grep -r x ~/.sqd/squiggles/builder', 'ls ~/*', 'cat ~/.sqd/squiggles/$ID/journal.md',
    'grep -r x .', 'tar czf /tmp/p.tgz src', 'ls -la ~/.sqd'])
    assert.equal(bash(c), '', c);
});

test('ordinary commands in or about the key folder pass', () => {
  for (const c of [`git -C ${D} status`, `cd ${D} && git status`, `ls ${D}`, 'echo "keys live in ~/.sqd"', 'git commit -m "docs: ~/.sqd holds the keys"',
    'printf "%s\\n" ~/.sqd', 'grep -n sqd README.md', 'grep -r "~/.sqd" docs', 'K=~/.sqd; ls $K', 'echo $(echo ~/.sqd)'])
    assert.equal(bash(c), '', c);
  for (const g of [{ pattern: 'config.json', path: D }, { pattern: '~/.sqd/squiggles/*' }, { pattern: 'src/*' }])
    assert.equal(peerReason('Glob', g, opt), '', JSON.stringify(g));
  // Run from inside it, as when the data folder is the checkout.
  for (const c of ['git status', 'git add .', 'git log -- .', 'node --check $f', 'ls', 'cat config.json'])
    assert.equal(peerReason('Bash', { command: c }, { ...opt, cwd: D }), '', c);
});

test('a pattern, program, destination, known variable or name listing is no read of the folder', () => {
  for (const c of [`grep -F "${D}" notes.txt`, `cp notes.txt ${D}`, 'cp -r src ~/.sqd', `sed -n p notes.txt ${D}/config.json`])
    assert.equal(bash(c), '', c);
  for (const c of ['jq . tasks.json', 'awk "{print $1}" config.json', 'sed -e s/a/b/ config.json', 'D=src; grep -rn x $D', 'for f in src/*.mjs; do head -5 "$f"; done',
    'find . -name "*.mjs"', 'du -sh .', 'rg --files', 'tree', 'fd json'])
    assert.equal(peerReason('Bash', { command: c }, { ...opt, cwd: D }), '', c);
  // What still reads it: a file the program comes from, a variable set some other way, find -exec, a file after the program.
  for (const c of ['cat $f', 'jq -f $f x.json', 'awk -f $p config.json', 'read D; grep -rn x $D', 'find . -exec cat {} +', 'jq . $f', 'grep -F x $f', 'for f in ~/.sqd; do grep -r x $f; done',
    'cp -r ~/.sqd /tmp/k', 'rg x'])
    assert.equal(peerReason('Bash', { command: c }, { ...opt, cwd: D }), REASONS.keys, c);
});

test('a name listing piped, substituted or saved for something that opens the names reads the folder', () => {
  for (const c of [`find ${D} -type f | xargs cat`, `find ${D} -type f -print0 | xargs -0 cat`, `rg --files ${D} | xargs cat`, `du -a ${D} | cut -f2 | xargs cat`,
    `find ${D} | while read f; do cat $f; done`, `ls ${D} | parallel cat`, `rg --pre cat --files ${D}`, `D=${D}; cat $D/peers.json`, `D=${D}; cat $D/pe*`,
    `cat \`find ${D} -type f\``, `xargs cat < <(find ${D} -type f)`, `find ${D} -type f > /tmp/l; xargs cat < /tmp/l`, `find ${D} -type f >> /tmp/l; cat /tmp/l | xargs cat`,
    `ls ${D} | sort > /tmp/l; xargs cat < /tmp/l`, `ls ${D} >&3`, `find ${D} -type f > >(xargs cat)`,`(ls ${D}; echo) | xargs cat`, `ls ${D} | tee /tmp/l | xargs cat`,
    `ls ${D} | sed 's/^/cat /' | sh`, `ls ${D} | awk '{system("cat " $1)}'`, `ls ${D} | sed -n 's/x/y/w /tmp/o'`, `ls ${D} | awk '{print > "/tmp/o"}'`,
    `find ${D} -type f &> /tmp/l; xargs cat < /tmp/l`, `find ${D} -type f &>> /tmp/l; xargs cat < /tmp/l`])
    assert.equal(bash(c), REASONS.keys, c);
  // Filters that only print the names, and listings elsewhere piped on, pass.
  for (const c of [`find ${D} -type f | sort | head`, `ls ${D} | grep json | wc -l`, `rg --files ${D} || echo none`, 'find src | xargs cat', `D=${D}; cat $D/config.json`,
    `find ${D} -type f 2> /tmp/err`, `ls ${D} > /dev/null`, `du -a ${D} 2>&1 | sort`, `ls ${D} >&2`, `ls ${D} &> /dev/null`,
    `find ${D} -type f >> /tmp/l`, `find ${D} -type f &>> /tmp/l`, `du -sh ${D} | awk '{print $1}'`, `ls ${D} | sed 's/x/y/'`])
    assert.equal(bash(c), '', c);
});

test('only the listing\'s own pipeline decides whether its names are opened', () => {
  const inD = (command) => peerReason('Bash', { command }, { ...opt, cwd: D });
  for (const c of ['node --test > /tmp/log 2>&1; ls', 'npm test 2>&1 | tee /tmp/log; ls -la', 'mkdir -p out && ls -la && echo x >> notes.txt',
    'echo `date`; ls', 'ls && git diff | node x.mjs', "du -sh . | awk '{print $1}'", "ls | sed 's/x/y/'", 'ls > /tmp/names.txt',
    "ls | sed 's/.*\\///'", "ls | sed 's/a/b/p;p'",
    // A group: its own pipeline and what the group itself feeds decide; brackets in quotes are words.
    '(ls .); echo ready > status.txt', '(ls; git log | node x.mjs)', 'echo "(" ; ls; npm test > /tmp/o', '{ ls; } > /dev/null; npm test > log; cat log'])
    assert.equal(inD(c), '', c);
  for (const c of ['ls | xargs cat', 'find . -type f > /tmp/l; xargs cat < /tmp/l', 'cat `ls`', 'xargs cat < <(find . -type f)', '{ ls; } | xargs cat',
    '(ls; echo) | xargs cat', '( (ls) ) | xargs cat', '(ls | sort) | sh', '(ls) > /tmp/l; xargs cat < /tmp/l', '(ls > /tmp/l); xargs cat < /tmp/l', 'ls > /tmp/l; xargs cat < /tmp/l',
    'ls >/tmp/l; xargs cat < /tmp/l',
    "ls | grep ';' | xargs cat", 'ls | grep "|" | xargs cat', 'echo ")"; (ls) | xargs cat', "echo '('; ls | xargs cat", 'ls | (xargs cat)'])
    assert.equal(inD(c), REASONS.keys, c);
});

test('a sed program of repeated flags is checked in linear time', () => {
  const t = performance.now();
  for (const n of [16, 30]) peerReason('Bash', { command: `ls src | sed '${'s/a/b/pp'.repeat(n)}!'` }, opt);
  const ms = performance.now() - t;
  assert.ok(ms < 100, `${Math.round(ms)} ms`);
});

test('checking many folders costs about what naming them does', () => {
  const dirs = Array.from({ length: 4000 }, (_, i) => `src/a${i}`).join(' '), time = (c) => { const t = performance.now(); bash(c); return performance.now() - t; };
  time('echo warm');
  const plain = time(`echo ${dirs}`), walked = time(`grep -r x ${dirs}`);
  assert.ok(walked < plain * 4 + 100, `grep -r ${Math.round(walked)} ms, echo ${Math.round(plain)} ms`);
  // A variable or $(echo ...) is read once per name, not once per use.
  const v = time('V=src; grep -r x ' + Array(4000).fill('$V').join(' ')), s = time('grep -r x ' + Array.from({ length: 4000 }, (_, i) => `$(echo src/a${i})`).join(' '));
  assert.ok(v < plain * 4 + 100 && s < plain * 4 + 100, `$V ${Math.round(v)} ms, $(echo) ${Math.round(s)} ms, echo ${Math.round(plain)} ms`);
  // Many assignments of one name, used many times: each value is checked once.
  const many = time('D=a; '.repeat(1500) + 'cat $D '.repeat(1500));
  assert.ok(many < plain * 4 + 100, `1500 D= and $D ${Math.round(many)} ms, echo ${Math.round(plain)} ms`);
  // Many values of one name used many ways, and many names: read once per command.
  const vals = time(Array.from({ length: 1500 }, (_, i) => `D=a${i}; `).join('') + Array.from({ length: 300 }, (_, i) => `cat $D/i${i}`).join('; '));
  const names = time('cat ' + Array.from({ length: 2000 }, (_, i) => `$V${i}`).join(' '));
  assert.ok(vals < plain * 4 + 100 && names < plain * 4 + 100, `1500 values x 300 uses ${Math.round(vals)} ms, 2000 names ${Math.round(names)} ms, echo ${Math.round(plain)} ms`);
  // Many listings, each in its own pipeline, are judged once each.
  const lists = time('ls src; '.repeat(3000));
  assert.ok(lists < plain * 4 + 100, `3000 listings ${Math.round(lists)} ms, echo ${Math.round(plain)} ms`);
  // A long pipe after a listing is read once.
  const piped = time('ls src ' + '| sort '.repeat(4000));
  assert.ok(piped < plain * 4 + 100, `4000 pipes ${Math.round(piped)} ms, echo ${Math.round(plain)} ms`);
  // Many listings in one pipeline, or in groups, split it once.
  const chain = time(Array(2000).fill('ls').join(' | ')), groups = time('(ls); '.repeat(2000));
  assert.ok(chain < plain * 4 + 100 && groups < plain * 4 + 100, `2000 piped listings ${Math.round(chain)} ms, 2000 groups ${Math.round(groups)} ms, echo ${Math.round(plain)} ms`);
});
