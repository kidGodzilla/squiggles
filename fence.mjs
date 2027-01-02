// The fence shared by pi/guard.ts, cursor/guard.mjs and codex/guard.mjs (claude uses --disallowedTools): Downloads, Desktop and Documents,
// ~/.ssh, and git push (squiggles commit; pushing is yours). Pi and Cursor have no approval step, so this is all that stops them.
// A rough fence, not a sandbox: shell commands are read as text, so a determined command can still get past it.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIRS = ['downloads', 'desktop', 'documents'];
// Home folders no squiggle or pre-check may Read, Edit or Write (claude --disallowedTools). Bash, Grep and Glob go through
// claude/guard.mjs; Read's hook checks peers only (peerReason), so this list is its home fence.
export const HOME_FENCE = ['Downloads', 'Desktop', 'Documents', '.ssh'].flatMap((d) => [`Read(~/${d}/**)`, `Edit(~/${d}/**)`, `Write(~/${d}/**)`]);
export const REASONS = { dirs: 'Downloads, Desktop and Documents are off limits', ssh: '~/.ssh is off limits', push: 'git push is off limits: push through the room (push <repo> [branch])',
  watches: 'watches.json is written only by the watch commands: reading it is fine',
  squiggle: 'squiggle.json is written only by the server: use bin/agents.mjs, or ask the lead. Reading it is fine',
  roomFile: 'room.json is written only by the server: set the passcode from the page. Reading it is fine',
  peer: "that squiggle's transcript, journal and private notes are closed to other squiggles: ask the lead",
  keys: 'the room link keys (peers.json, hub.json, machines.json) are read only by the server: with them a squiggle could call another room or the hub as anyone. Use bin/agents.mjs',
  secret: 'credentials stay off the screen',
  hooks: 'the pre-commit check stays on for squiggles: no --no-verify or -n, core.hooksPath or AGENTS_ID changes. Stage only your own hunks instead',
  tree: 'a recursive read or copy from home or above reaches Downloads, Desktop, Documents and ~/.ssh: name a folder inside home',
  room: "the room is your user's login: in their Chrome you would act as them. Use bin/agents.mjs",
  word: 'a word this long with braces in it is too big to check, so it is refused; put it in a file',
  long: 'a command over 64 KB is too big to check, so it is refused; put it in a script file',
  crash: 'guard could not read the tool call, so it is refused' };
