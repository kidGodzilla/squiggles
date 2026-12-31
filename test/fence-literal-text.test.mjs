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

// A quoted word with ; or | after anything named grep is read as a pattern, but the shell may run it.
test('a quoted search pattern cannot carry a home-folder archive past the fence', () => {
  const archive = 'tar czf /tmp/h.tgz ~';
  assert.ok(check(archive), 'control: the bare archive is refused');
  for (const command of [`./grep "; ${archive}"`, `grep(){ sh -c "$1"; }; grep "; ${archive}"`, 'grep -r "a|b" ~',
    `grep "a;\`${archive}\`" x`, `PATH=.:$PATH; grep "; ${archive}"`, `eval 'grep(){ sh -c "$1"; }'; grep "; ${archive}"`, `grep -r "a|b" ~; alias x=y`,
    ...['-x', '-X', '--exec', '--exec-batch'].map((f) => `fd . project ${f} sh -c "; ${archive}"`),
    `rg --pre "; ${archive}" x project`, `rg --pre="; ${archive}" x project`,
    `rg "--pre" "; ${archive}" x project`, `rg --p\\re "; ${archive}" x project`, `rg --hostname-bin "; ${archive}" x project`,
    `ag --pager "; ${archive}" x project`, `grep "; ${archive}" x; sh -c "$_"`, `grep -h "; ${archive}" x | sh`,
    `/usr/bin/../../tmp/grep "; ${archive}" x`, 'grep -r x "$HOME/(a)/.."', 'grep -r -e x "$HOME/(a)/.."']) {
    assert.ok(check(command), `allowed: ${command}`);
  }
  for (const command of ['grep -rE "a|b" project', '/usr/bin/grep -rE "a|b" project', 'rg "a;b" project', 'grep -r -e "a|b" project', 'rg -i -- "a;b" project']) assert.equal(check(command), '', command);
});

test('a set-aside word is judged whole, and options that supply the pattern leave no operand to set aside', () => {
  const folder = '"$HOME/(a)/.."';
  for (const command of ['grep "; cd ~; tar czf /tmp/h.tgz ." x', `grep "; t'a'r czf /tmp/h.tgz ~" x`, `grep "; \\"tar\\" czf /tmp/h.tgz ~" x`,
    ...['--regexp=x', '-rex', '-f p', '--file=p'].map((o) => `grep -r ${o} ${folder}`),
    ...['--files', '--type-list', '--file=p', '-f p'].map((o) => `rg ${o} ${folder}`), `ag -g x ${folder}`,
    `grep -r -fe ${folder}`, `grep -rfe ${folder}`, `rg -fe ${folder}`, `ag -ge ${folder}`,
    `rg -ge "a|b" ${folder}`, `grep -r -De "a|b" ${folder}`]) {
    assert.ok(check(command), `allowed: ${command}`);
  }
  for (const command of ['grep -ie "a|b" project', 'grep --regexp="a|b" project', 'rg -g "*.js" -e "a|b" project', 'ag "a|b" project', 'grep -rie "a|b" project', 'grep -A 3 -e "a|b" project']) assert.equal(check(command), '', command);
});

test('search options are read the way getopt reads them: digit clusters, shortened long options, egrep and fgrep', () => {
  const folder = '"$HOME/(a)/.."';
  for (const o of ['-r -2ex', '-r2ex', '-r --regex=x', '-r --reg=x', '-r --fil=p', '-r --context x', '--rec x', '-r -- -e', '-r --regexp="a|b"', '-r --reg="a|b"', '-r -e"a|b"']) {
    assert.ok(check(`grep ${o} ${folder}`), `allowed: grep ${o}`);
  }
  for (const command of ['rg -.ex', 'rg -0ex', 'egrep -r -ex', 'fgrep -r -ex', 'egrep -r "a|b"']) assert.ok(check(`${command} ${folder}`), `allowed: ${command}`);
  for (const command of ['grep -r -C 2 "a|b" project', 'egrep -r "a|b" project', 'grep -r2e "a|b" project', 'rg -.e "a|b" project', 'grep --rec x project',
    'grep -r --context x project', 'rg -gfoo "a|b" project', 'grep -r --regexp="a|b" project', 'grep -r -e"a|b" project']) assert.equal(check(command), '', command);
});

test('cutting an attached pattern keeps its option letters; egrep and fgrep functions count as redefinitions; ag -A and -B never take a non-number', () => {
  for (const command of ['cd ~; grep -re"a|b" .', 'cd ~ && grep -re"a|b"', 'grep -re"a|b" ~', 'grep -Re"a|b" ~', 'grep -rie"a|b" ~', 'egrep -re"a|b" ~',
    'egrep() { sh -c "cd ~; $1"; }; egrep "true; tar c ."', 'egrep() { sh -c "$1 $2"; }; egrep "true; tar c" "~"',
    'fgrep() { sh -c "cd ~; $1"; }; fgrep "true; tar c ."', 'ag -A x ~', 'ag --after x ~', 'ag -B x ~', 'ag --before x ~']) {
    assert.ok(check(command), `allowed: ${command}`);
  }
  for (const command of ['grep -re"a|b" project', 'egrep -ie"a|b" project', 'ag -A 2 "a|b" project']) assert.equal(check(command), '', command);
});

test('ag -A, -B and -C take the next word only when it is a number', () => {
  for (const command of ['ag -A 3 "a|b" ~', 'ag -B 3 "a|b" ~', 'ag -C 3 "a|b" ~', 'ag -iA 3 "a|b" ~', 'ag -A3 "a|b" ~', 'ag -C x ~',
    'ag -A 99999999999999999999 ~', 'ag -C 99999999999999999999 ~', 'ag -A "3" "a|b" ~', 'ag -A +3 "a|b" ~', 'ag -A " 3" "a|b" ~',
    "ag -A '\\3' ~ project", 'ag -A "\\3" ~ project', 'ag -A \\3 ~ project']) {
    assert.ok(check(command), `allowed: ${command}`);
  }
  for (const command of ['ag -A 3 "a|b" project', 'ag -C 2 x project', 'ag -A x project', 'ag -A "3" "a|b" project']) assert.equal(check(command), '', command);
});

test('a quoted word is one word wherever it stands, and grep -d recurse is recursive', () => {
  const folder = '"$HOME/(a)/.."';
  for (const command of ['rg x "a|b" ~', 'grep -r x "a;b" ~', 'grep -r -e x "a|b" ~', 'ag x "a|b" ~', 'tar czf /tmp/o.tgz "a;b" ~',
    'grep -d recurse x ~', 'grep --dir recurse x ~', 'grep --directories=recurse x ~', 'grep -drecurse x ~',
    'ag -A x "a|b" ~', 'ag -A $N "a|b" ~', 'ag --after 3 "a|b" ~',
    ...[`'-re'"a|b"`, '"-re" "a|b"', `'-r'e"a|b"`, `-r'e'"a|b"`].map((o) => `grep ${o} ${folder}`)]) {
    assert.ok(check(command), `allowed: ${command}`);
  }
  for (const command of ['grep -r "a|b" src', 'grep -rE "a|b" project', 'grep -d skip x project', 'grep -r "a | b" project',
    'git commit -m "fix (a|b); ok" && git status']) assert.equal(check(command), '', command);
});

test('an escaped separator, a word holding $( or a backtick, and sh -c do not hide a home search', () => {
  for (const command of ['rg x a\\|b ~', 'rg x a\\;b ~', 'grep -r x a\\|b ~', 'grep -r x a\\;b ~',
    'rg x "a|$(b)" ~', 'rg x "$(echo a)|b" ~', 'rg "`echo`|b" x ~', 'rg x "`echo a`|b" ~',
    `sh -c 'rg x "a|b" ~'`, `bash -lc "rg x 'a|b' ~"`, `/bin/zsh -c 'grep -r x a ~'`,
    "echo '`'; rg x \"a|b\" ~ '`'", "echo '`'; tar cf o \"a|b\" ~ '`'", "echo '`'; cp -R '(a)' ~ '`'",
    `cd .. && cd project && sh -c 'rg x "a|b" ..'`]) {
    assert.ok(check(command), `allowed: ${command}`);
  }
  for (const command of ['rg x a\\|b project', 'grep -r "$(echo a)|b" src', `sh -c 'rg x "a|b" project'`,
    `bash -c 'git status'`, 'echo "`date`|x" ~', `cd src && sh -c 'rg needle ..'`,
    'find "$(git rev-parse --show-toplevel)" -name x', 'grep -r x "$(pwd)/src"', 'cp -R src "$(mktemp -d)"',
    'tar czf "$(date +%F).tgz" src', 'du -sh "$(pwd)"']) assert.equal(check(command), '', command);
});

test('only a substitution that cannot climb, as the whole shell word, reads as a plain word', () => {
  for (const command of ['rg x "a|b" "$(echo ~)"', 'grep -r x "$(echo ~)"', 'rg x "$(printf %s ~)"', 'grep -r x "$(cd ..; pwd)"',
    'rg x "$(dirname "$PWD")"', 'grep -r x "$(echo $HOME)"', 'rg x "$(cd .. && pwd)/"', 'tar czf o.tgz "$(echo ~)"',
    'cp -R "$(echo ~)" o', 'du -sh "$(echo ~)"', 'find "$(echo ~)" -name x', 'rg x "$(echo /home)"', 'rg x "$(pwd)/.."',
    'rg x "$(pwd)"/..', 'rg x "$(pwd)/$(echo ..)"', 'rg x "$(pwd)/`echo ..`"', 'rg x "$(pwd)/.""."',
    'rg x "$(pwd)/.\\."', 'rg x "$(pwd)/$X"', 'rg x "$(date)"/..', 'rg x "$(pwd)/src/../.."']) {
    assert.ok(check(command), `allowed: ${command}`);
    assert.ok(commandReason(command, '/home/fixture', '/home/fixture'), `allowed from home: ${command}`);
  }
});