export const REASON = REASONS.dirs;
// Past this a command is refused unread: every check stays bounded however the text is built.
const MAX_COMMAND = 64 * 1024;
// The main of every hook guard: exit 2 with a reason refuses. Codex runs the tool on any other exit, and on exit 2 with empty stderr.
export function hookMain(check, allow = '') {
  let r; try { r = check(JSON.parse(fs.readFileSync(0, 'utf8'))); } catch { r = REASONS.crash; }
  if (r) { process.stderr.write(r); process.exit(2); }
  if (allow) process.stdout.write(allow);
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Follows symlinks through the part of the path that exists, and compares without case (APFS ignores it by default).
// A prefix that resolves has parents that do, so the longest one is found by galloping then halving: walking up one folder at a time is quadratic in a long word.
// memo holds what one command's walk has resolved: a command of many words asks for home and each folder over and over.
let memo = null;
const real = (abs) => {
  if (memo?.has(abs)) return memo.get(abs);
  const segs = path.resolve(abs).split('/'), at = (k) => {
    const p = segs.slice(0, k).join('/') || '/', key = `\0${p}`;
    if (memo?.has(key)) return memo.get(key);
    let r = null;
    try { r = fs.realpathSync.native(p); } catch {}
    memo?.set(key, r);
    return r;
  };
  let lo = 1, hi = segs.length, base = '/';
  // The part that exists is usually a few folders: gallop up from the short end first, so no probe joins a long tail.
  for (let k = 2; k < hi; k *= 2) { const r = at(k); if (r === null) { hi = k - 1; break; } base = r; lo = k + 1; }
  while (lo <= hi) { const k = (lo + hi) >> 1, r = at(k); if (r === null) hi = k - 1; else { base = r; lo = k + 1; } }
  const r = path.join(base, segs.slice(hi).join('/'));
  memo?.set(abs, r);
  return r;
};
// A path as written and as it resolves, lower case: the fenced and .ssh checks of one word share it.
const both = (p, cwd, home) => {
  const key = `\x01${cwd}\0${home}\0${p}`; if (memo?.has(key)) return memo.get(key);
  const abs = path.resolve(cwd, String(p).replace(/^~(?=\/|$)/, home)), r = [abs.toLowerCase(), real(abs).toLowerCase()];
  memo?.set(key, r); return r;
};
const under = (names, p, cwd, home) => {
  const h = real(home).toLowerCase();
  return both(p, cwd, home).some((a) => names.some((d) => a === path.join(h, d) || a.startsWith(path.join(h, d) + '/')));
};
export const fencedPath = (p, cwd = process.cwd(), home = os.homedir()) => under(DIRS, p, cwd, home);
export const sshPath = (p, cwd = process.cwd(), home = os.homedir()) => under(['.ssh'], p, cwd, home);
// A shell glob: * ? [abc] [!a] [^a] {a,b}.
// Braces nest ({s{s,}h,x}); a ] first in a class is literal ([]s], [!]x]).
const topSplit = (s) => { const out = []; let d = 0, a = 0;
  for (let i = 0; i < s.length; i++) { if (s[i] === ',' && !d) { out.push(s.slice(a, i)); a = i + 1; } else if (s[i] === '{') d++; else if (s[i] === '}') d--; }
  out.push(s.slice(a));
  return out; };
// A glob is walked, never turned into a regex or a tree: repeated {*,*} backtracks for ever, and spelling out a long glob costs more
// than the check. The walk holds every place in t the glob can have reached and stops when none is left, so a long glob that can't
// match costs a few characters. Group ends and the next ] come from tables built once. Past 64 deep, or at a class no regex
// can read, it throws, and every caller reads a throw as a match. A bad class the walk never reaches can't match either.
const LINE_END = /[\n\r\u2028\u2029]/;
const globTables = (g) => {
  const close = new Int32Array(g.length).fill(-1), shut = new Int32Array(g.length + 4).fill(-1), open = [];
  for (let i = 0; i < g.length; i++) { if (g[i] === '{') open.push(i); else if (g[i] === '}' && open.length) close[open.pop()] = i; }
  for (let i = g.length - 1; i >= 0; i--) shut[i] = g[i] === ']' ? i : shut[i + 1];
  const t = { close, shut, units: new Map() };
  t.min = globMin(g, t, 0, g.length, 0);
  return t;
};
// The fewest characters the glob can match, read the way globWalk reads it: a target shorter than that can't match, so the
// walk is skipped. Fenced folder names are short, and a long word of *{a,b} cost 50 ms walking each one. A lower bound
// only: past 64 deep it says 0 and the walk throws as before.
const globMin = (g, { close, shut }, a, b, depth) => {
  if (depth > 64) return 0;
  let n = 0;
  for (let i = a; i < b; i++) {
    const ch = g[i], neg = ch === '[' && i + 1 < b && /[!^]/.test(g[i + 1]), c = ch === '[' ? shut[i + (neg ? 3 : 2)] : -1, j = c >= b ? -1 : ch === '{' ? close[i] : c;
    if (ch === '*') continue;
    if (ch === '[' && j > 0) { n++; i = j; }
    else if (ch === '{' && j > 0) {
      let s = i + 1, m = Infinity;
      const alt = (e) => { m = Math.min(m, globMin(g, { close, shut }, s, e, depth + 1)); s = e + 1; };
      for (let k = s; k < j; k++) { if (g[k] === ',') alt(k); else if (g[k] === '{' && close[k] > 0) k = close[k]; }
      alt(j); n += m; i = j;
    } else n++;
  }
  return n;
};
const globWalk = (g, { close, shut, units }, t, at, a, b, depth) => {
  if (depth > 64) throw new Error('glob nested too deep');
  const unit = (s) => { if (!units.has(s)) units.set(s, new RegExp(`^${s}$`, 'i')); return units.get(s); };
  const step = (re, out) => { for (const p of at) if (p < t.length && re.test(t[p])) out.add(p + 1); };
  for (let i = a; i < b && at.size; i++) {
    const ch = g[i], neg = ch === '[' && i + 1 < b && /[!^]/.test(g[i + 1]), c = ch === '[' ? shut[i + (neg ? 3 : 2)] : -1, j = c >= b ? -1 : ch === '{' ? close[i] : c, out = new Set();
    if (ch === '*') for (const p of at) { out.add(p); for (let q = p; q < t.length && !LINE_END.test(t[q]) && !out.has(q + 1); q++) out.add(q + 1); }
    else if (ch === '?') step(unit('.'), out);
    else if (ch === '[' && j > 0) { step(unit(`[${neg ? '^' : ''}${g.slice(i + (neg ? 2 : 1), j).replace(/[\\\]]/g, '\\$&')}]`), out); i = j; }
    else if (ch === '{' && j > 0) {
      let s = i + 1;
      const alt = (e) => { for (const p of globWalk(g, { close, shut, units }, t, at, s, e, depth + 1)) out.add(p); s = e + 1; };
      for (let k = s; k < j; k++) { if (g[k] === ',') alt(k); else if (g[k] === '{' && close[k] > 0) k = close[k]; }
      alt(j); i = j;
    } else step(unit(ch.replace(/[.+^$(){}|[\]\\]/g, '\\$&')), out);
    at = out;
  }
  return at;
};
// Tables are kept per glob: reach tests a path's segments against each fenced folder in turn, so keeping only the last
// one rebuilt them for every segment of every folder. Cleared past 256 so a long command can't grow it.
const TABLES = new Map();
const globRe = (g) => {
  let tables = TABLES.get(g);
  if (!tables) { if (TABLES.size >= 256) TABLES.clear(); TABLES.set(g, (tables = globTables(g))); }
  return { test: (t) => t.length >= tables.min && globWalk(g, tables, t, new Set([0]), 0, g.length, 0).has(t.length) };
};
// Past this size a word with a brace in it is refused unread: no real command needs one, and spelling it out costs seconds.
const WORD_MAX = 65536;
const bigBrace = (cmd) => { let n = 0; for (const w of String(cmd).replace(/\\\n/g, '').split(/[\s;|&()<>`]+/)) if (w.length > 1024 && /[{}]/.test(w) && (n += w.length) > WORD_MAX) return true; return false; };
const globHits = (seg, names = DIRS) => /[*?[{]/.test(seg) && names.some((d) => { try { return globRe(seg).test(d); } catch { return true; } });
const homeRef = (home) => new RegExp(`(?:~|\\$HOME|\\$\\{HOME\\}|${esc(home)})["']?/["']?([^/\\s"';|&)]*)`, 'gi');
// Any text (file contents too): a folder reached from home, in any case or by glob (~/downloads, "$HOME"/Desktop, ~/Down*).
export function mentionsHome(text, home = os.homedir(), names = DIRS) {
  for (const m of String(text).matchAll(homeRef(home))) if (names.includes(m[1].toLowerCase()) || globHits(m[1], names)) return true;
  return false;
}
export const mentionsSsh = (text, home = os.homedir()) => mentionsHome(text, home, ['.ssh']);
// Shell commands are matched after dropping quotes and backslashes (~/Down"loads", D\ocuments), and a bare cd
// (or cd ~, cd $HOME) counts as running from home.
const unquote = (cmd) => String(cmd).replace(/\\\n/g, '').replace(/["'\\]/g, '');
// The folders a command may run in: cwd, then each cd or pushd target (also builtin cd, command cd, env -C), followed
// from the last (cd .., pushd ~ >/dev/null). A target it can't read (cd -, cd $DIR, cd ~someone) counts as home.
const CD = /(?:^|[;&|(`\n]|\$\()\s*(?:(?:builtin|command)\s+)?(?:cd|pushd)\b(?:[ \t]+([^\s;&|)<>`]+))?|\benv\b[^;&|\n]*?(?:\s-C\s*|\s--chdir[=\s]+)([^\s;&|)<>`]+)/gi;
const homeArg = (home) => new RegExp(`^(~|\\$HOME|\\$\\{HOME\\}|${esc(home)})(?=/|$)`, 'i');
const homeWord = (w, home) => w.replace(/^~([\w.-]+)(?=\/|$)/, (_, u) => path.join(path.dirname(home), u)).replace(homeArg(home), home);
function places(cmd, cwd, home) {
  let cur = path.resolve(cwd); const out = [cur];
  for (const m of String(cmd).matchAll(CD)) {
    const a = m[1] ?? m[2], t = a ? a.replace(homeArg(home), home) : home;
    if (/^[-~]|\$/.test(t)) { out.push(home); continue; }
    out.push(cur = path.resolve(cur, t));
  }
  return out;
}
const startsHome = (cmd, cwd, home) => places(cmd, cwd, home).some((d) => d.toLowerCase() === home.toLowerCase());
// {a,b} spelled out, so a brace can hold the home path or a folder above it ({~,x}/.ssh, {/home/me,/x}/Downloads).
// {} and {x} stay literal, as in the shell. Capped: past the cap a word keeps its braces and globRe reads them.
// Depth capped too: thousands of groups overflowed the stack.
// The leftmost { that closes with a comma of its own, in one pass: asking of each { in turn was quadratic on nested groups.
const firstGroup = (w) => {
  const open = [], comma = []; let first = -1, end = -1;
  for (let i = w.indexOf('{'); i >= 0 && i < w.length; i++) {
    if (w[i] === '{') { open.push(i); comma.push(false); } else if (!open.length) continue;
    else if (w[i] === ',') comma[comma.length - 1] = true;
    else if (w[i] === '}') {
      const o = open.pop();
      if (comma.pop() && (first < 0 || o < first)) { first = o; end = i; }
      if (!open.length && first >= 0) break;
    }
  }
  return [first, end];
};
const braces = (w, n = 64, depth = 0) => {
  if (depth >= n) return [w];
  const [i, j] = firstGroup(w);
  if (i < 0) return [w];
  const out = [];
  for (const a of topSplit(w.slice(i + 1, j))) for (const x of braces(w.slice(0, i) + a + w.slice(j + 1), n, depth + 1)) { out.push(x); if (out.length >= n) return out; }
  return out;
};
// Glob segments against a path's segments; ** spans any number. Reaching the end of the path means the glob gets to it or inside.
const segsMatch = (g, t) => {
  if (!t.length) return true;
  if (!g.length) return false;
  if (g[0] === '**') return segsMatch(g.slice(1), t) || segsMatch(g, t.slice(1));
  let ok; try { ok = globRe(g[0]).test(t[0]); } catch { ok = true; }
  return ok && segsMatch(g.slice(1), t.slice(1));
};
const FENCES = [['dirs', DIRS], ['ssh', ['.ssh']]];
// A glob met at home or above it, matched against every fenced folder (ls ~/D*, ls /home/*/.ssh, ls /h*/m*/Downloads).
const globReason = (cur, g, home) => {
  for (const h of new Set([home, real(home)].map((x) => x.toLowerCase()))) for (const c of new Set([cur, real(cur)])) {
    if (!aboveHome(c, h)) continue;
    const base = h.slice(c.replace(/\/$/, '').length).split('/').filter(Boolean);
    for (const [why, dirs] of FENCES) if (dirs.some((d) => segsMatch(g, [...base, d]))) return REASONS[why];
  }
  return '';
};
// A word walked as a path from dir, braces spelled out. Once a glob segment appears, the rest is matched against the fenced
// folders; a .. after it cancels the segment before it (/tmp/*/../../home/m*/.ssh).
const wordReason = (w, dir, home) => {
  for (const x of braces(w)) {
    const segs = homeWord(x, home).split('/'), g = [], lit = path.resolve(segs[0] === '' ? '/' : dir).split('/').filter(Boolean);
    for (const seg of segs) {
      if (!seg || seg === '.') continue;
      if (seg === '..') { if (g.length) g.pop(); else lit.pop(); }
      else if (g.length || /[*?[{]/.test(seg)) g.push(seg);
      else lit.push(seg);
    }
    const cur = `/${lit.join('/')}`;
    // Literal segments may already be inside a fenced folder before the glob ({~/.ssh,/x}/*).
    const r = pathReason(cur, cur, home) || (g.length ? globReason(cur, g, home) : '');
    if (r) return r;
  }
  return '';
};
// Each word (Desktop, ../.ssh/config, ../D*) resolved from each folder the command may run in.
function relReason(cmd, cwd, home) {
  const h = home.toLowerCase(), depth = h.split('/').length, words = new Set(cmd.split(/[\s;|&()<>=`]+/).filter(Boolean));
  memo = new Map();
  try {
    for (const d of places(cmd, cwd, home)) for (const w of words) {
      const r = wordReason(w, d, home); if (r) return r;
      const abs = path.resolve(d, w.replace(homeArg(home), home)), parts = abs.split('/');
      if (fencedPath(abs, d, home)) return REASONS.dirs;
      if (sshPath(abs, d, home)) return REASONS.ssh;
      if (depth < parts.length && parts.slice(0, depth).join('/').toLowerCase() === h) {
        if (globHits(parts[depth])) return REASONS.dirs;
        if (globHits(parts[depth], ['.ssh'])) return REASONS.ssh;
      }
    }
    return '';
  } finally { memo = null; }
}
// A shell command, also: each word walked as a path from every folder the command runs in (cd ~ && cat Downloads/x), so prose
// like 'documents retirement' outside home passes, and, run from home, a bare glob (D*).
export function fencedCommand(cmd, cwd = process.cwd(), home = os.homedir()) {
  cmd = unquote(cmd);
  if (mentionsHome(cmd, home)) return true;
  if (startsHome(cmd, cwd, home)) for (const t of cmd.split(/[\s;|&()<>=`]+/)) if (globHits(t.split('/')[0])) return true;
  return relReason(cmd, cwd, home) === REASONS.dirs;
}
// Any text (file contents, a patch): a home path to a fenced folder or ~/.ssh.
export const mentionReason = (text, home = os.homedir()) => mentionsHome(text, home) ? REASONS.dirs : mentionsSsh(text, home) ? REASONS.ssh : '';
// git [-C dir] [-c k=v] [--work-tree dir] [--flags] push, anywhere in a chain or subshell.
// Also git send-pack, subtree or lfs push, an alias set to push, a shell alias for git, and push reached through a variable or eval (c=push; git $c).
const GIT_OPTS = String.raw`(\s+(-[Cc]\s+\S+|--(git-dir|work-tree|namespace|exec-path|config-env|super-prefix|attr-source|shallow-file)\s+\S+|--?[\w-]+(=\S+)?))*`;
// A subcommand computed at run time ($(...), a backtick, $var, $'\x70...') can't be read: refused as one. "$@" in a wrapper is fine.
const ARG_OPTS = 'git-dir|work-tree|namespace|exec-path|config-env|super-prefix|attr-source|shallow-file';
// Here a flag that takes a value (-C dir) must take it, so the value isn't read as the subcommand.
const computedSub = new RegExp(String.raw`\bgit\b(\s+(-[Cc]\s+\S+|--(${ARG_OPTS})\s+\S+|--?(?!(?:[Cc]|${ARG_OPTS})(?![\w=-]))[\w-]+(=\S+)?))*\s+[\w-]*(?:\$(?![@*])|\x60)`);
// A shell function that runs git (f() { git "$@"; }; f push), git named by a substitution ($(which git) push), or an alias
// written straight into a git config file: refused when push is a word anywhere in the command.
const FUNC_DEF = /(?:\bfunction\s+[\w.:-]+|(?<![\w.:-])[\w.:-]+\s*\(\s*\))\s*[{(]/, GIT_SUB = /(?:^|[;&|({\n]|\b(?:then|do|else|env|command|exec|sudo|nohup|time))\s*(?:\w+=[^\s;&|]*\s+)*["']?(?:\$\(|\x60)[^)\x60]{0,200}\bgit\b/;
const CONFIG_FILE = /(?:\.git\/config|\.gitconfig|\bgit\/config)\b/;
const wrapsGit = (cmd) => /\bpush\b/.test(cmd) && (GIT_SUB.test(cmd) || CONFIG_FILE.test(cmd) || (FUNC_DEF.test(cmd) && /\bgit\b/.test(cmd)));
export const pushes = (cmd) => computedSub.test(cmd) || wrapsGit(cmd) || new RegExp(String.raw`\bgit\b` + GIT_OPTS + String.raw`\s+push\b`).test(cmd) || /\bgit\b.*\bsend-pack\b/.test(cmd) || /\bgit\b[^;&|\n]*\b(subtree|lfs)\b[^;&|\n]*\bpush\b/.test(cmd)
  || /\balias\.[\w-]+[\s=]+!?(git\s+)?push\b/.test(cmd) || (/\balias\s+[\w-]+=[^;&|\n]*\bgit\b/.test(cmd) && /\bpush\b/.test(cmd)) || (/\bpush\b/.test(cmd) && (/\$\{?\w|\beval\b/.test(cmd) || /\bxargs\b[^;&|\n]*\bgit\b/.test(cmd)) && /\bgit\b/.test(cmd));
// A JavaScript array call (out.push(x)) isn't an upload, but its name beside git and a $ read as one. That name is blanked
// for the upload check only, and only in JavaScript the command writes or runs: a plain heredoc into a script or page file or into
// node, and node -e '...'. Everything else, and every other use of the word in there ('git push', ['push']), reads as before.
// A git library's own call (simpleGit().push()) is an upload, so nothing is blanked beside one: a known library's name, git in what
// is imported or where from (a helper's repo.push()), or a chain that starts at a git object (git.add('.').commit('x').push()).
const GIT_LIB = /simple-?git|isomorphic-git|nodegit|es-git|npmcli\/git|\bgit\w*\s*(?:\([^()]*\)\s*)?\??\.\s*push\b/i;
const GIT_IMPORT = /\b(?:import|require|from)\b[\s(]{0,20}(?:["'`][^"'`\n]{0,300}?|[^;"'`]{0,300}?)(?:(?<![a-z])git|Git)|(?:\bgit|Git)[\w$]*[^;"'`\n=]{0,300}=\s{0,20}(?:await\s{1,20})?(?:import|require)\b/;
const GIT_NAME = /(?:\bgit|Git)[\w$]*/g;
const CHAIN = 2000;
// Past a (...) group, strings skipped; -1 when it doesn't close within reach.
function pastParens(s, at) {
  const stop = Math.min(s.length, at + CHAIN);
  for (let i = at, depth = 0, quote = ''; i < stop; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && !--depth) return i + 1;
  }
  return -1;
}
function gitChainPushes(s) {
  const step = /\s{0,200}(?:(\()|\??\.\s{0,200}([\w$]+))/y;
  for (const m of s.matchAll(GIT_NAME)) {
    for (let at = m.index + m[0].length, end = at + CHAIN; ;) {
      step.lastIndex = at;
      const n = step.exec(s);
      if (!n) break;
      if (n[2] === 'push') return true;
      at = n[1] ? pastParens(s, step.lastIndex - 1) : step.lastIndex;
      if (at < 0 || at > end) return true; // too long to follow: treated as an upload
    }
  }
  return false;
}
const JS_CALL = /(?<=[\w$)\]}]\s*\??\.)push(?=\s*\()/g;
const JS_SINK = /(?:>>?\s*["']?[^\s"';&|<>()`]+\.(?:[cm]?[jt]sx?|html?)["']?|(?:^|[\s;&|])node(?:\s+-[\w=-]*)*)\s*$/;
const JS_EVAL = /((?:^|[\s;&|(])node(?:\s+--?[\w=-]+)*?\s+(?:-e|-p|-pe|--eval|--print)[\s=]+)('[^']*'|"(?:[^"\\]|\\.)*")/g;
// Where the shell itself runs or rewrites the text (an end word without quotes, node -e "..."), it isn't only JavaScript.
const SHELL_RUNS = /`|\$[({[]/;
const blankCalls = (js) => js.replace(JS_CALL, 'add');
// The end word of a heredoc whose body is JavaScript (`cat > x.mjs <<E`, `cat <<E > x.mjs`, `node - <<E`), else null. A body that is
// piped or substituted on (`<<E | sh`, `$(cat <<E`) is not: the shell may run what comes out.
function jsHeredoc(line) {
  const at = line.indexOf('<<');
  if (at < 0 || line.length > 2000 || line.indexOf('<<', at + 2) >= 0) return null;
  const m = /^<<(-?)[ \t]*(?:'([\w.-]+)'|"([\w.-]+)"|([\w.-]+))(.*)$/.exec(line.slice(at)), before = line.slice(0, at);
  if (!m || /`|\$\(/.test(line) || /\|/.test(m[5]) || !(JS_SINK.test(before) || (/^\s*>/.test(m[5]) && JS_SINK.test(m[5])))) return null;
  return { tabs: !!m[1], end: m[2] ?? m[3] ?? m[4], shell: !!m[4] };
}
export function withoutArrayCalls(raw) {
  raw = String(raw);
  if (GIT_LIB.test(raw) || GIT_IMPORT.test(raw) || gitChainPushes(raw)) return raw;
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const h = jsHeredoc(lines[i]);
    if (!h) continue;
    let j = i + 1;
    while (j < lines.length && (h.tabs ? lines[j].replace(/^\t+/, '') : lines[j]) !== h.end) j++;
    if (j === lines.length) break; // no end word: nothing after here is known to be a body
    if (h.shell && SHELL_RUNS.test(lines.slice(i + 1, j).join('\n'))) return raw;
    for (let k = i + 1; k < j; k++) lines[k] = blankCalls(lines[k]);
    i = j;
  }
  return lines.join('\n').replace(JS_EVAL, (m, run, code) => (code[0] === '"' && SHELL_RUNS.test(code) ? m : run + blankCalls(code)));
}
// Recursive reads and copies (grep -r, rg, find, cp -r, tar, du, ls -R, rsync -a, zip -r, tree) rooted at home or above reach
// every fenced folder at once. Each simple command is checked from the folder it runs in, following cd and env -C; no path means that folder.
const RECURSE = { grep: /^-[a-zA-Z0-9]*[rRd]|^--(?:dereference-r|rec|di)/, cp: /^-[a-zA-Z]*[rRa]|^--(recursive|archive)$/, ls: /^-[a-zA-Z]*R|^--recursive$/,
  rsync: /^-[a-zA-Z]*[ra]|^--(recursive|archive)$/, zip: /^-[a-zA-Z]*r|^--recurse-paths$/, scp: /^-[a-zA-Z]*r/,
  rg: true, find: true, du: true, tar: true, tree: true, ditto: true, fd: true, ag: true, '7z': true, '7za': true, '7zz': true };
const NEEDS_PATH = new Set(['cp', 'tar', 'rsync', 'zip', 'scp', 'ditto', '7z', '7za', '7zz']), PATTERN_FIRST = new Set(['grep', 'egrep', 'fgrep', 'rg', 'fd', 'ag']);
RECURSE.egrep = RECURSE.fgrep = RECURSE.grep;
// Options of search tools, read the way getopt reads them. short: letters that take a value (in a cluster, the rest of the
// cluster, else the next word); long: long options that take one (after = or as the next word); pat: letters and long
// options that supply the pattern or need none (-e x, -f file, rg --files, ag -g), so no operand is the pattern; num: letters
// that take the next word only when it is a number (ag -A 3; ag -A x leaves x as the pattern); read only from raw text
// (raw), since unquoted text has lost the backslash that makes ag -A '\3' a pattern. Not taking it only refuses more.
// Options whose value is optional (grep --context, ag --after --before --context) are left out: they never take the next word.
const GREP = { short: 'efmABCDd', long: ['regexp', 'file', 'max-count', 'after-context', 'before-context', 'directories', 'devices'], pat: 'ef', patLong: ['regexp', 'file'] };
const OPTS = { grep: GREP, egrep: GREP, fgrep: GREP,
  rg: { short: 'efgtTmABCMj', long: ['regexp', 'file', 'glob', 'iglob', 'type', 'type-not', 'max-count', 'context', 'after-context', 'before-context', 'max-columns', 'threads'], pat: 'ef', patLong: ['regexp', 'file', 'files', 'type-list'] },
  fd: { short: 'etdExXcjS', long: ['extension', 'type', 'max-depth', 'min-depth', 'exclude', 'exec', 'exec-batch', 'color', 'threads', 'size'], pat: '', patLong: [] },
  ag: { short: 'Ggm', long: ['file-search-regex', 'ignore', 'max-count'], pat: 'g', patLong: [], num: 'ABC' },
  du: { short: 'dB', long: [], pat: '', patLong: [] } };
// Operand indexes; where each -e/--regexp value starts ([word index, offset in the word]); whether an option surely supplies
// the pattern; and whether one may (a shortened long option like --fil=p): then no operand is taken for the pattern.
function readOpts(name, args, raw = false) {
  const o = OPTS[name], r = { ops: [], given: [], supplied: false, unsure: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { for (let k = i + 1; k < args.length; k++) r.ops.push(k); break; }
    if (!a.startsWith('-') || a === '-') { r.ops.push(i); continue; }
    if (!o) continue;
    if (a.startsWith('--')) {
      const n = a.slice(2).split('=')[0], eq = a.includes('='), known = o.long.includes(n) || o.patLong.includes(n);
      if (n === 'regexp' || (!known && n && 'regexp'.startsWith(n) && o.patLong.includes('regexp'))) r.given.push(eq ? [i, a.indexOf('=') + 1] : [i + 1, 0]);
      if (o.patLong.includes(n)) r.supplied = true;
      else if (!known && n && o.patLong.some((l) => l.startsWith(n))) r.unsure = true;
      if (o.long.includes(n) && !eq) i++;
      continue;
    }
    for (let j = 1; j < a.length; j++) {
      if (o.num?.includes(a[j])) { if (raw && j + 1 === a.length && !(args[i + 1] ?? '').includes('\\') && /^\s*[+-]?\d{1,18}$/.test((args[i + 1] ?? '').replace(/["']/g, ''))) i++; break; }
      if (!o.short.includes(a[j])) continue;
      const rest = a.slice(j + 1);
      if (o.pat.includes(a[j])) { r.supplied = true; if (a[j] === 'e') r.given.push(rest ? [i, j + 1] : [i + 1, 0]); }
      if (!rest) i++;
      break;
    }
  }
  return r;
}
// Wrapper flags that take a value (sudo -u root, xargs -I {}, bash -O extglob).
const WRAP_VAL = { sudo: /^-[a-zA-Z]*[ugCDhpRrT]$|^--(user|group|other-user|chdir|close-from|host|prompt|role|type|command-timeout)$/,
  xargs: /^-[a-zA-Z0-9]*[IndELPs]$|^--(max-args|max-procs|max-chars|max-lines|delimiter|eof|replace|arg-file)$/,
  nice: /^-n$|^--adjustment$/, timeout: /^-[sk]$|^--(signal|kill-after)$/, exec: /^-a$/, time: /^-[a-zA-Z]*[fo]$|^--(format|output)$/ };
// Words that run the command after them: sudo, env [-C dir], nice [-n N], timeout [-s SIG] N, bash/sh/zsh -c, shell keywords (do, then, !, {), and so on.
const WRAP = /^(sudo|command|builtin|exec|nice|time|nohup|xargs|env|timeout|bash|sh|zsh|dash|\w+=\S*|do|then|else|elif|if|while|until|!|\{)$/;
const aboveHome = (abs, home) => { const a = abs.toLowerCase(), h = home.toLowerCase(); return a === h || a === '/' || h.startsWith(a.replace(/\/$/, '') + '/'); };
// $NAME or ${NAME}, then nothing or /more, takes every value the command assigns it, plus $HOME and $TMPDIR's own; a mktemp
// result is a new folder. A name set any other way (read, for, printf -v, a nameref, eval) or never set stays unknown and refuses.
const literal = (v) => /^\/[^$`~*?[{]*$/.test(v);
function varPaths(op, cmd, home) {
  const m = op.match(/^\$(?:(\w+)|\{(\w+)\})(\/.*)?$/); if (!m) return null;
  const n = m[1] || m[2], more = m[3] || '';
  if (new RegExp(`\\b(read|mapfile|readarray|getopts|select)\\b[^;&|\\n]*\\b${n}\\b|\\bfor\\s+${n}\\b|\\bprintf\\s+-v\\s*${n}\\b|\\b(declare|typeset|local)\\b[^;&|\\n]*\\s-n\\b|\\beval\\b`).test(cmd)) return null;
  const vals = [...cmd.matchAll(new RegExp(`(?:^|[\\s;&|(])${n}=(\\$\\(mktemp\\b[^()$\`]*\\)|[^\\s;&|()<>]*)`, 'g'))].map((a) => a[1]).filter((v) => !/^\$\(mktemp\b/.test(v));
  if (n === 'HOME') vals.push(home); else if (n === 'TMPDIR') vals.push(process.env.TMPDIR || '/tmp');
  else if (!cmd.match(new RegExp(`(?:^|[\\s;&|(])${n}=`))) return null;
  return vals.every(literal) ? vals.map((v) => v + more) : null;
}
// Each simple command with the folder it runs in: fn(name, args, folder, where it ends in cmd) gives a reason or ''.
function eachCommand(cmd, cwd, home, fn) {
  let cur = path.resolve(cwd), at = 0;
  const parts = cmd.split(/([;&|\n()`]|\$\()/);
  for (let p = 0; p < parts.length; at += parts[p].length + (parts[p + 1]?.length || 0), p += 2) {
    const seg = parts[p], off = at + seg.length; // its end: inside any group or substitution it opens with
    const w = seg.trim().split(/\s+/).filter(Boolean);
    while (/^(\{|!|then|do|else|elif)$/.test(w[0] || '')) w.shift(); // { ls; }, if x; then ls: the command follows
    while (w.length && WRAP.test(path.basename(w[0]))) {
      const c0 = path.basename(w.shift()), flags = (arg) => { while (/^[-+]/.test(w[0] || '')) if (arg.test(w.shift())) w.shift(); };
      if (/^(bash|sh|zsh|dash)$/.test(c0)) { if (!w.some((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a))) { w.unshift(c0); break; } flags(/^[-+][oO]$|^--(rcfile|init-file)$/); continue; }
      if (c0 !== 'env') { flags(WRAP_VAL[c0] || /^$/); if (c0 === 'timeout') w.shift(); continue; }
      while (/^-|^\w+=/.test(w[0] || '')) { const f = w.shift(), m = f.match(/^(?:-C|--chdir=?)(.*)$/); if (!m) continue;
        const t = (m[1] || w.shift() || '').replace(homeArg(home), home); cur = !t || /^[-~]|\$/.test(t) ? home : path.resolve(cur, t); }
    }
    const [c, ...args] = w; if (!c) continue;
    const name = path.basename(c);
    if (name === 'cd' || name === 'pushd') { const t = args[0] ? args[0].replace(homeArg(home), home) : home; cur = /^[-~]|\$/.test(t) ? home : path.resolve(cur, t); continue; }
    const r = fn(name, args, cur, off); if (r) return r;
  }
  return '';
}
// The operands a recursive read or copy walks, or null for any other command.
// Commands that read the files they are given.
const FILE_READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'bat', 'nl', 'base64', 'xxd', 'od', 'hexdump', 'strings', 'awk', 'sed', 'jq', 'sort', 'diff', 'cmp', 'grep', 'egrep', 'fgrep', 'cp', 'scp', 'rsync', 'tar', 'zip', 'gzip', 'curl', 'source', '.']);
// What a file reader reads: not grep's pattern, the program of awk, sed or jq, or their option values; -f's file is read.
function readerOps(name, args) {
  if (PATTERN_FIRST.has(name)) { const r = readOpts(name, args), ops = r.ops.map((k) => args[k]); return r.supplied || r.unsure ? ops : ops.slice(1); }
  const ops = [], files = [], VAL = { awk: /^-[vFf]$/, sed: /^-[a-zA-Z]*[ef]$|^--(expression|file)$/, jq: /^-[fL]$|^--(from-file|indent|tab-width)$/ }[name];
  let program = !!VAL;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { ops.push(...args.slice(i + 1)); break; }
    if (!a.startsWith('-') || a === '-') { ops.push(a); continue; }
    if (name === 'jq' && /^--(arg|argjson|slurpfile|rawfile)$/.test(a)) { if (a.endsWith('file')) files.push(args[i + 2]); i += 2; continue; }
    if (VAL && /^-[a-zA-Z]*f|^--(expression|file|from-file)/.test(a) && !/^-[a-zA-Z]*F$/.test(a) && (name !== 'awk' || a === '-f')) program = false;
    if (name === 'sed' && /^-[a-zA-Z]*e|^--expression/.test(a)) program = false;
    if (VAL?.test(a)) { if (/f$|file$/.test(a)) files.push(args[i + 1]); i++; }
  }
  if (program) ops.shift();
  return [...ops, ...files.filter(Boolean)];
}
// Copies write their last operand; listings and sizes (ls, du, tree, find without -exec, fd without -x, rg --files) print names, not contents.
const DEST_LAST = new Set(['cp', 'scp', 'rsync', 'ditto']);
const namesOnly = (name, args) => /^(ls|du|tree)$/.test(name) || (name === 'find' && !args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fprintf|fls)$/.test(a)))
  || (name === 'fd' && !args.some((a) => /^-[a-zA-Z]*[xX]|^--exec/.test(a))) || (name === 'rg' && args.includes('--files') && !args.some((a) => /^--pre/.test(a)));
// A listing piped on stays names only if every later stage is a plain filter: xargs, parallel or a read loop would open the names.
const NAME_FILTERS = new Set(['grep', 'egrep', 'fgrep', 'sort', 'uniq', 'head', 'tail', 'wc', 'cut', 'tr', 'column', 'nl', 'cat', 'less', 'more']);
// sed and awk rewrite names when given only a program that can't run, read or write anything.
// One command at a time, each ended by ; or the end: with the ; optional, 's/a/b/pp' parses many ways and takes exponential time.
const SED_CMD = /\s*(?:\d+|\$)?\s*(?:s(.)(?:\\.|(?!\1)[^\\\n])*\1(?:\\.|(?!\1)[^\\\n])*\1[gpiI\d]*|[pdq])\s*(;|$)/y;
const sedNames = (p) => {
  for (SED_CMD.lastIndex = 0; ;) { const m = SED_CMD.exec(p); if (!m) return false; if (!m[2] || SED_CMD.lastIndex === p.length) return true; }
};
// What quotes hold stays one word ("{print $1}" is one program) and no bracket, pipe or separator: hidden as private-use characters
// until the word is checked. "$(...)" and "`...`" keep their brackets: the substitution runs.
const HIDDEN = ' \t\n(){};|&<>\\$`';
const hide = (q, keep) => [...q].map((c) => { const i = HIDDEN.indexOf(c); return i < 0 || keep.includes(c) ? c : String.fromCharCode(0xE000 + i); }).join('');
const hideQuoted = (c) => c.replace(/"[^"]*"|'[^']*'/g, (q) => q[0] === "'" ? hide(q, '') : /\$\(|`/.test(q) ? q.replace(/\s/g, '\uE000') : hide(q, '$'))
  .replace(/["'\\]/g, '');
const unhide = (w) => w.replace(/[\uE000-\uE00E]/g, (c) => HIDDEN[c.charCodeAt(0) - 0xE000]);
const nameFilter = (stage) => {
  const w = stage.split(/\s+/).filter(Boolean).map(unhide).filter((x, i) => i > 0 || !/^\w+=/.test(x)), n = path.basename(w[0] || '');
  if (NAME_FILTERS.has(n)) return true;
  if (n !== 'sed' && n !== 'awk') return false;
  const ops = [];
  for (let i = 1; i < w.length; i++) {
    if (n === 'sed' && /^-[nEr]+$/.test(w[i])) continue;
    if (n === 'awk' && /^-F./.test(w[i])) continue;
    if (n === 'awk' && /^-[Fv]$/.test(w[i])) { i++; continue; }
    ops.push(w[i].replace(/^(['"])([\s\S]*)\1$/, '$2'));
  }
  return ops.length === 1 && (n === 'sed' ? sedNames(ops[0]) : !/getline|system|[>|]/.test(ops[0]));
};
// Whether a listing starting at off in s has its names opened: inside backticks, $( ), <( ) or >( ); piped on to anything but a
// name filter; or written to a file (or fd 3+) that the rest of the command could read. Only the listing's own pipeline counts,
// so 'npm test > log; ls' stays a plain listing. In a ( ) or { } group, the listing's pipeline inside the group is judged, then,
// unless that pipeline wrote to a file, the group's own pipeline. Quoted text arrives hidden (hideQuoted), so its brackets are words.
const namesOpened = (s) => {
  let ctx = null, par, close;
  const writes = (t) => { const m = t.match(/(?:^|[^2>])>>?(?!&)\s*(?!\/dev\/null\b)([^\s>&;|]+)|>&\s*[3-9]/); return m ? (m[1] ?? '') : null; };
  const scan = () => { // one pass: ctx 2 inside a substitution; par is the innermost plain group's opening bracket
    ctx = new Uint8Array(s.length + 1); par = new Int32Array(s.length + 1).fill(-1); close = new Map();
    // Brackets: 's' a substitution, 'g' a group, 'w' a brace inside a word (${x}, a{b,c}) that changes nothing.
    let tick = false, subs = 0; const stack = [], groups = [];
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      par[i] = groups.length ? groups[groups.length - 1] : -1; ctx[i] = tick || subs ? 2 : 0;
      if (c === '`') { tick = !tick; continue; }
      const sub = c === '(' && /[<>$]/.test(s[i - 1] || '');
      if (c === '(' || c === '{') {
        const kind = sub ? 's' : c === '(' || /^$|[\s;&|(]/.test(s[i - 1] || '') ? 'g' : 'w';
        stack.push({ i, kind }); if (kind === 's') subs++; else if (kind === 'g') groups.push(i);
      } else if ((c === ')' || c === '}') && stack.length) {
        const e = stack.pop(); if (e.kind === 's') subs--; else if (e.kind === 'g') { groups.pop(); close.set(e.i, i); }
      }
    }
  };
  const levels = new Map(); // per group: separators and pipes at its own level, and its text with nested groups blanked
  const level = (g) => {
    let L = levels.get(g); if (L) return L;
    const lo = g + 1, hi = g < 0 ? s.length : close.get(g) ?? s.length, seps = [], pipes = [], t = [];
    for (let i = lo; i < hi; i++) {
      const own = par[i] === g && ctx[i] === 0, c = s[i];
      t.push(par[i] === g ? c : ' ');
      if (!own) continue;
      const d = s.slice(i, i + 2);
      if (d === '&&' || d === '||') { seps.push([i, 2]); t.push(s[i + 1]); i++; }
      else if (c === ';' || c === '\n' || (c === '&' && !/[>|&]/.test(s[i - 1] || '') && !/[>&]/.test(s[i + 1] || ''))) seps.push([i, 1]);
      else if (c === '|') { const n = s[i + 1] === '&' ? 2 : 1; pipes.push([i, n]); if (n === 2) { t.push('&'); i++; } }
    }
    L = { lo, hi, seps, pipes, text: t.join(''), lines: new Map() }; levels.set(g, L); return L;
  };
  const first = (xs, off) => { let lo = 0, hi = xs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m][0] < off) lo = m + 1; else hi = m; } return lo; };
  const judge = (off) => {
    if (ctx[off] === 2) return true;
    const g = par[off], L = level(g), j = first(L.seps, off);
    const start = j ? L.seps[j - 1][0] + L.seps[j - 1][1] : L.lo, end = j < L.seps.length ? L.seps[j][0] : L.hi;
    let P = L.lines.get(start); // per pipeline, once: from each stage on, whether a later stage opens names, and the first file written
    if (!P) {
      const a = first(L.pipes, start), b = first(L.pipes, end), cuts = L.pipes.slice(a, b), stages = [];
      let p = start; for (const [i, n] of cuts) { stages.push([p, i]); p = i + n; } stages.push([p, end]);
      const txt = ([x, y]) => L.text.slice(x - L.lo, y - L.lo), bad = [], file = [];
      for (let k = stages.length - 1; k >= 0; k--) {
        bad[k] = k + 1 < stages.length && (bad[k + 1] || !nameFilter(txt(stages[k + 1])));
        const w = writes(txt(stages[k])); file[k] = w !== null ? w : file[k + 1];
      }
      L.lines.set(start, P = { ends: stages.map((x) => [x[1]]), bad, file });
    }
    const k = first(P.ends, off + 1);
    if (P.bad[k]) return true;
    const file = P.file[k];
    if (file === undefined) return g >= 0 && judge(g);
    const rest = s.slice(end);
    return file === '' || file.startsWith('(') || rest.includes(path.basename(file.replace(/["']/g, ''))) || /[*?[$`]|\b(xargs|parallel|read|mapfile|readarray|source|eval)\b|(^|[\s;&|])\.\s/.test(rest);
  };
  return (end) => { if (!ctx) scan(); return judge(Math.max(0, end - 1)); }; // judged at the listing's last character
};
function walked(name, args) {
  const rx = Object.hasOwn(RECURSE, name) && RECURSE[name]; // constructor, toString... are not commands
  if (!rx || (rx !== true && !args.some((a) => rx.test(a)))) return null;
  if (name === 'find') while (/^-[HLPEXdsx]+$/.test(args[0] || '')) args.shift();
  let ops = [];
  if (name === 'find') ops = args.slice(0, (args.findIndex((a) => /^[-!(]/.test(a)) + 1 || args.length + 1) - 1);
  else { const r = readOpts(name, args); ops = r.ops.map((k) => args[k]); if (PATTERN_FIRST.has(name) && !r.supplied && !r.unsure) ops = ops.slice(1); }
  if (args.some((a) => a.includes(PATTERN))) ops = patternOps(args);
  if (/^7z/.test(name) && /^[au]$/.test(ops[0] || '') && ops.length === 2) ops.push('.'); // 7z a out.7z: no file list adds the whole folder
  if (!ops.length && !NEEDS_PATH.has(name)) ops = ['.'];
  return ops;
}
function treeReason(cmd, cwd, home) {
  return eachCommand(cmd, cwd, home, (name, args, cur) => {
    for (const o of walked(name, args) || []) {
      const t = o.replace(homeArg(home), home), vs = /^\$/.test(t) ? varPaths(t, cmd, home) : [t];
      if (!vs || vs.some((v) => /^\$|^~/.test(v) || aboveHome(path.resolve(cur, v), home))) return REASONS.tree;
    }
    return '';
  });
}
// A watch runs what its entry says and the hash has no key, so writing watches.json would approve a command with no one looking.
// Lead-only fields are checked by the API and read from squiggle.json, so writing it grants what the API refuses.
// room.json holds the passcode hash, and a swapped hash counts after the next restart: writing it unlocks the page.
// Rough: reads stay open, and a script file, a glob or code piped into an interpreter still get through. A write is a redirect into
// a word naming the file, or in one segment (between ; | & or newline) a file tool, an in-place sed/perl/ruby or an interpreter
// running code, before the name. Linear: the regexes this replaces rescanned from every > or command word (82 s on 200 KB),
// and a hook that slow times out, which Codex reads as allow.
const OWNED_FILES = [['watches.json', 'watches'], ['squiggle.json', 'squiggle'], ['room.json', 'roomFile']];
const FILE_TOOL = /\b(?:cp|mv|ln|install|rsync|ditto|tee|truncate|dd|patch|touch|rm|ed|ex|vim?|nano|uniq|tar|unzip)\b/g;
const IN_PLACE = /\b(?:g?sed|perl|ruby)\b/g, IN_PLACE_FLAG = /\s-\w*i\S*\s|\s--in-place\S*\s/g;
// Tools that read the name as data but write to the word after an output flag: sort -o, curl -o or -O, wget -O.
const OUT_TOOL = /\b(?:sort|curl|wget)\b/g, OUT_FLAG = /\s-\w*[oO]\S*|\s--output(?:-document)?\b/g;
const INTERP = /\b(?:node|bun|deno|python[\d.]*|ruby|perl|php|osascript)\b/g, CODE_FLAG = /\s-\w*[ecp]\b|\s--eval\b|\s--print\b|\s-(?:\s|$)|<</gm;
const SEP = /[\n;|&]/g;
const find = (re, s, from) => { re.lastIndex = from; const m = re.exec(s); return m && { i: m.index, end: m.index + m[0].length }; };
const sepAfter = (s, from) => { const m = find(SEP, s, from); return m ? m.i : s.length; };
const firstFrom = (a, x) => { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < x) lo = mid + 1; else hi = mid; } return lo < a.length ? a[lo] : Infinity; };
// > or >|, optional space, then a word holding the name: a > earlier in that word, or the word before ending in > or >|.
function redirectsInto(s, at) {
  let i = 0, word = -1, gt = -1, prev = false;
  for (const c of at) {
    for (; i < c; i++) {
      if (/\s/.test(s[i])) { if (word !== -1) { prev = s[i - 1] === '>' || (s[i - 1] === '|' && s[i - 2] === '>'); word = -1; } }
      else { if (word === -1) word = i; if (s[i] === '>') gt = i; }
    }
    if (prev || (word !== -1 && gt >= word)) return true;
  }
  return false;
}
// The first command word in a segment decides it: a later one finds its flag and the name in a suffix of the same range.
// An interpreter's code runs to the end of the command, so for it the name may come in any later segment.
// A flag starts inside the segment but may run on to the next space, so it is read up to there (the space found once, kept),
// at most 256 characters past the segment so a long run of segments stays linear.
function toolBefore(s, at, word, flag) {
  let ws = -1;
  for (let from = 0; from < s.length;) {
    const m = find(word, s, from);
    if (!m) return false;
    const end = sepAfter(s, m.end);
    let after = m.end, until = end;
    if (flag) {
      if (ws !== s.length && ws <= end) { const w = find(/\s/g, s, end + 1); ws = w ? w.i : s.length; }
      const f = find(flag, s.slice(m.end, Math.min(ws + 1, end + 257)), 0);
      if (!f || m.end + f.i > end) { from = end + 1; continue; }
      after = m.end + f.end;
      until = flag === CODE_FLAG ? s.length : sepAfter(s, after);
    }
    if (firstFrom(at, after) < until) return true;
    from = end + 1;
  }
  return false;
}
function ownedWrite(cmd) {
  const s = String(cmd).toLowerCase();
  for (const [name, reason] of OWNED_FILES) {
    const at = [];
    for (let i = s.indexOf(name); i !== -1; i = s.indexOf(name, i + 1)) at.push(i);
    if (at.length && (redirectsInto(s, at) || toolBefore(s, at, FILE_TOOL) || toolBefore(s, at, IN_PLACE, IN_PLACE_FLAG) || toolBefore(s, at, OUT_TOOL, OUT_FLAG) || toolBefore(s, at, INTERP, CODE_FLAG))) return REASONS[reason];
  }
  return '';
}
export const watchesPath = (p) => /(?:^|[\\/])watches\.json$/i.test(String(p).trim());
const squigglePath = (p) => /(?:^|[\\/])squiggle\.json$/i.test(String(p).trim());
const roomPath = (p) => /(?:^|[\\/])room\.json$/i.test(String(p).trim());
export const ownedFileReason = (p) => (watchesPath(p) && REASONS.watches) || (squigglePath(p) && REASONS.squiggle) || (roomPath(p) && REASONS.roomFile) || '';
// Edit and write tools: a path argument that is the file. Contents that name it pass.
export const editReason = (tool, input = {}) => (/edit|write|patch|replace|create/i.test(tool || '') && Object.entries(input || {}).map(([k, v]) => /path|file|target/i.test(k) && typeof v === 'string' && ownedFileReason(v)).find(Boolean)) || '';
// The reason a path or shell command is refused, or ''.
export function pathReason(p, cwd = process.cwd(), home = os.homedir()) {
  return fencedPath(p, cwd, home) ? REASONS.dirs : sshPath(p, cwd, home) ? REASONS.ssh : '';
}
// Under home, lower case. Screen only: a pinned file goes to every page, while squiggles can need these to work.
const SECRETS = ['.aws', '.azure', '.gnupg', '.kube', '.netrc', '.git-credentials', '.npmrc', '.pgpass', '.docker/config.json', '.config/gh', '.config/gcloud', '.config/rclone', '.config/1password', '.config/anthropic',
  '.pi/agent/auth.json', '.codex/auth.json', '.sentryclirc', '.emulator_console_auth_token', '.asc', '.appstoreconnect'];
// In any folder. An env file: .env, .envrc, .env.prod, .env-prod, .env_local, prod.env; not its example.
// Basename only, and none over the longest a file can have: these backtrack on a long word.
const SECRET_NAME = /^(?:[^/]*\.(?:key|pem|p8|p12|pfx)|\.claude\.json(?:\.[^/]*)?|\.zsh_history[^/]*|config\.json\.bak[^/]*)$/;
const ENV_FILE = /^(?:[^/]*\.env(?:[._-][^/]*)?|\.envrc)$/, ENV_EXAMPLE = /(?:^|[._-])(?:example|sample|template)(?:\.env)?$/;
const secretName = (a) => { const n = path.basename(a); return n.length <= 255 && (SECRET_NAME.test(n) || (ENV_FILE.test(n) && !ENV_EXAMPLE.test(n))); };
export function secretReason(p, cwd = process.cwd(), home = os.homedir()) {
  const abs = path.resolve(cwd, String(p).replace(/^~(?=\/|$)/, home));
  return under(SECRETS, p, cwd, home) || [abs, real(abs)].some((a) => secretName(a.toLowerCase())) ? REASONS.secret : '';
}
// Each quoted string or escaped space as one word, quotes gone: unquoted, git -C "my repo" push reads as git -C my repo push.
const oneWord = (cmd) => String(cmd).replace(/\\\n/g, '').replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'|\\(.)/gs, (m, a, b, c) => (a ?? b ?? c).replace(/\\/g, '').replace(/\s/g, '_'));
// Then with each command substitution as one word (git -C $(pwd -P) push), innermost first, then inside every quoted string
// (sh -c 'git -C "a b" push'). A string that holds a push is refused as text, same as the plain form.
const quotedBodies = (cmd) => [...String(cmd).matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/gs)].map((m) => m[2] ?? m[1].replace(/\\(["\\$`])/g, '$1'));
function pushesInside(cmd) {
  let w = oneWord(cmd), was;
  do { if (pushes(w)) return true; was = w; w = w.replace(/\$\([^()]*\)|`[^`]*`/g, '_'); } while (w !== was);
  return quotedBodies(cmd).some(pushesInside);
}
// The pre-commit check (commit-guard.mjs) is skipped by git commit --no-verify / -n, by pointing core.hooksPath elsewhere,
// or by clearing AGENTS_ID. Skipping is refused in a repo that runs our hook (the server sets it only where the repo has no
// hooks of its own, so there --no-verify skips nothing else); moving the hook or the id is refused anywhere.
const HOOKS = path.join(path.dirname(new URL(import.meta.url).pathname), 'bin', 'hooks');
function hooked(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const g = path.join(d, '.git');
    let st; try { st = fs.statSync(g); } catch { if (d === path.dirname(d)) return false; continue; }
    let common = g;
    if (st.isFile()) {
      try {
        const gd = path.resolve(d, fs.readFileSync(g, 'utf8').match(/gitdir:\s*(.+)/)[1].trim());
        try { common = path.resolve(gd, fs.readFileSync(path.join(gd, 'commondir'), 'utf8').trim()); } catch { common = gd; }
      } catch { return false; }
    }
    let conf = ''; try { conf = fs.readFileSync(path.join(common, 'config'), 'utf8'); } catch {}
    return conf.split('\n').some((l) => { const m = l.match(/^\s*hookspath\s*=\s*"?(.*?)"?\s*$/i); return m && path.resolve(m[1]) === HOOKS; });
  }
}
// Every folder a command runs in: the start, then each cd / pushd target.
function cdDirs(cmd, cwd, home) {
  let cur = path.resolve(cwd); const out = [cur];
  for (const seg of cmd.split(/[;&|\n()`]|\$\(/)) {
    const [c, t] = seg.trim().split(/\s+/);
    if (c !== 'cd' && c !== 'pushd') continue;
    const to = t ? t.replace(homeArg(home), home) : home; cur = /^[-~]|\$/.test(to) ? home : path.resolve(cur, to); out.push(cur);
  }
  return out;
}
const COMMIT = new RegExp(String.raw`\bgit\b` + GIT_OPTS + String.raw`\s+commit(?![\w-])`); // the hook is pre-commit only
const SKIP = /\s(--no-v[\w-]*|-[^\s\-mFcCtSu]*n[^\s]*)(?=\s|$)/; // -n inside a short cluster before any flag that takes a value
export function hookSkipReason(raw, dirs) {
  let w = oneWord(raw);
  for (const [, a] of w.matchAll(/\balias\s+([\w-]+)=[^\s;&|]*\bgit\b/g)) w = w.replace(new RegExp(`(^|[\\s;&|(])${a}(?=\\s)`, 'g'), '$1git'); // alias g=git
  // git config core.hooksPath alone reads it; a value after the key, or --unset/--add/--edit/unset, writes it.
  const setsHook = String(raw).split(/[;&|\n]+/).some((g) => /\bconfig\b/.test(g) && /\bcore\.hookspath\b/i.test(g)
    && (/\bcore\.hookspath\s+\S/i.test(g) || /--(unset|replace|add|edit|rename|remove)|\s-e\b|\bconfig\s+(\S+\s+)*?(unset|edit|rename-section|remove-section)\b/i.test(g)));
  if (/\bgit\b/.test(w) && (setsHook || /(^|\s)-c\s*core\.hookspath|\bGIT_CONFIG_(COUNT|PARAMETERS|GLOBAL|SYSTEM)\b|--config-env/i.test(w))) return REASONS.hooks;
  if (!COMMIT.test(w)) return '';
  if (/\bunset\s+([\w\s]*\s)?AGENTS_ID\b|\bAGENTS_ID=|\benv\s+(-\S+\s+)*-(i|u\s*AGENTS_ID)\b|--ignore-environment|--unset[=\s]AGENTS_ID/.test(w)) return REASONS.hooks;
  const seg = w.split(/[;&|\n]+/).filter((s) => COMMIT.test(s) && SKIP.test(s.slice(s.search(COMMIT))));
  if (!seg.length) return '';
  const at = new Set(dirs);
  for (const s of seg) for (const m of s.matchAll(/\bgit\b[^;&|\n]*?\s-C\s+(\S+)/g)) for (const d of dirs) for (const x of new Set([m[1], m[1].replace(/_/g, ' ')])) at.add(path.resolve(d, x)); // oneWord turned spaces into _
  return [...at].some(hooked) ? REASONS.hooks : '';
}
// An alias already in git config (git p, with alias.p = push) reads as an unknown subcommand: each one is looked up in the
// folders the command runs in, following alias chains. Built-in subcommands can't be aliased, so they cost nothing.
const BUILTIN = new Set(('add am apply archive bisect blame branch bundle cat-file checkout cherry cherry-pick clean clone commit config count-objects '
  + 'describe diff diff-files diff-index diff-tree fetch for-each-ref format-patch fsck gc grep hash-object help init log ls-files ls-remote ls-tree '
  + 'merge merge-base mv name-rev notes pull range-diff rebase reflog remote repack replace reset restore rev-list rev-parse revert rm shortlog show '
  + 'show-ref sparse-checkout stash status submodule switch symbolic-ref tag update-index update-ref var version whatchanged worktree').split(' '));
const GIT_SUBCMD = new RegExp(String.raw`(?:^|[\s;&|(\x60])git((?:\s+(?:-[Cc]\s+\S+|--(?:${ARG_OPTS})\s+\S+|--?[\w-]+(?:=\S+)?))*)\s+([\w.-]+)`, 'g');
function aliases(dir) {
  let out = '';
  try { out = execFileSync('git', ['config', '--get-regexp', '^alias\\.'], { cwd: dir, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return new Map(); }
  return new Map(out.split('\n').filter(Boolean).map((l) => { const i = l.indexOf(' '); return [l.slice(6, i < 0 ? undefined : i).toLowerCase(), i < 0 ? '' : l.slice(i + 1)]; }));
}
function aliasPushes(cmd, dirs) {
  const subs = [...cmd.matchAll(GIT_SUBCMD)].map((m) => [m[2].toLowerCase(), /-C\s+(\S+)/.exec(m[1])?.[1]]).filter(([w]) => !BUILTIN.has(w) && w !== 'push');
  if (!subs.length) return false;
  const seen = new Map(), lookup = (d) => { if (!seen.has(d)) seen.set(d, aliases(d)); return seen.get(d); };
  for (const [w, c] of subs) for (const d of new Set(dirs.map((d) => (c ? path.resolve(d, c) : d)))) {
    const map = lookup(d);
    for (let name = w, n = 0; map.has(name) && n < 10; n++) {
      const v = map.get(name).trim();
      if (v.startsWith('!') ? pushes(unquote(v.slice(1))) : /^(?:push|send-pack)\b/.test(v) || /\b(?:subtree|lfs)\b.*\bpush\b/.test(v)) return true;
      name = v.split(/\s+/)[0].toLowerCase();
    }
  }
  return false;
}
function uploads(raw, dirs, read) {
  const text = withoutArrayCalls(withoutText(raw, read, dirs[0])), bare = unquote(text);
  return pushes(bare) || pushesInside(text) || wrapsGit(text) || aliasPushes(bare, dirs);
}
// The rules above read a command as loose words, so text was refused as if it ran. readShell splits a command the way the
// shell does: simple commands, their words, heredoc bodies. Anything it isn't sure of (backticks, $'...', <(...), arrays, case, an
// open quote) gives null, and the command is read loosely as before. Used only to set aside text that can't run, by the three below.
export function readShell(raw) {
  raw = String(raw);
  const cmds = [], docs = [], n = raw.length;
  let i = 0, depth = 0, words = [], from = -1, doc = null;
  // Past the ) of a $( ... ), from its (; false when unsure.
  let deep = 0;
  const subst = () => { const ok = ++deep < 50 && inner(); deep--; return ok; };
  const inner = () => {
    for (let d = 0; i < n;) {
      const c = raw[i];
      if (c === '`' || c === '#' || (c === '<' && raw[i + 1] === '<') || (c === '$' && /['"{]/.test(raw[i + 1] || ''))) return false;
      if (c === '"') { if (!double()) return false; continue; }
      if (c === "'") { i = raw.indexOf("'", i + 1) + 1; if (!i) return false; continue; }
      if (c === '(') d++;
      i += c === '\\' ? 2 : 1;
      if (c === ')' && !--d) return true;
    }
    return false;
  };
  const double = () => {
    for (i++; i < n;) {
      const c = raw[i];
      if (c === '"') { i++; return true; }
      if (c === '`' || (c === '$' && raw[i + 1] === '{' && !/^\$\{\w+\}/.test(raw.slice(i, i + 80)))) return false;
      if (c === '$' && raw[i + 1] === '(') { i++; if (!subst()) return false; } else i += c === '\\' ? 2 : 1;
    }
    return false;
  };
  const word = () => { if (from >= 0) words.push({ at: from, end: i, text: raw.slice(from, i) }); from = -1; };
  const close = () => { word(); if (words.length) cmds.push({ words, depth }); words = []; };
  while (i < n) {
    const c = raw[i], next = raw[i + 1];
    if (c === '`' || (c === '$' && (next === "'" || next === '"')) || ((c === '<' || c === '>' || c === '=') && next === '(')) return null;
    if (c === '\\' && next === '\n') { if (from >= 0) return null; i += 2; continue; }
    if (c === '#' && from < 0) {
      const e = raw.indexOf('\n', i), t = raw.slice(i, e < 0 ? n : e);
      if (/["'`\\]|<</.test(t)) return null;
      i += t.length; continue;
    }
    if (c === '<' && next === '<') {
      const m = /^<<(-?)[ \t]*(?:'([\w.-]+)'|"([\w.-]+)"|([\w.-]+))(?=[\s;&|)>]|$)/.exec(raw.slice(i, i + 200));
      if (!m || doc || from >= 0 || !words.length) return null;
      doc = { tabs: !!m[1], end: m[2] ?? m[3] ?? m[4], quoted: !m[4], cmd: cmds.length };
      i += m[0].length; continue;
    }
    if (c === '\n') {
      close(); i++;
      if (!doc) continue;
      for (doc.at = i; ;) {
        const e = raw.indexOf('\n', i), line = raw.slice(i, e < 0 ? n : e);
        if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.end) { doc.stop = i; i += line.length; break; }
        if (e < 0) return null;
        i = e + 1;
      }
      docs.push(doc); doc = null; continue;
    }
    const redirect = (c === '&' && (raw[i - 1] === '>' || next === '>')) || (c === '|' && raw[i - 1] === '>');
    if (c === '(' || c === ')') { close(); depth += c === '(' ? 1 : -1; if (depth < 0) return null; i++; continue; }
    if (!redirect && /[;&|]/.test(c)) { close(); i++; continue; }
    if (c === ' ' || c === '\t') { word(); i++; continue; }
    if (/\s/.test(c)) return null;
    if (from < 0) from = i;
    if (c === "'") { i = raw.indexOf("'", i + 1) + 1; if (!i) return null; }
    else if (c === '"') { if (!double()) return null; }
    else if (c === '$' && next === '(') { i++; if (!subst()) return null; }
    else if (c === '$' && next === '{') { const m = /^\$\{\w+\}/.exec(raw.slice(i, i + 80)); if (!m) return null; i += m[0].length; }
    else i += c === '\\' ? 2 : 1;
  }
  close();
  return i > n || doc || depth ? null : { cmds, docs };
}
// raw with each [from, to, text] put in.
const swap = (raw, cuts) => {
  let out = '', at = 0;
  for (const [a, b, t] of cuts.sort((x, y) => x[0] - y[0])) { out += raw.slice(at, a) + t; at = b; }
  return out + raw.slice(at);
};
const textOf = (words) => words.map((w) => unquote(w.text)).join(' ');
// The file a heredoc goes into, when that is all its command does (cat > file); '' otherwise.
const docTarget = (words) => /^cat >>? ?([\w./~${}-]+)$/.exec(textOf(words))?.[1] || '';
// A note written down: printf or echo, only quoted words, into a .md or .txt file (printf '...' >> journal.md). Its file, or ''.
const QUOTED = /^(?:'[^']*'|"(?:[^"\\$`]|\\[\s\S])*")$/;
const noteTarget = (words) => {
  if (!/^(?:printf|echo)$/.test(words[0].text)) return '';
  const rest = words.slice(1), j = rest.findIndex((w) => /^>>?/.test(w.text));
  if (j < 1 || !rest.slice(0, j).every((w) => QUOTED.test(w.text))) return '';
  const to = rest[j].text.replace(/^>>?/, '') || rest[j + 1]?.text || '', n = to === rest[j + 1]?.text ? j + 2 : j + 1;
  return n === rest.length && /^[\w./~-]+\.(?:md|txt)$/.test(to) ? to : '';
};
// NAME=value before a command (AGENTS_MINE=1 git commit). GIT_ ones change what git runs, so they don't count.
const envPrefix = (words) => { let k = 0; while (k < words.length - 1 && /^(?!GIT_)[A-Za-z_]\w*=[\w./-]*$/.test(words[k].text)) k++; return k; };
// A doc comment's opener is a glob over every folder when read as a path. It is dropped at the start of a line of code on its way
// into a script or page file, node or python, where no shell reads it.
// Only one shaped like a comment: closed on its own line, or followed by a line that starts with a star.
const DOC_OPEN = /(?<!\\\n)^([ \t]*(?:"""|'''|["'])?)\/\*{2}(?=[ \t][^\n]*\*\/|[ \t]*(?:[^\n\/]*)\n[ \t]*\*[ \/\n])/gm;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|vue|css|html?)$/, CODE_STDIN = /^(?:node|python3?)(?: -)?$/;
const dropOpeners = (body) => body.replace(DOC_OPEN, '$1');
// A * standing alone in that code (a comment line, a multiplication) is no glob either. In a `template` it may be a shell command's: left.
const dropStars = (body) => dropOpeners(body).split('`').map((s, i) => (i % 2 ? s : s.replace(/(?<!\S|\\\n[ \t]*)\*\/?(?=\s|$)/g, ''))).join('`');
export function withoutDocs(raw, read, edit = dropOpeners) {
  const cuts = [];
  for (const d of read?.docs || []) {
    const { words } = read.cmds[d.cmd];
    // zsh writes cat > file | sh to both, so a file only counts with no pipe on its line.
    const line = raw.slice(raw.lastIndexOf('\n', d.at - 2) + 1, d.at);
    if (!d.quoted || !((CODE_FILE.test(docTarget(words)) && !line.includes('|')) || CODE_STDIN.test(textOf(words)))) continue;
    cuts.push([d.at, d.stop, edit(raw.slice(d.at, d.stop))]);
  }
  return cuts.length ? swap(raw, cuts) : raw;
}
// A quoted or escaped word is one word wherever it stands: rg x "a|b" ~ and rg x a\|b ~ search the home folder; that | is no pipe.
// Its separators and spaces become _. Read as written, and again with backtick spans blanked so the shell reader can split the rest.
// Only ever refuses more: what runs inside $( ) or backticks is judged by the other readings.
const asWords = (raw, blank) => {
  const flat = blank ? raw.replace(/`[^`]*`/g, (m) => '_'.repeat(m.length)) : raw, read = readShell(flat);
  return swap(flat, (read?.cmds || []).flatMap(({ words }) => words)
    .filter((w) => /["'\\]/.test(w.text) && /[;&|\n()]/.test(w.text)).map((w) => [w.at, w.end, w.text.replace(/\$\(/g, '__').replace(/[;&|()\s]/g, '_')]));
};
// The script a shell runs with -c (sh -c 'rg x "a|b" ~'), outer quotes taken off, and where its command starts; judged as a
// command of its own, from the folder the command has cd'd to by then.
const SHELL_NAME = /^(?:\/usr)?(?:\/bin\/)?(?:ba|z|da|k)?sh$/;
const shellScripts = (read) => (read?.cmds || []).flatMap(({ words }) => {
  const k = envPrefix(words);
  if (!SHELL_NAME.test(unquote(words[k]?.text || ''))) return [];
  const c = words.findIndex((w, j) => j > k && /^-[a-z]*c[a-z]*$/.test(w.text)), t = c > 0 ? words[c + 1]?.text : '';
  const m = /^'([^']*)'$/.exec(t || '') || /^"((?:[^"\\]|\\.)*)"$/s.exec(t || '');
  const at = words[0].at;
  return m ? [[m[0][0] === '"' ? m[1].replace(/\\(["\\$`])/g, '$1') : m[1], at]] : t ? [[t, at]] : [];
});
let shellDepth = 0;
// A quoted search pattern is one word: the | in grep -rE "a|b" admin isn't a pipe, so the folders named after it are what is searched.
// Only for the real tool, named bare or from a system bin folder (./grep may be anything), and with no backtick in the word (it runs).
// A command that may redefine what grep means (a function, alias, PATH, hash, eval, source) is judged by both readings.
export const SEARCH_REDEFINED = new RegExp(String.raw`\b(?:PATH|hash|alias(?:es)?|functions?|enable|eval|source|autoload)\b|\bpath\s*(?:\[[^\]]*\])?\s*\+?=|(?:^|[;&|\n({]\s*)\.\s+\S|(?:^|[^\w.\/-])(?:${[...PATTERN_FIRST].join('|')})\s*\(`);
// fd is left out: its -x/--exec runs the following words as a command.
const CUT_TOOLS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag']);
const SEARCH_BIN = /^\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?bin\//;
const PATTERN = '\uE001', SEARCH_LEAD = /^(?:do|then|else|time|!|\{)$/;
// Only the pattern is set aside: the -e/--regexp values (with the option, when written as one word, --regexp="a|b"), else the
// first operand. Every other word may be a folder.
function patternWords(args, tool) {
  const r = readOpts(tool, args.map((w) => w.text), true);
  if (r.given.length || r.supplied) return r.given.filter(([k]) => k < args.length).map(([k, from]) => ({ ...args[k], from }));
  return r.unsure || !r.ops.length ? [] : [{ ...args[r.ops[0]], from: 0 }];
}
// A word whose own text, read as commands, would be refused is never set aside: the shell may still run it.
export function wholePatterns(raw, read, hides = () => false) {
  const cuts = [];
  for (const { words } of read?.cmds || []) {
    let k = 0; while (words[k] && SEARCH_LEAD.test(words[k].text)) k++;
    const c = words[k]?.text;
    if (!c || !CUT_TOOLS.has(path.basename(c)) || (c.includes('/') && !SEARCH_BIN.test(c))) continue;
    // rg --pre runs a command on each file.
    if (words.slice(k + 1).some((w) => /^--pre(?:=|$)/.test(w.text))) continue;
    for (const w of patternWords(words.slice(k + 1), path.basename(c))) {
      const v = w.text.slice(w.from);
      if (/[;&|\n()]/.test(v) && /^(?:'[^']*'|"(?:[^"\\$`]|\\[\s\S]|\$(?!\())*")$/.test(v) && !hides(v.slice(1, -1))) cuts.push([w.at + w.from, w.end, PATTERN]);
    }
  }
  return cuts.length ? swap(raw, cuts) : raw;
}
// A whole quoted find predicate is interpreted by find, never expanded into shell operands.
function findPatterns(raw, read) {
  const cuts = [];
  for (const { words, depth } of read?.cmds || []) {
    let start = 0;
    while (SEARCH_LEAD.test(words[start]?.text)) start++;
    if (depth || words[start]?.text !== 'find') continue;
    for (let i = start + 2; i < words.length; i++) {
      const w = words[i];
      if (/^-(?:exec|execdir|ok|okdir)$/.test(w.text)) break;
      if (/^-i?(?:name|path|wholename)$/.test(words[i - 1].text) && /^(?:'[^']*'|"[^"$`\\]*")$/.test(w.text)) cuts.push([w.at, w.end, w.text.replace(/[*?\[\]{}]/g, 'X')]);
    }
  }
  return cuts.length ? swap(raw, cuts) : raw;
}

function literalGitText(raw) {
  const cmd = raw.trim();
  const doc = /^cat[ \t]+<<'([A-Za-z_]\w*)'[ \t]*\n([\s\S]*)$/.exec(cmd);
  if (doc) {
    const lines = doc[2].split('\n');
    if (lines.indexOf(doc[1]) === lines.length - 1) return 'cat';
  }
  if (/^echo[ \t]+'[^']*'$/.test(cmd)) return 'echo TEXT';
  const expression = /^node[ \t]+-p[ \t]+'([^']*)'$/.exec(cmd);
  if (expression) {
    try { if (Array.isArray(JSON.parse(expression[1]))) return 'node -p []'; } catch {}
  }
  const parts = cmd.match(/(?:'[^']*'|"[^"$`\\]*"|[^'";&|\n])+|&&|;|\n/g);
  if (!parts || parts.join('') !== cmd || parts.length % 2 === 0) return raw;
  const checked = [];
  for (const [i, part] of parts.entries()) {
    const line = part.trim();
    if (i % 2 ? /^(?:&&|;|\n)$/.test(part) : /^git[ \t]+(?:add|status)(?:[ \t]+[\w./-]+)*$/.test(line)) checked.push(part);
    else if (!(i % 2) && /^git[ \t]+commit[ \t]+-m[ \t]+(?:'[^']*'|"[^"$`\\]*")$/.test(line)) checked.push('git commit -m TEXT');
    else return raw;
  }
  return checked.join('');
}
// What a search with a whole pattern reads: every word but the pattern, and the current folder too unless one after the pattern is
// plainly a folder (not a flag, a flag's value, a redirect or a comment).
function patternOps(args) {
  const pat = args.findLastIndex((a) => a.includes(PATTERN)), rest = args.slice(pat + 1);
  const named = !rest.some((a) => a[0] === '#') && rest.some((a, k) => !/^-|[<>]/.test(a) && /[\w.~*$]/.test(a) && !(k && /^-[^=]*$|[<>]$/.test(rest[k - 1])));
  return [...args.filter((a) => !a.startsWith('-') && !a.includes(PATTERN)), ...(named ? [] : ['.'])];
}
// Text that names an upload but can't run: what a squiggle says to the harness CLI (task, suggest) and what it writes to a .md or
// .txt file. Set aside only when every command in there is one that can't run or copy text, with no substitution. The harness's own
// push verb is the approved way to upload: spelled out in full, that one word is set aside beside any command.
const HARNESS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'agents.mjs');
const SAYS = new Set(['task', 'suggest']), INERT = new Set(['cat', 'cd', 'date', 'echo', 'grep', 'head', 'ls', 'tail', 'true', 'wc']);
const INERT_GIT = new Set(['add', 'branch', 'commit', 'diff', 'log', 'rev-parse', 'show', 'status']);
const REUSED = /\$_|\$\{_|\b(?:alias|trap|eval|fc|functions|hash|enable|source|read|unset|PATH|path)\b|(?:^|[;&|\n])\s*\.\s|\b(?:node|cat)\s*\(|\bfunction\s+(?:node|cat)\b/;
export function withoutText(raw, read, cwd) {
  if (!read) return raw;
  const { cmds, docs } = read, shell = swap(raw, docs.map((d) => [d.at, d.stop, '']));
  // A note's quoted words are only written to a file, so words like 'read' or 'path' in them aren't shell.
  const notes = cmds.filter(({ words, depth }) => !depth && noteTarget(words)).flatMap(({ words }) => words.slice(1).filter((w) => QUOTED.test(w.text)).map((w) => [w.at, w.end, "''"]));
  if (REUSED.test(unquote(swap(raw, [...docs.map((d) => [d.at, d.stop, '']), ...notes])))) return raw;
  const cds = cmds.filter((c) => /^(?:cd|pushd|popd)$/.test(unquote(c.words[0].text))), to = cds[0]?.words[1]?.text || '';
  const dir = !cds.length ? cwd : cds.length === 1 && cds[0] === cmds[0] && /^\/[\w./-]+$/.test(to) ? to : '';
  const harness = (w) => w === HARNESS || (w === 'bin/agents.mjs' && !!dir && path.resolve(dir, w) === HARNESS);
  // $A, set once in the command, to the harness alone.
  const named = new Set();
  for (const { words } of cmds) {
    const m = words.length === 1 && /^([A-Za-z]\w*)=(["'])node ([\w./-]+)\2$/.exec(words[0].text);
    if (m && harness(m[3]) && shell.split(new RegExp(`\\b${m[1]}\\+?=`)).length === 2) named.add(`$${m[1]}`);
  }
  const verbAt = (words) => (words[0].text === 'node' && harness(words[1]?.text) ? 2 : named.has(words[0].text) ? 1 : 0);
  const writesDoc = new Set(docs.filter((d) => docTarget(cmds[d.cmd].words)).map((d) => d.cmd));
  const inert = !/\$\(/.test(shell) && cmds.every(({ words, depth }, k) => {
    const [a, b] = words;
    if (depth) return false;
    if (writesDoc.has(k) || noteTarget(words)) return true;
    if (words.some((w) => !/^["']/.test(w.text) && />/.test(w.text.replace(/^(?:\d|&)?>+(?:&\d|\/dev\/null)$/, '')))) return false;
    return verbAt(words) || INERT.has(a.text) || (words[envPrefix(words)].text === 'git' && INERT_GIT.has(words[envPrefix(words) + 1]?.text)) || (words.length === 1 && (named.has(`$${a.text.split('=')[0]}`) || /^\w+=[\w./-]*$/.test(a.text)));
  });
  const cuts = [];
  for (const { words, depth } of cmds) {
    const v = verbAt(words), verb = words[v]?.text;
    if (!v || depth) continue;
    if (verb === 'push' && v === 2 && words.length === v + 2 && /^[\w./~-]+$/.test(words[v + 1].text)) cuts.push([words[v].at, words[v].end, '_']);
    else if (inert && SAYS.has(verb)) for (const w of words.slice(v + 1)) if (/^(?:'[^']*'|"(?:[^"\\]|\\[\s\S])*")$/.test(w.text)) cuts.push([w.at, w.end, '_']);
  }
  // Every command here only reads, commits or writes notes, so nothing runs the note: its quoted words are text.
  if (inert) for (const { words } of cmds) if (noteTarget(words)) for (const w of words.slice(1)) if (QUOTED.test(w.text)) cuts.push([w.at, w.end, "''"]);
  if (inert) for (const d of docs) {
    const file = docTarget(cmds[d.cmd].words), name = path.basename(file);
    if (d.quoted && /[\w-]\.(?:md|txt)$/.test(file) && (raw.slice(0, d.at) + raw.slice(d.stop)).split(name).length === 2) cuts.push([d.at, d.stop, '']);
  }
  return cuts.length ? swap(raw, cuts) : raw;
}
export function commandReason(cmd, cwd = process.cwd(), home = os.homedir()) {
  if (String(cmd).length > MAX_COMMAND) return REASONS.long;
  if (bigBrace(cmd)) return REASONS.word;
  const raw = cmd, read = readShell(raw);
  const paths = findPatterns(raw, read), pathRead = paths === raw ? read : readShell(paths);
  if (fencedCommand(withoutDocs(paths, pathRead), cwd, home)) return REASONS.dirs;
  cmd = unquote(cmd);
  if (mentionsSsh(cmd, home) || (startsHome(cmd, cwd, home) && /(^|[\s=;&|(`])\.ssh\b/i.test(cmd)) || relReason(cmd, cwd, home) === REASONS.ssh) return REASONS.ssh;
  const dirs = cdDirs(cmd, cwd, home);
  const checked = literalGitText(raw);
  const plain = treeReason(cmd, cwd, home) && treeReason(unquote(paths), cwd, home), searched = wholePatterns(paths, pathRead, (t) => [t, ...t.split(/[;&|\n()]+/)].some((x) => treeReason(unquote(x).replace(/^[\s;&|()]+/, '').trim(), cwd, home)));
  const whole = searched !== paths && treeReason(unquote(searched), cwd, home);
  const words = [...new Set([asWords(raw, false), asWords(raw, true)])].map((d) => d !== raw && treeReason(unquote(d), cwd, home)).find(Boolean);
  let inner = '';
  if (shellDepth < 4) { shellDepth++; try { inner = shellScripts(read).map(([s, at]) => commandReason(s, cdDirs(unquote(raw.slice(0, at)), cwd, home).at(-1), home)).find(Boolean) || ''; } finally { shellDepth--; } }
  return (searched === paths ? plain : SEARCH_REDEFINED.test(raw) ? plain || whole : whole) || words || inner
    || (uploads(checked, dirs, checked === raw ? read : readShell(checked)) ? REASONS.push : '') || ownedWrite(cmd) || hookSkipReason(checked, dirs);
}

// Private data (config privateDirs, privateTools, privateRemote): folders, tools and remote machines only Claude squiggles may
// reach. The codex, cursor and pi guards add this check; Claude never does. Off until configured. Commands and paths, not prose.
REASONS.private = 'private data is Claude-only here: hand that part to a Claude squiggle through the lead';
const list = (v) => [].concat(v || []).map(String).map((s) => s.trim()).filter(Boolean);
export const privateRules = (cfg = {}) => ({ dirs: list(cfg.privateDirs), tools: list(cfg.privateTools), remote: !!cfg.privateRemote });
const REMOTE_SHELLS = ['ssh', 'scp', 'sftp', 'mosh', 'autossh'];
// This Mac's windows can show private data: the room's screen helper, its CLI verbs and macOS's own screencapture.
const SCREEN_GRAB = /\bscreencapture\b|screen-?reader|\bscreen\s+(?:capture|windows?)\b/i;
// A glob that can name the helper app or screencapture (bin/Scr*Reader.app, $(ls -d bin/S*.app)): any path segment, any case.
// Text can't stop a name built at run time (node -e '...'+'...'); this closes the literal globs only.
// A bare * names everything, so it is left to the rest of the fence.
const SCREEN_NAMES = ['screenreader.app', 'screenreader', 'screencapture'];
const screenSeg = (g) => {
  if (!/[*?[{]/.test(g) || /^[*?]+$/.test(g)) return false;
  try { const re = globRe(g.toLowerCase()); return SCREEN_NAMES.some((n) => re.test(n)); } catch { return true; }
};
const screenGlob = (w) => /[*?[{]/.test(w) && w.split('/').some(screenSeg);
const DB_CLIENTS = ['psql', 'pg_dump', 'mysql', 'mysqldump', 'mongosh', 'mongo', 'redis-cli'];
const DB_URL = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?):\/\/(?:[^@\/\s]*@)?([^\/:\s?'"]+)/gi;
const DB_DRIVER = /\b(?:pymongo|MongoClient|psycopg2?|mongoose\.connect|pg\.(?:Client|Pool)|redis\.(?:Redis|createClient))\b[\s\S]*\b(?:os\.environ|getenv|process\.env)\b|\b(?:os\.environ|getenv|process\.env)\b[\s\S]*\b(?:pymongo|MongoClient|psycopg2?|mongoose\.connect)\b/;
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\]|0\.0\.0\.0)$/i;
const HOST_ARG = /^(?:[\w.-]+@)?([\w.-]+):(?!\/\/)/;
const CODE_HOSTS = /^(github|gitlab|bitbucket)\.(com|org)$/i;
// ssh://host/path (and rsync://, git+ssh://): another machine by URL.
const URL_HOST = /^(?:ssh|rsync|git\+ssh|ssh\+git):\/\/(?:[^@/\s]+@)?([^/:\s]+)/i;
// A word naming another machine. host:path with a bare host (an ssh alias like prod:) counts only where a git refspec
// (main:main) can't stand: rsync and unison operands, git clone, ls-remote and remote add/set-url.
const remoteArg = (w, bare) => {
  const u = w.match(URL_HOST); if (u) return !CODE_HOSTS.test(u[1]);
  const m = w.match(HOST_ARG);
  return !!m && !CODE_HOSTS.test(m[1]) && !/^[a-z]$/i.test(m[1]) && (bare || /[.@]/.test(m[0] + m[1]));
};
const SHELLS = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'csh', 'tcsh', 'fish'];
const WRAPS = ['sudo', 'exec', 'env', 'nohup', 'time', 'command', 'builtin', 'xargs', 'timeout', 'nice', 'busybox', 'setsid', 'stdbuf', 'caffeinate', ...SHELLS, 'source', '.',
  'do', 'then', 'else', 'elif', 'if', 'while', 'until', '{', ')', '!'];
// Code hidden from the word-by-word check below. LEAD is what may stand before a program, as in that check's wrapper loop.
const SHELL = `(?:[^\\s;&|()<>]*/)?(?:${SHELLS.join('|')})`;
const lead = (words) => `(?:(?:\\w+=(?:"[^"\\n]*"|[^\\s";&|])*|-[^\\s;&|]+|\\d+[smh]?|(?:[^\\s;&|()<>]*/)?(?:${words.map((w) => w.replace(/[.{)!]/, '\\$&')).join('|')}))\\s+)*`;
const LEAD = lead(WRAPS), RUNS_TEXT = [...SHELLS, 'source', '.'];
// `echo 'ssh x' | nohup sh`, `| sh -s -- a`, `| sh 2>&1`, `| sh -`: the script is only on the pipe.
// `bash -o pipefail`, `bash --rcfile f`: options whose value is the next word.
// Each word is taken whole (the lookaheads), and an option's value can't be an option: two ways to split one run of words
// made these regexes exponential (20 repeats of -o -o took 48 s).
const SHELL_OPT = '\\s+[-+]\\w*[oO]\\s+[a-zA-Z][\\w-]*(?![\\w-])|\\s+--(?:rc|init-)file\\s+\\S+(?!\\S)';
const PIPED = new RegExp(`\\|&?[\\s(]*(?:[({](?:[^(){}]*[;&]\\s*|\\s*))?${LEAD}${SHELL}(?:(?:${SHELL_OPT}|\\s+-[^\\s<>]*(?![^\\s<>])|\\s*\\d*&?[<>]+[&|]?\\s*[^\\s;&|)'"<>]+(?![^\\s;&|)'"<>]))*(?:\\s+#.*)?\\s*(?:$|[;&|)])|(?:\\s+-\\S+)*\\s+-\\w*s\\b)`, 'm');
// `/bin/zsh -lc '...'`: the quoted text is the command, not data. The -c text is one shell word: `"rg -n "a" b"` is `rg -n a b`, and `'it'\''s'` is `it's`.
const C_BODY = `${SHELL}(?:${SHELL_OPT}|\\s+[-+]\\S+(?!\\S))*?\\s+-\\w*c\\w*\\s+((?:'[^']*'|"(?:[^"\\\\]|\\\\[\\s\\S])*"|\\\\[\\s\\S]|[^\\s;&|()<>'"\\\\])+)`;
const SHELL_C = new RegExp(`(?:^|[\\s;&|(])${C_BODY}`, 'g'), WRAPPED = new RegExp(`^\\s*${C_BODY}\\s*$`);
const shellBody = (m) => m[1].replace(/'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/g, (_, one, two, esc) => one ?? esc ?? two.replace(/\\([\s\S])/g, '$1'));
// plain() blanks what a double-quoted body runs, so bodies come from the raw text. Not those inside quotes, which are data, unless a substitution there runs them. A heredoc, escaped quote, $'' or # comment makes quotes unreliable: then all of them.
const spokenBodies = (raw) => {
  const shown = /<<|\\['"]|\$'|(?:^|\s)#/.test(raw) ? raw : raw.replace(/'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, (q) => (q[0] === '"' && /\$\(|`/.test(q) ? q : '\0'.repeat(q.length)));
  return [...raw.matchAll(SHELL_C)].filter((m) => shown[m.index] !== '\0');
};
// `$(echo ssh) box`, `"a $(echo ssh)" box`, `sh <(echo x)`, `sh -c "$(cat x)"`: the program or script only exists once it runs. Not `x=$(date)`, nor `sh -c "echo $(date)"`.
const BUILT = new RegExp(`(?:^|[;&|\\n(]|\\$\\()\\s*${LEAD}(?:<+\\s*)?[^\\s=);&|]*(?:\\$\\(|\`|<\\()|(?:^|[;&|\\n(]|\\$\\()\\s*${lead(WRAPS.filter((w) => !RUNS_TEXT.includes(w)))}"[^"\\n]*(?:\\$\\(|\`)`, 'm');
const SUBST = '\\$\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\)|`[^`]*`';
// Inside "a; $(x)" only the $(x) is code: the ; around it is text.
// A `case x in a)` closes SUBST early, so such a quote stays as it is.
const calmed = (q) => /\bcase\b/.test(q) ? q : q.split(new RegExp(`(${SUBST})`)).map((p, i) => (i % 2 ? p : p.replace(/[;&|\n]|(?<!\$)\(/g, ' '))).join('');
// Quoted text is data, unless it runs something: 'a|sh' goes, 's'h and "$(x)" stay.
const masked = (raw) => raw.replace(/\\\n/g, '').replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) =>
  q[0] === '"' && /\$\(|`/.test(q) ? calmed(q) : /[\s|;&()<>]/.test(q) ? 'Q' : q.slice(1, -1));
// A line feeding its heredoc to something that runs it: `bash <<'E'`, `$(sh <<'E'`, or a compound's closing `done <<'E'`.
const FED = new RegExp(`(?:^|[\\s;&|(/\`])(?:${[...SHELLS, 'source', 'eval', 'xargs', '\\.'].join('|')})(?=[\\s;&|)<\`]|$)|^\\s*(?:done|fi|esac|[})])`);
const HEREDOC = /<<(-?)\s*(?:'([\w.-]+)'|"([\w.-]+)"|\\([\w.-]+)|([\w.-]+))(?=[\s;&|<>]|$)/y;
// The command without the text the shell treats as data: `;&|(` in double quotes, and bodies of quoted heredocs nothing runs.
// Walks quotes as the shell does, so `echo '<<E'` or `# <<E` can't hide the lines after it. Anything unsure comes back whole.
function plain(raw) {
  if (/\(\(|\bcase\s+\S+\s+in\b/.test(raw)) return raw;
  const stack = [], waiting = [];
  let out = '', i = 0;
  while (i < raw.length) {
    const c = raw[i], top = stack.at(-1), two = raw.slice(i, i + 2);
    if (c === '\\') { out += two; i += 2; continue; }
    if (c === top) { stack.pop(); out += c; i++; continue; }
    if (two === '$(' || two === '${') { stack.push(two === '$(' ? ')' : '}'); out += two; i += 2; continue; }
    if (c === '`') { stack.push(c); out += c; i++; continue; }
    if (top === '"') { out += /[;&|\n(]/.test(c) ? ' ' : c; i++; continue; }
    if (c === "'" || two === "$'") {
      let end = i + (c === "'" ? 1 : 2);
      while (end < raw.length && raw[end] !== "'") end += c !== "'" && raw[end] === '\\' ? 2 : 1;
      out += raw.slice(i, end + 1); i = end + 1; continue;
    }
    if (c === '"' || c === '(') { stack.push(c === '"' ? c : ')'); out += c; i++; continue; }
    if (top !== '}' && c === '#' && (!i || /[\s;&|(]/.test(raw[i - 1]))) {
      const end = raw.indexOf('\n', i);
      if (end < 0) return out + raw.slice(i);
      out += raw.slice(i, end); i = end; continue;
    }
    if (top !== '}' && two === '<<') {
      if (raw[i + 2] === '<') { out += '<<<'; i += 3; continue; }
      HEREDOC.lastIndex = i;
      const m = HEREDOC.exec(raw);
      if (!m || waiting.length > 7) return raw;
      const line = raw.slice(raw.lastIndexOf('\n', i) + 1, (raw.indexOf('\n', i) + 1 || raw.length + 1) - 1);
      waiting.push({ tabs: !!m[1], end: m[2] ?? m[3] ?? m[4] ?? m[5], data: m[5] === undefined && !FED.test(unquote(line)) });
      out += m[0]; i += m[0].length; continue;
    }
    out += c; i++;
    if (c === '\n') for (const h of waiting.splice(0)) {
      let from = i, found = false;
      while (from < raw.length && !found) {
        const stop = raw.indexOf('\n', from), next = stop < 0 ? raw.length : stop;
        found = raw.slice(from, next).replace(h.tabs ? /^\t+/ : '', '') === h.end;
        from = next + 1;
      }
      if (!found) return raw;
      if (!h.data) out += raw.slice(i, from);
      i = from;
    }
  }
  return out;
}
// `p=dumps; cat ~/$p/a.txt`, `for p in a b`: the command read again with the values it set.
function expanded(text) {
  const sets = new Map(), add = (k, v) => { const had = sets.get(k) || sets.set(k, new Set()).get(k); for (const x of v) had.add(x); };
  for (const m of text.matchAll(/(?:^|[\s;&|(])(\w+)=([^\s;&|`$()<>"]+)(?=[\s;&|)]|$)/gm)) add(m[1], [m[2]]);
  for (const m of text.matchAll(/\bfor\s+(\w+)\s+in\s+([^;\n$`]+)/g)) add(m[1], m[2].trim().split(/\s+/));
  let out = [text];
  for (const [k, vals] of sets) {
    const use = new RegExp(`\\$(?:${k}\\b|\\{${k}\\})`, 'g');
    if (!out.some((t) => t.search(use) >= 0)) continue;
    out = out.flatMap((t) => [...vals].map((v) => t.replace(use, () => v)));
    // Past the cap the values aren't all read, so the command is judged with $p unknown, not on the first 32.
    if (out.length > 32) return [];
  }
  return out[0] === text ? [] : out;
}
// The text `expanded` reads: quotes dropped, except around a substitution, or x="a; $(date)" would read as two commands.
const keeping = (raw) => raw.split(/("(?:[^"\\]|\\.)*")/).map((p, i) => (i % 2 && /\$\(|`/.test(p) ? p : unquote(p))).join('');
// A variable or $(...) further along a path stands for anything, so it counts as a glob. `$root/x` at the start doesn't.
const starred = (p) => p.replace(/(?<=.)\$(?:\{[^}]*\}|\w+|$)/g, '*');
const WALKERS = ['rg', 'ag', 'fd', 'find', 'tree', 'tar', 'zip', 'du', '7z'];
const isGlob = (s) => /[*?[{]/.test(s);
export function privateReason(tool, input = {}, cwd = process.cwd(), home = os.homedir(), rules = {}) {
  const names = list(rules.dirs), tools = list(rules.tools).map((t) => t.toLowerCase()), remote = !!rules.remote;
  if (!names.length && !tools.length && !remote) return '';
  const t = String(tool || '').toLowerCase();
  if (tools.some((x) => t.includes(x))) return REASONS.private;
  const toHome = (p) => String(p).replace(homeArg(home), home);
  const spelled = names.map((d) => path.resolve(home, toHome(d)).toLowerCase()), dirs = names.map((d) => real(path.resolve(home, toHome(d))).toLowerCase());
  // Once per path for this one check: a repeated word mustn't cost a disk read each time.
  const hits = new Map(), hit = (p, from) => { const k = `${from}\0${p}`;
    if (!hits.has(k)) { const abs = path.resolve(from, toHome(p)); hits.set(k, [abs, real(abs)].some((a) => { a = a.toLowerCase(); return dirs.some((d) => a === d || a.startsWith(d + '/')); })); }
    return hits.get(k); };
  // A path that can name something inside a private folder ('in': ~/cl*/a, ~/**) or a parent of one ('above': ~, ~/work),
  // which only matters to something that walks down (grep -r, find, a Glob tool).
  // Remembered per call: a repeated word was walked against every private folder each time it appeared.
  const reached = new Map(), reach = (p, from) => { const k = `${from}\0${p}`; if (!reached.has(k)) reached.set(k, reachOnce(p, from)); return reached.get(k); };
  const reachOnce = (p, from) => {
    const gs = path.resolve(from, toHome(p)).toLowerCase().split('/').filter(Boolean); let out = '';
    // A glob can't be resolved, so it's held against both spellings: a home reached through a symlink differs from its real path.
    for (const d of new Set([...dirs, ...spelled])) {
      const ds = d.split('/').filter(Boolean); let i = 0, ok = true;
      for (; i < Math.min(gs.length, ds.length); i++) {
        if (gs[i] === '**') return 'in';
        let m; try { m = isGlob(gs[i]) ? globRe(gs[i]).test(ds[i]) : gs[i] === ds[i]; } catch { m = true; }
        if (!m) { ok = false; break; }
      }
      if (!ok) continue;
      if (gs.length >= ds.length) return 'in';
      out = 'above';
    }
    return out;
  };
  const walker = /glob|grep|find|search/i.test(t);
  const strings = []; const walk = (v, k) => { if (typeof v === 'string') strings.push([k, v]); else if (v && typeof v === 'object') for (const [k2, v2] of Object.entries(v)) walk(v2, Array.isArray(v) ? k : k2); };
  walk(input, '');
  for (const [k, s] of strings) {
    if (k === 'command' || k === 'cmd') { if (s.length > MAX_COMMAND) return REASONS.long; if (privateCommand(s, cwd, home, { hit, reach, remote, dirs }, 0)) return REASONS.private; continue; }
    const p = s.trim();
    if (!dirs.length || !p || p.includes('\n') || p.length >= 4096) continue;
    const r = reach(p, cwd);
    if (hit(p, cwd) || (r === 'in' && isGlob(p)) || (r === 'above' && walker)) return REASONS.private;
  }
  return '';
}
// One-line helpers (run() { echo "$1"; sh "$1"; }): each plain call is checked as the helper's body with the call's words for
// $1..$9. A helper used any other way ($(run x), run "$f" in a loop) stays as written, so its $1 still refuses.
function inlineHelpers(cmd) {
  for (const [line, name, body] of [...cmd.matchAll(/^[ \t]*(?:function[ \t]+)?([A-Za-z_]\w*)[ \t]*\(\)[ \t]*\{(.*)\}[ \t]*;?[ \t]*$/gm)]) {
    const lines = cmd.split('\n'), word = new RegExp(`(?<![\\w$-])${name}(?![\\w-])`);
    const calls = lines.map((l) => l.match(new RegExp(`^[ \\t]*${name}((?:[ \\t]+[\\w./~@:+,=-]+)*)[ \\t]*$`)));
    if (lines.filter((l) => word.test(l)).length !== 1 + calls.filter(Boolean).length) continue;
    cmd = lines.map((l, i) => l === line ? '' : calls[i] ? body.replace(/\$\{?([1-9])\}?/g, (_, n) => calls[i][1].trim().split(/[ \t]+/)[n - 1] ?? '') : l).join('\n');
  }
  return cmd;
}
// Does the command, before this point, write the script it runs? What's on disk then isn't what will run, so it can't be checked.
// A heredoc is exempt: its lines are read as part of the command.
// Where the first such write ends, so each script it runs compares against one pass of the command, not a rescan per segment.
const firstWrite = (cmd, base) => {
  if (!base) return Infinity;
  const re = new RegExp(`(?:>|\\btee\\s+(?:-a\\s+)?|\\b(?:cp|mv|ln)\\s[^;&|]*\\s|\\b(?:curl|wget)\\s(?:[^;&|]*\\s)?(?:-o|-O|--output)[\\s=]*)\\s*(?:[^\\s;&|()<>]*/)?${esc(base)}(?=[\\s;&|)]|$)`, 'g');
  let at = 0, end = Infinity;
  for (const l of cmd.split('\n')) { if (!l.includes('<<')) for (const m of l.matchAll(re)) end = Math.min(end, at + m.index + m[0].length); at += l.length + 1; }
  return end;
};
// /bin/sh is sh. System folders only: ~/bin/sh is a script and gets read as one.
const sysBin = (w) => w.replace(/^\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?s?bin\/(?=[^/]+$)/, '');
// Git reads private files out of history or the index without naming them: git log -p, git show <rev>, git grep, git diff, git cat-file,
// HEAD:private/a.md. So in a repo holding a private folder (or inside one) those are refused unless the output can't hold file
// contents or is limited to paths outside the fence. Other repos are untouched. Rough: a copy first gets round it.
// Subcommands are an allowlist: one not named below (range-diff, pack-objects, difftool) is refused there. Aliases, set in config
// or with -c, are read as what they run. Flags git gets from xargs, a substitution or a variable are unknown, so read as a patch.
const repoRoot = (dir) => { for (let d = real(dir); ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, '.git'))) return d; if (d === path.dirname(d)) return ''; } };
const holds = (root, dirs) => { const r = root.toLowerCase(); return !!r && dirs.some((d) => d === r || d.startsWith(r + '/') || r.startsWith(d + '/')); };
const NAMES_ONLY = /^(-s|--no-patch|--stat|--shortstat|--numstat|--name-only|--name-status|--summary)$/;
const PATCH = /^(-\w*[puc]\w*|-U\d*|--patch\S*|--unified\S*|--cc|--dd|--remerge-diff|--diff-merges\S*|--binary|--check|--word-diff\S*|--color-words\S*|--full-diff|-W|--function-context|-[GSL].*)$/;
const REV_PATH = /^[^:]*:(?!\/\/)(.+)$/;
// A real rev:path. Not :/text or HEAD^{/a:b}, which name a commit, nor :0:path, whose path REV_PATH misreads.
const REV_ONLY = /^(?!.*\^\{\/)[^-:][^:]*:.+/;
// Can't print or copy out a file's contents. worktree and stash are judged by their own forms below.
const GIT_SAFE = new Set(('add am apply bisect branch check-attr check-ignore checkout cherry cherry-pick clean commit config count-objects describe '
  + 'fetch for-each-ref gc hash-object help init ls-files ls-remote ls-tree merge merge-base mv name-rev notes prune pull push rebase remote repack '
  + 'replace rerere reset restore revert rev-list rev-parse rm shortlog show-branch show-ref sparse-checkout stash status submodule switch '
  + 'symbolic-ref tag update-index update-ref var verify-commit verify-tag version').split(' '));
// Where git is pointed by the environment: `GIT_DIR=x git log`, `env GIT_WORK_TREE=x`, `export GIT_DIR=x; git log`.
const GIT_ENV = /(?<![\w$])GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR)=("[^"]*"|'[^']*'|[^\s;&|()]*)/g;
// `-c alias.x="log -p"`, `-c 'alias.x=log -p'`: read from the raw command, where the quotes still hold the value together.
const GIT_ALIAS = /(?:^|\s)-c\s*(?:"alias\.([\w-]+)=([^"]*)"|'alias\.([\w-]+)=([^']*)'|alias\.([\w-]+)=("[^"]*"|'[^']*'|[^\s;&|()]*))/gi;
const gitAliases = (raw) => new Map([...raw.matchAll(GIT_ALIAS)].map((m) => [(m[1] ?? m[3] ?? m[5]).toLowerCase(), (m[2] ?? m[4] ?? m[6]).replace(/^(["'])(.*)\1$/, '$2')]));
// Config from the environment or --config-env can alias anything, so an unknown subcommand there is refused.
const GIT_CONFIG_ENV = /(?<![\w$])GIT_CONFIG(?:_PARAMETERS|_COUNT|_KEY_\d+|_VALUE_\d+|_GLOBAL|_SYSTEM)?=|--config-env\b/;
const gitEnv = (text) => [...text.matchAll(GIT_ENV)].map((m) => m[1].replace(/^(["'])(.*)\1$/, '$2'));
function gitHistory(ws, here, home, o, how = {}, depth = 0) {
  let dirs = here, blind = false, i = 1;
  for (; ws[i]?.startsWith('-'); i++) {
    const m = ws[i].match(/^(-[Cc]|--git-dir|--work-tree)(?:=(.*))?$/); if (!m) continue;
    const v = (m[2] ?? ws[++i] ?? '').replace(homeArg(home), home); if (m[1] === '-c') continue;
    if (/\$|^~/.test(v)) blind = true; else dirs = dirs.map((d) => path.resolve(d, v));
  }
  // GIT_DIR=x after -C is read from the -C folder.
  for (const v of how.env || []) { const p = v.replace(homeArg(home), home); if (/\$|`|^~|^$/.test(p)) blind = true; else dirs = [...dirs, ...dirs.map((d) => path.resolve(d, p))]; }
  const sub = ws[i], rest = ws.slice(i + 1), roots = dirs.map(repoRoot), inside = dirs.filter((d, k) => holds(roots[k], o.dirs));
  // rev:path starts at the repo root, not the cwd.
  if (rest.some((w) => { const p = w.match(REV_PATH)?.[1]; return p && [...dirs, ...roots.filter(Boolean)].some((d) => o.hit(p, d)); })) return true;
  // git clone ~/repo /tmp/c copies the private folder out, wherever it runs.
  if (sub === 'clone' && rest.some((w) => !w.startsWith('-') && dirs.some((d) => holds(repoRoot(path.resolve(d, w.replace(homeArg(home), home))), o.dirs)))) return true;
  if (!inside.length && !blind) return false;
  if (!sub) return false;
  if (/\$|`/.test(sub)) return true;
  // An alias: read what it runs. A shell alias (!cmd) could print anything.
  if (!BUILTIN.has(sub.toLowerCase()) && !GIT_SAFE.has(sub)) {
    const name = sub.toLowerCase();
    if (how.config) return true;
    const v = how.aliases?.get(name) ?? [...new Set(inside.length ? inside : dirs)].map((d) => aliases(d).get(name)).find((x) => x != null);
    if (v == null) return true;
    if (v.trim().startsWith('!') || depth >= 10) return true;
    return gitHistory(['git', ...ws.slice(1, i), ...v.trim().split(/\s+/), ...rest], here, home, o, how, depth + 1);
  }
  if (['format-patch', 'archive', 'bundle', 'fast-export'].includes(sub)) return true;
  // A second checkout outside the repo holds every private file.
  if (sub === 'worktree') return !['list', 'prune', 'remove', 'lock', 'unlock', 'repair'].includes(rest[0]);
  if (sub === 'clone') return false;
  // Only rev:path words: each was just checked. git show HEAD:a <rev> still shows <rev>.
  const named = rest.filter((w) => !w.startsWith('-')), revOnly = !blind && named.length > 0 && named.every((w) => REV_ONLY.test(w));
  if (sub === 'cat-file') return !revOnly && !rest.some((w) => /^-[est]$/.test(w));
  // Read like log: names only until a patch flag. stash -u is a write, so only its read forms count.
  const logs = ['log', 'whatchanged', 'reflog', 'diff-tree', 'diff-index', 'diff-files', 'request-pull'].includes(sub) || sub === 'stash' && ['show', 'list'].includes(rest[0]);
  const patch = how.hidden || rest.some((w) => PATCH.test(w) || /\$|`/.test(w));
  const reads = ['show', 'diff', 'grep', 'blame', 'annotate'].includes(sub);
  if (!logs && !reads) return !GIT_SAFE.has(sub);
  if (logs && !patch) return false;
  if (sub !== 'grep' && !patch && (rest.some((w) => NAMES_ONLY.test(w)) || !logs && revOnly)) return false;
  const dash = rest.indexOf('--'), operands = named.slice(sub === 'grep' ? 1 : 0);
  const paths = dash >= 0 ? rest.slice(dash + 1) : operands.filter((w) => inside.some((d) => fs.existsSync(path.resolve(d, w))));
  return blind || !paths.length || paths.some((p) => /[*?[:]/.test(p) || inside.some((d) => o.hit(p, d) || o.reach(p, d)));
}
// `x=$(date) ssh box`, `case x in x) ssh box;; esac`: the program sits after a value or a pattern the segment split can't see past.
const ASSIGNED = new RegExp(`(^|[\\s;&|(])(\\w+=)((?:"(?:[^"\\\\$\`]|\\\\[\\s\\S]|${SUBST}|\\$(?!\\())*"|'[^']*'|${SUBST}|[^\\s;&|()<>"'\`$]|\\$(?!\\())*)`, 'gm');
const flat = (text) => (/\bcase\s+\S+\s+in\b/.test(text) ? text.replace(/\bcase\s+\S+\s+in\s+\(?[^;()\n]*\)|;;&?\s*\(?[^;()\n]*\)|;&\s*\(?[^;()\n]*\)/g, ';') : text)
  .replace(ASSIGNED, (m, at, key, value) => (/\$\(|`/.test(value) ? `${at}${key}S` : m));
// `... | xargs sh`, `xargs -I{} sh -c '{} box'`: the script or part of it comes in on stdin, so it can't be read here.
const XARGS_OPTS = '(?:^|[\\s;&|(/])xargs((?:\\s+-(?:[0oprtx]*[EIJLPRSadns]\\s*\\S+|[\\w-]+(?:=\\S*)?))*)\\s+';
const XARGS = new RegExp(`${XARGS_OPTS}${LEAD}${SHELL}(?=\\s|$|[;&|)])(.*)`, 'm'), XARGS_RUNS = new RegExp(`${XARGS_OPTS}${LEAD}(\\S+)`, 'gm');
// `-I %`, `-0J%`, `--replace=%`; `-i` and `--replace` alone mean {}.
const xargsMark = (opts) => opts.match(/\s(?:-[0oprtx]*[IJ]\s*|-i|--replace=)(\S+)/)?.[1] ?? (/\s(?:-i|--replace)(?![\w-])/.test(opts) ? '{}' : '');
function fedByXargs(text) {
  const m = text.match(XARGS);
  if (!m) return false;
  const mark = xargsMark(m[1]) || '{}';
  return m[2].includes(mark) || /^(?:\s+-\S+)*\s*(?:$|[;&|)])/.test(m[2]);
}
// `echo ssh | xargs -I{} {} box`: the program itself comes in on stdin.
function xargsProgram(text) {
  for (const [, opts, prog] of text.matchAll(XARGS_RUNS)) {
    const mark = xargsMark(opts);
    if (mark && prog.includes(mark)) return true;
  }
  return false;
}
// The same command in the spelling the checks read: `s\h` as `sh`, `function f {` as `() {`, `x+=1` and `x[0]=1` as `x=1`, `${p:-~/a}` as its default.
// Read as well as the original, not instead: `${p:-docs}` could still be anything else. Nesting too deep to unwrap comes back null.
function respelled(text) {
  let t = text.replace(/(?<!<<-?\s*)\\(?=[a-z])/gi, '').replace(/(^|[\s;&|({])function((?:\s+[^\s(){};&|]+)*)(\s+\{)?/g, (m, at, names, brace) => (brace ? `${at}() {` : m)) // takes the whole run of names in one match: retrying from each word is quadratic
    .replace(/(^|[\s;&|(])(\w+)(?:\[[^\]\n]{0,200}\]\+?|\+)=/g, '$1$2=');
  for (let i = 0; i < 8; i++) {
    const next = t.replace(/\$\{\w+:?[-=+]([^{}]*)\}/g, '$1');
    if (next === t) return t;
    t = next;
  }
  return null;
}
const NO_READ = ['echo', 'printf', 'test', '[', ':', 'export'], SYSTEM_VARS = ['HOME', 'PWD', 'TMPDIR'];
function privateCommand(cmd, cwd, home, o, depth, outer = '') {
  const raw = String(cmd), key = createHash('sha1').update([depth, cwd, depth ? '' : outer, raw].join('\0')).digest('base64');
  // flat() and expanded() come back to the same text: read it, and any script it runs, once. Hashed: V8 gives long strings of one length a single bucket.
  if ((o.seen ||= new Set()).has(key)) return false;
  o.seen.add(key);
  const text = inlineHelpers(unquote(raw)), here = [...new Set(places(text, cwd, home))];
  const wrote = new Map();
  // Code the fence can't read is refused once there is a folder or machine to protect. Tools alone are matched by name.
  const strict = o.remote || o.dirs.length > 0;
  const again = strict ? respelled(raw) : raw;
  if (again === null || again !== raw && privateCommand(again, cwd, home, o, depth, outer)) return true;
  const bare = strict ? plain(raw) : raw, code = masked(bare);
  if (strict && (PIPED.test(bare) || PIPED.test(code) || BUILT.test(code) || fedByXargs(bare) || xargsProgram(code))) return true;
  // plain() blanks the | in a double-quoted body, so a command that is only a wrapper is read from raw.
  const whole = strict ? raw.match(WRAPPED) : null;
  const bodies = !strict ? [] : whole ? [whole] : spokenBodies(raw);
  for (const m of bodies) if (privateCommand(shellBody(m), cwd, home, o, depth, `${outer}\n${bare}`)) return true;
  // Shell bodies were just read, so what follows looks at the rest of the line only.
  const rest = !strict ? bare : whole ? '' : bare.replace(SHELL_C, ' ');
  const level = strict ? flat(rest) : rest;
  if (level !== rest && privateCommand(level, cwd, home, o, depth, outer)) return true;
  const values = strict ? expanded(inlineHelpers(keeping(raw))) : [];
  // Words the shell will read as paths: not single-quoted text, nor double-quoted prose, but "$p/a b" still is.
  const cwdVars = [...raw.matchAll(/(?:^|[\s;&|(])(\w+)=\$\(pwd\)(?=[\s;&|)]|$)/gm)].map((m) => m[1]);
  const open = strict && !depth && o.dirs.length && !values.length ? unquote(bare.replace(/'[^']*'/g, 'Q').replace(/"(?!\$\{?\w+\}?\/)[^"]*"/g, 'Q')) : '';
  if (values.some((t) => privateCommand(t, cwd, home, o, depth, outer))) return true;
  if (o.remote) {
    if (DB_DRIVER.test(raw)) return true;
    for (const m of text.matchAll(DB_URL)) if (!LOCAL.test(m[1])) return true;
  }
  if (SCREEN_GRAB.test(text) || text.split(/[\s;|&()<>`"'\\]+/).some(screenGlob)) return true;
  // Each segment's program, past env assignments and wrappers: `grep ssh x.js` passes, `sudo ssh x` doesn't.
  // git with a substitution among its words: the split below cuts at it, so it is seen here.
  const gitHow = o.dirs.length && /(?<![\w./-])git\s/.test(text) ? { env: gitEnv(`${outer}\n${raw}`), aliases: gitAliases(raw), config: GIT_CONFIG_ENV.test(`${outer}\n${raw}`), hidden: /(?<![\w./-])git\s[^;&|\n()`]{0,400}(?:\$\(|`)/.test(text) } : {};
  for (const seg of text.split(/[;&|`\n(]|\$\(/)) {
    const ws = seg.trim().split(/\s+/).filter(Boolean); let viaShell = false, fed = false;
    while (ws.length && (/^\w+=/.test(ws[0]) || WRAPS.includes(sysBin(ws[0])) || /^-/.test(ws[0]) || /^\d+[smh]?$/.test(ws[0]))) {
      if ([...SHELLS, 'source', '.'].includes(sysBin(ws[0]))) viaShell = true;
      if (sysBin(ws[0]) === 'xargs') fed = true;
      ws.splice(0, viaShell && /^[-+]\w*[oO]$/.test(ws[0]) ? 2 : 1);
      // `sh < x.sh`, `bash <<< 'ssh x'`: what follows is the script.
      if (viaShell && ws[0]?.startsWith('<')) { ws[0] = ws[0].replace(/^<+/, ''); if (!ws[0]) ws.shift(); }
    }
    if (!ws.length) continue;
    const prog = ws[0].split('/').pop(), rest = ws.slice(1);
    if (strict && (prog === 'eval' || viaShell && /^\/dev\/(?:stdin|fd\/0)$/.test(ws[0]))) return true;
    // `$c "ls"`: a program held in a variable can't be checked. `sh $D/x.sh` too, in the command itself:
    // inside a script `$DIR/lib.sh` is everyday, and refusing it would stop ordinary scripts.
    if (strict && (/^\$/.test(prog) || !depth && /^\$/.test(ws[0].replace(/^\$\{?HOME\}?(?=\/)/, '')))) return true;
    // `cat $p/a`: a variable nothing here set, leading a path, could be anywhere. Same limit as above: the command itself, not scripts.
    // A value holding a substitution or a variable of unknown worth is no better than an unset variable: q=$(x); p=$q/a.
    const unset = `(?:\\$(?!\\{?(?:${[...SYSTEM_VARS, ...cwdVars].join('|')})\\b)|\`)`;
    if (open && !NO_READ.includes(prog) && rest.some((w) => { const m = w.match(/^[<>]*\$\{?(\w+)\}?\//); return m && open.includes(w) && (w.includes('/../') || !(SYSTEM_VARS.includes(m[1]) || cwdVars.includes(m[1]) || new RegExp(`(?:^|[\\s;&|(])${m[1]}=(?!"[^"]*${unset}|[^\\s;&|]*${unset})`, 'm').test(outer))); })) return true;
    if (o.remote) {
      if (REMOTE_SHELLS.includes(prog) && rest.join(' ') !== '-V') return true;
      if (prog === 'tailscale' && rest[0] === 'ssh') return true;
      const host = seg.match(/(?:^|\s)(?:-h|--host)(?:=|\s*)([^\s-]\S*)/);
      if (DB_CLIENTS.includes(prog) && host && !LOCAL.test(host[1])) return true;
      // rsync, git and unison reach another machine over ssh with host:path or an ssh:// URL (code hosts and drive letters excepted).
      if (['rsync', 'git', 'unison'].includes(prog)) {
        const bare = prog !== 'git' || rest.some((w) => ['clone', 'ls-remote'].includes(w)) || (rest.includes('remote') && rest.some((w) => ['add', 'set-url'].includes(w)));
        if (rest.some((w) => remoteArg(w, bare))) return true;
      }
    }
    if (o.dirs.length) {
      if (prog === 'git' && gitHistory(ws, here, home, o, { ...gitHow, hidden: gitHow.hidden || fed })) return true;
      // grep -r ~/work, find ~: a walk from a parent reaches the private folders under it.
      const flags = rest.filter((w) => /^-/.test(w)).join(' '), args = rest.filter((w) => !/^-/.test(w));
      const walks = WALKERS.includes(prog) || /(^|\s)--recursive\b/.test(flags)
        || (['grep', 'egrep', 'fgrep', 'chmod', 'chown'].includes(prog) && /(^|\s)-[a-zA-Z]*[rR]/.test(flags))
        || (prog === 'ls' && /(^|\s)-[a-zA-Z]*R/.test(flags)) || (['cp', 'rsync'].includes(prog) && /(^|\s)-[a-zA-Z]*[rRa]/.test(flags));
      const targets = /grep$/.test(prog) && args.length <= 1 || !/grep$/.test(prog) && !args.length ? [...args, '.'] : args;
      if (walks && here.some((dir) => targets.some((w) => o.reach(w, dir) === 'above'))) return true;
    }
    // A script run here gets the same check, two levels deep, found from every folder the command cd's to.
    // Its own $(dirname "$0") reads as the script's folder.
    if (depth < 2 && (viaShell || ws[0].includes('/') || /\.(sh|bash|zsh)$/.test(ws[0]))) {
      const rel = ws[0].replace(homeArg(home), home);
      if (strict && !depth && /^[\w.~\/-]+$/.test(rel)) {
        const base = path.basename(rel);
        if (!wrote.has(base)) wrote.set(base, firstWrite(text, base));
        if (wrote.get(base) <= text.lastIndexOf(seg)) return true;
      }
      for (const f of new Set(here.map((dir) => path.resolve(dir, rel)))) {
        // Opened without blocking and checked on the open file: a FIFO hung the guard with no CPU use, past its CPU limit, until
        // the client's hook timeout ran the tool. Its body is unknown, so anything but a regular file or folder refuses.
        const seen = (o.files ||= new Map()).get(f);
        let body = seen?.body ?? '', odd = seen?.odd ?? false;
        if (!seen) try { const fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); try { const st = fs.fstatSync(fd); odd = !st.isFile() && !st.isDirectory(); if (st.isFile() && st.size < 256 * 1024) body = fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); } } catch {}
        if (!seen) o.files.set(f, { body, odd });
        if (odd) return true;
        if (!body || body.includes('\0') || !(viaShell || new RegExp(`^#!.*\\b(${SHELLS.join('|')})\\b`).test(body))) continue;
        body = body.replace(/\$\(\s*dirname\s+(?:--\s+)?["']?\$\{?(?:0|BASH_SOURCE(?:\[0\])?)\}?["']?\s*\)|\$\{(?:0|BASH_SOURCE(?:\[0\])?)%\/\*\}/g, () => path.dirname(f));
        if (privateCommand(body, path.dirname(f), home, o, depth + 1)) return true;
      }
    }
  }
  if (!o.dirs.length) return false;
  // Each distinct word once: 1,000 copies of one long word cost 1,000 resolves and regex passes.
  const words = [...new Set(text.split(/[\s;|&()<>`]+/).filter(Boolean).flatMap((w) => braces(w)))];
  // `cat ~/te$(echo am)/alpha/a`: a substitution inside a path counts as a glob.
  const globs = strict ? masked(rest).replace(/["'\\]/g, '').replace(new RegExp(SUBST, 'g'), '*').split(/[\s;|&()<>=]+/).filter((w) => w.includes('*') && w.includes('/')) : [];
  if (here.some((dir) => globs.some((w) => o.reach(w, dir) === 'in'))) return true;
  return here.some((dir) => words.some((w) => w.split('=').some((part) => {
    const p = values.length ? part : starred(part);
    return p && (o.hit(p, dir) || (isGlob(p) && o.reach(p, dir) === 'in'));
  })));
}
// What the codex, cursor and pi guards call: the rules from <data dir>/config.json, read on every call so a change applies
// at once. No file: off. A file that can't be read: blocked, since the rules are unknown.
export const ROOM_PORT = 4327;
const dataDir = () => path.resolve(String(process.env.SQUIGGLES_HOME || '~/.squiggles').replace(/^~(?=\/|$)/, os.homedir()));
// Once a folder or machine is private, so are screen captures and ringed copies in runs/screens: they can show it.
export function savedRules(dir = dataDir()) {
  let r;
  try { r = privateRules(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'))); }
  catch (e) { return e.code === 'ENOENT' ? privateRules({}) : null; }
  return r.dirs.length || r.remote ? { ...r, dirs: [...r.dirs, path.join(dir, 'runs', 'screens')] } : r;
}
export function privateCheck(tool, input, cwd = process.cwd(), home = os.homedir(), dir = dataDir()) {
  const rules = savedRules(dir);
  return rules ? privateReason(tool, input, cwd, home, rules) : 'config.json in the data folder could not be read, so the private-data rules are unknown: fix it to go on';
}

// Claude in Chrome carries the user's saved login, so the room reads a Chrome page action as them. Every Chrome tool's input is read whole: batches nest
// URLs and scripts hold them. Any spelling of loopback shares the port, and a share host counts only while that share is offered. Read on every call, as above.
// Not seen: a room tab already open, a URL built at run time.
export const CHROME_TOOL = /^mcp__claude-in-chrome__/;
export function roomReason(input = {}, dir = dataDir()) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) ?? {}; }
  catch (e) { if (e.code !== 'ENOENT') return 'config.json in the data folder could not be read, so the room address is unknown: fix it to go on'; }
  const port = process.env.PORT || cfg.port || ROOM_PORT, hosts = [cfg.tailnet && 'ts\\.net', cfg.cloudflare && 'trycloudflare\\.com'].filter(Boolean);
  const room = new RegExp(`:0*${esc(String(port))}(?!\\d)${hosts.map((h) => `|\\.${h}(?![\\w-])`).join('')}`, 'i');
  return strings(input).some((t) => room.test(asChromeReads(t))) ? REASONS.room : '';
}
const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)]) : []);
// Chrome decodes a URL before it opens it, and a script decodes its own escapes: undo both, a few rounds deep, and fold wide dots and digits.
const code = (h) => { const n = parseInt(h, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; };
function asChromeReads(t) {
  for (let i = 0, was = ''; i < 5 && was !== t; i++) {
    was = t;
    t = t.replace(/%([0-9a-f]{2})/gi, (_, h) => code(h)).replace(/\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\})/gi, (_, a, b, c) => code(a || b || c));
  }
  return t.normalize('NFKC').replace(/[\u3002\uff61]/g, '.');
}

// Peer-private logs. Every squiggle's private/ folder is closed to the others; a squiggle marked private closes its journal
// and transcript too. The lead and the owner of the files pass, and so does a process that is no squiggle.
const metaOf = (root, id) => { try { return JSON.parse(fs.readFileSync(path.join(root, 'squiggles', id, 'squiggle.json'), 'utf8')); } catch { return null; } };
export function privatePaths(self, root = dataDir()) {
  if (!self || metaOf(root, self)?.lead) return [];
  let ids = []; try { ids = fs.readdirSync(path.join(root, 'squiggles')); } catch { return []; }
  return ids.filter((id) => id !== self).flatMap((id) => {
    const d = path.join(root, 'squiggles', id);
    return [path.join(d, 'private'), ...(metaOf(root, id)?.private === true ? [path.join(d, 'journal.md'), path.join(root, 'runs', `${id}.jsonl`)] : [])];
  });
}
// The room link keys: read only by the server, closed to every squiggle, the lead too. Only your own terminal (no id) reads them.
export const KEY_FILES = ['peers.json', 'hub.json', 'machines.json'];
export const keyPaths = (self, root = dataDir()) => (self ? KEY_FILES.map((f) => path.join(root, f)) : []);
// A glob reaches a closed path when its folders match all the way down; ** spans any number.
const globReaches = (gs, cs, i = 0, j = 0) => {
  if (j >= cs.length) return true;
  if (i >= gs.length) return false;
  if (gs[i] === '**') return globReaches(gs, cs, i + 1, j) || globReaches(gs, cs, i, j + 1);
  let ok; try { ok = globRe(gs[i]).test(cs[j]); } catch { ok = true; }
  return ok && globReaches(gs, cs, i + 1, j + 1);
};
// ${HOME:-x}, ${HOME%/}, ${HOME:+$HOME} and $(echo ~) all give the home folder: read them as $HOME and ~. $PWD is the folder
// cd'd to: read it as . so .. climbs from there.
const homeForms = (s) => s.replace(/\$\{HOME[^\w}][^{}]*\}+/g, '$HOME')
  .replace(/(^|[\s"'=@<>;&|(])\$(?:PWD|\{PWD\})(?=\/|["'\s]|$)/g, '$1.')
  .replace(/\$\(\s*(?:echo|printf\s+%s)\s+["']?(~|\$HOME|\$\{HOME\})["']?\s*\)|`\s*(?:echo|printf\s+%s)\s+["']?(~|\$HOME|\$\{HOME\})["']?\s*`/g, '~');
// $'...' (ANSI-C quotes) is plain quoted text once its escapes are decoded: $'\x70eers.json' is 'peers.json'. Inside "..." a $' or
// an apostrophe is a plain character, but $(...) and `...` start fresh quoting. Decoded text is quoted, so its spaces, newlines and
// globs are hidden: it stays one word that expands nothing. One left-to-right pass, so an unclosed $' can't go quadratic.
const C_ESC = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v' };
export const ansiC = (s) => {
  if (!s.includes("$'")) return s;
  let out = '', i = 0;
  const st = [{ dq: false, close: '', depth: 0 }], push = (f) => st.push({ dq: false, close: '', depth: 0, ...f });
  while (i < s.length) {
    const f = st.at(-1), c = s[i];
    if (c === '\\' && i + 1 < s.length) { out += s.slice(i, i + 2); i += 2; continue; }
    if (c === '$' && s[i + 1] === '(') { push({ close: ')' }); out += '$('; i += 2; continue; }
    if (c === '`') { if (f.close === '`') st.pop(); else push({ close: '`' }); out += c; i++; continue; }
    if (f.dq) { if (c === '"') st.pop(); out += c; i++; continue; }
    if (c === '"') { push({ dq: true }); out += c; i++; continue; }
    if (c === '(') f.depth++;
    if (c === ')') { if (f.depth) f.depth--; else if (f.close === ')') st.pop(); }
    if (c === "'") { const e = s.indexOf("'", i + 1); if (e < 0) return out + s.slice(i); out += s.slice(i, e + 1); i = e + 1; continue; }
    if (c !== '$' || s[i + 1] !== "'") { out += c; i++; continue; }
    let body = '', j = i + 2;
    for (; j < s.length && s[j] !== "'"; j++) {
      if (s[j] !== '\\' || j + 1 >= s.length) { body += s[j]; continue; }
      const m = s.slice(j + 1, j + 10).match(/^(?:x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|[^])/)[0];
      j += m.length;
      body += /^[xuU]./.test(m) ? String.fromCodePoint(Math.min(parseInt(m.slice(1), 16), 0x10ffff)) : /^[0-7]/.test(m) ? String.fromCharCode(parseInt(m, 8)) : C_ESC[m] ?? m;
    }
    out += "'" + hide(body.replace(/'/g, ''), '').replace(/[*?[]/g, '\uE00F') + "'"; i = j + 1;
  }
  return out;
};
// A name part names a closed one: exactly, or as a glob (op-tok*, pe?rs.json) that matches it.
const nameIs = (seg, name) => seg === name || (/[*?[]/.test(seg) && (() => { try { return globRe(seg).test(name); } catch { return true; } })());
// How specific a name part is: a glob scores the letters it spells out, less a leading dot and the extension, so *, p* and
// *.json score 0 or 1 and pe* scores 2. After an unknown folder, * and *.json are ordinary commands (ls *, git add *).
const specific = (seg, name) => {
  if (seg === name) return 9;
  const lit = seg.replace(/\[[^\]]*\]|[*?]/g, '');
  return (seg.startsWith('.') ? lit.slice(1) : lit).replace(/\.[^.]*$/, '').replace(/[^a-z0-9]/g, '').length;
};
// A key name ends at any character outside a file name: peers.json, and peers.json:1 name it. A glob keeps its [..].
const headPart = /^(?:[\w.*?-]|\[[^\]/]*\])*/;
const tailPart = (seg) => { let k = seg.length; while (k > 0 && /[\w.*?[\]-]/.test(seg[k - 1])) k--; return seg.slice(k); };
const unresolvedPart = (seg) => seg === '..' || /[$`)}*?[\]]|~[+-]/.test(seg);
// The index of the closed path whose last two parts follow a prefix the fence can't work out ($(printenv HOME), ${PWD%/*}, $H,
// ~+/.., a glob), or -1: refused whatever that prefix turns out to be, instead of listing more spellings of home. After cd into
// such a folder, a bare key name (the first nKeys entries) may be the key too. Word by word, so long commands stay linear.
const unresolvedClosed = (cmd, closed, nKeys = 0) => {
  const tails = closed.map((c) => c.toLowerCase().split('/').filter(Boolean).slice(-2));
  // /./ and // change nothing in a path: drop them before matching. Brace lists expand.
  const words = cmd.toLowerCase().split(/[\s;|&<>=]+/).flatMap((w) => braces(w)).map((w) => w.replace(/\/(?:\.\/)+/g, '/').replace(/\/{2,}/g, '/'));
  const blind = /(^|[\s;|&(])(cd|pushd)\s+[^\s;|&]*(?:[$`]|~[+-])/.test(cmd);
  for (const w of words) {
    const segs = w.split('/'), heads = segs.map((g) => g.match(headPart)[0]), dirs = segs.map(tailPart), first = segs.findIndex(unresolvedPart);
    for (const [i, [kd, kn]] of tails.entries()) {
      const two = (j) => nameIs(heads[j], kn) && nameIs(dirs[j - 1], kd) && specific(heads[j], kn) + specific(dirs[j - 1], kd) >= 2;
      if (first >= 0) for (let j = first + 2; j < segs.length; j++) if (two(j)) return i;
      // A name built from $ or ` (f=peers.json; cat $X/k/$f) in a key folder after an unknown prefix: any key may be meant.
      const n = segs.length - 1;
      if (i < nKeys && n >= 2 && first >= 0 && first <= n - 2 && /[$`]/.test(segs[n]) && nameIs(dirs[n - 1], kd) && specific(dirs[n - 1], kd) >= 1) return i;
      if (i >= nKeys || !blind || w.startsWith('/') || segs.length > 2) continue;
      const name = heads.at(-1), one = nameIs(name, kn) && specific(name, kn) >= 2;
      if (segs.length === 1 ? one : dirs[0] === '.' ? one : two(1)) return i;
    }
  }
  return -1;
};
// Every provider, Claude too, so it reads paths only. A folder above a closed file passes: grep -r from the repo has to keep
// working, so a walk isn't refused. The key folder is the exception: where the data folder is the checkout, search there
// (rg x, grep -r x .) is refused, since it prints the keys; search a subfolder. This keeps honest squiggles out; it isn't a sandbox.
export function peerReason(tool, input = {}, o = {}) {
  // One cache of resolved folders for the whole check: the key folder and closed-path checks resolve the same words.
  if (memo) return peerCheck(tool, input, o);
  memo = new Map();
  try { return peerCheck(tool, input, o); } finally { memo = null; }
}
function peerCheck(tool, input, o) {
  const self = o.self ?? process.env.AGENTS_ID, keys = o.closed ? [] : keyPaths(self, o.root), closed = [...keys, ...(o.closed || privatePaths(self, o.root))];
  if (!closed.length) return '';
  const home = o.home || os.homedir(), cwd = o.cwd || process.cwd(), low = closed.map((c) => c.toLowerCase()), segs = closed.map((c) => c.split('/').filter(Boolean)), seen = new Map();
  // The index of the closed path reached, or -1: the first keys.length entries are key files.
  const within = (a) => low.findIndex((c) => a === c || a.startsWith(c + '/'));
  const reach = (abs, p) => {
    const a = within(abs.toLowerCase()); if (a >= 0) return a;
    const b = within(real(abs).toLowerCase()); if (b >= 0) return b;
    return /[*?[{]/.test(p) ? segs.findIndex((c) => globReaches(abs.split('/').filter(Boolean), c)) : -1;
  };
  // The folder holding the keys: a recursive read or copy of it (grep -r, rg, tar c, cp -r), by name or by a glob spelling it, or a
  // file reader given a name in it built from $ or `, reaches every key at once, so it is refused as a key. Other commands (git, ls,
  // echo) and plain named files in it (config.json, tasks.json) stay open.
  const kd = keys.length ? path.dirname(keys[0]).toLowerCase().split('/').filter(Boolean) : [];
  const keyDir = (abs, p) => {
    const a = abs.toLowerCase().split('/').filter(Boolean), r = real(abs).toLowerCase().split('/').filter(Boolean), at = (s) => s.join('/') === kd.join('/');
    return at(a) || at(r) || (/[$`]/.test(p) && (at(a.slice(0, -1)) || at(r.slice(0, -1)))) || (/[*?[{]/.test(p) && a.length === kd.length && a.every((s, i) => s.startsWith('.') || !kd[i].startsWith('.')) && globReaches(a, kd));
  };
  const kdSeen = new Map(), atKeyDir = (p, from) => kd.length > 0 && braces(p).some((v) => {
    const abs = path.resolve(from, homeWord(v, home)), m = /[$`*?[]/.test(v) ? abs + '\0' + v : abs;
    if (!kdSeen.has(m)) kdSeen.set(m, keyDir(abs, v));
    return kdSeen.get(m);
  });
  // $(...) naming the folder ($(echo ~/k), $(cd ~/k && pwd)) stands for it, and $D for every value the command gives D.
  const subbed = (cmd) => cmd.replace(/\$\(([^()]*)\)/g, (m, s) => s.split(/[\s;&|<>]+/).find((w) => atKeyDir(w, cwd)) ?? m);
  // A name set only by NAME=v or for NAME in ... takes just those values; one set any other way (read, eval...) may be anything.
  // Read in one pass per command. Past 64 values a name keeps only those that could spell the folder or a key: a dot, slash,
  // ~, $ or glob, or the folder's or a key's name.
  const kdName = kd.at(-1) || '', keyNames = keys.map((k) => path.basename(k).toLowerCase());
  const maybeKey = (v) => /^[./]|[~$`*?[{\\]|\.\./.test(v) || v === '' || (v = v.toLowerCase()).includes(kdName) || keyNames.some((k) => v.includes(k));
  let known = null;
  const values = (w, cmd) => {
    const m = w.replace(/["']/g, '').match(/^\$(?:(\w+)|\{(\w+)\})(\/.*)?$/); if (!m) return [w];
    if (!known) {
      const set = new Map(), other = new Set(), add = (n, vs) => { if (!set.has(n)) set.set(n, new Set()); for (const v of vs) set.get(n).add(v); };
      for (const a of cmd.matchAll(/(?:^|[\s;&|(])(\w+)=([^\s;&|()<>]*)/g)) add(a[1], [a[2]]);
      for (const a of cmd.matchAll(/\bfor\s+(\w+)\s+in\s+([^;&|\n]*)/g)) add(a[1], a[2].trim().split(/\s+/));
      for (const a of cmd.matchAll(/\b(?:read|mapfile|readarray|getopts|select)\b([^;&|\n]*)/g)) for (const n of a[1].match(/\w+/g) || []) other.add(n);
      for (const a of cmd.matchAll(/\bprintf\s+-v\s*(\w+)/g)) other.add(a[1]);
      const any = /\b(declare|typeset|local)\b[^;&|\n]*\s-n\b|\beval\b/.test(cmd);
      known = new Map();
      for (const [n, vs] of set) { const list = [...vs]; known.set(n, [...(any || other.has(n) ? ['$' + n] : []), ...(list.length > 64 ? list.filter(maybeKey) : list)]); }
    }
    const n = m[1] || m[2];
    return (known.get(n) ?? ['$' + n]).map((v) => v + (m[3] || ''));
  };
  // D=~/k; cat $D/peers.json: a value the command gives names a key file.
  const isKey = (abs, p) => { const a = reach(abs, p); return a >= 0 && a < keys.length; };
  const verdict = new Map(), keyDirRead = (cmd) => {
    if (!kd.length) return false;
    known = null; verdict.clear();
    const sub = subbed(cmd), opened = namesOpened(sub);
    return !!eachCommand(sub, cwd, home, (name, args, cur, off) => {
    const listing = namesOnly(name, args);
    if (listing && !opened(off)) return '';
    // Piped on to something that opens them, the names listed are read: every folder it lists, . when it names none.
    let ops = walked(name, [...args]) ?? (FILE_READERS.has(name) ? readerOps(name, args) : []);
    if (listing) { // a redirect's file is no folder listed: 'ls > /tmp/l' lists .
      const named = args.filter((x, i) => !x.startsWith('-') && !/^\d*[<>&]/.test(x) && !/^\d*[<>&][<>&|]*$/.test(args[i - 1] || ''));
      ops = [...ops, ...(named.length ? named : ['.'])];
    }
    if (DEST_LAST.has(name) && ops.length > 1 && !(name === 'cp' && args.some((a) => /^-[a-zA-Z]*t|^--target-directory/.test(a)))) ops = ops.slice(0, -1);
    return ops.some((w) => {
      w = unhide(w);
      const k = cur + '\0' + w;
      if (!verdict.has(k)) verdict.set(k, values(w, cmd).some((v) => atKeyDir(v, cur) || (v !== w && isKey(path.resolve(cur, homeWord(v, home)), v))));
      return verdict.get(k);
    }) ? REASONS.keys : '';
    });
  };
  // Glob lists what its pattern matches: a wildcard whose fixed part is the folder, or a folder part globbing it, lists the keys.
  const globKeys = () => {
    if (tool !== 'Glob' || typeof input.pattern !== 'string' || !/[*?[{]/.test(input.pattern)) return false;
    const base = typeof input.path === 'string' && input.path.trim() ? homeWord(input.path.trim(), home) : cwd;
    const parts = path.resolve(base, homeWord(input.pattern, home)).split('/'), i = parts.findIndex((p) => /[*?[{]/.test(p));
    return atKeyDir(parts.slice(0, i).join('/') || '/', cwd) || atKeyDir(parts.slice(0, -1).join('/') || '/', cwd);
  };
  if (globKeys()) return REASONS.keys;
  let why = '';
  // only: 'keys' or 'peer' counts just that kind.
  const hit = (p, from, only) => {
    const abs = path.resolve(from, homeWord(p, home));
    if (!seen.has(abs)) seen.set(abs, reach(abs, p));
    const i = seen.get(abs);
    if (i < 0 || (only === 'keys' && i >= keys.length) || (only === 'peer' && i < keys.length)) return false;
    why = i < keys.length ? REASONS.keys : REASONS.peer;
    return true;
  };
  const found = [], walk = (v, k) => { if (typeof v === 'string') found[found.length] = [k, v]; else if (v && typeof v === 'object') Object.entries(v).forEach(([k2, v2]) => walk(v2, Array.isArray(v) ? k : k2)); };
  walk(input, '');
  // A command is read as written and with home's spellings rewritten: the rewrite drops what ${HOME:+...} held.
  const cmdKey = (k) => k === 'command' || k === 'cmd';
  for (const [k, s] of found.flatMap(([k, s]) => (cmdKey(k) ? [...new Set([s, homeForms(s), ansiC(homeForms(s))])] : [s]).map((t) => [k, t]))) {
    if (cmdKey(k)) {
      // A doc comment, and a lone * in code going into a script file, are no glob: the first for either kind, the * for the key files.
      // curl -d @f, -d@f and -F k=@f upload f: the word after the @ is a path too.
      const flat = (c) => c.replace(/["'\\]/g, '').split(/[\s;|&()<>=`]+/).filter(Boolean).flatMap((w) => braces(w))
        .flatMap((w) => (w.includes('@') ? [w, w.slice(w.indexOf('@') + 1)] : [w]));
      const read = readShell(s), whole = (edit) => withoutDocs(s, read, edit).replace(/\\\n/g, '');
      const joined = whole(), cmd = joined.replace(/["'\\]/g, ''), words = flat(joined), kwords = flat(whole(dropStars));
      const u = unresolvedClosed(cmd, closed, keys.length);
      if (u >= 0) return u < keys.length ? REASONS.keys : REASONS.peer;
      if (keyDirRead(hideQuoted(joined))) return REASONS.keys;
      for (const dir of new Set(places(cmd, cwd, home))) if (kwords.some((w) => hit(w, dir, 'keys')) || words.some((w) => hit(w, dir, 'peer'))) return why;
    } else if (tool === 'Grep' && k === 'path' && atKeyDir(s.trim(), cwd)) return REASONS.keys;
    else if (!s.includes('\n') && s.length < 4096 && s.trim() && hit(s.trim(), cwd)) return why;
  }
  return '';
}
