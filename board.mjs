// Goals (the whiteboard) and tasks (the sticky notes). Plain JSON files that the user, the lead and squiggles all edit.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, execFileSync as cpSync } from 'node:child_process';
import { timedSync } from './slow.mjs';
import { refSha, symRef, branchNames, remotesOf, badRefName } from './gitrefs.mjs';
import { NO_BARE } from './gitsafe.mjs';
const execFileSync = timedSync(cpSync);
import { promisify } from 'node:util';
import { hisStep, lineGap, toRewrite, lineRule, triedGap, withLead } from './needs.mjs';

const today = () => new Date(Date.now()).toISOString().slice(0, 10); // Date.now, so tests can set the clock
const TIERS = ['active', 'hold', 'todo', 'done'];
// waiting: on someone outside the team (customer, vendor), said in the note; blocked is for a teammate.
const STATUSES = ['todo', 'doing', 'review', 'waiting', 'blocked', 'done'];
// Blocked isn't a way to reach the user (config.userName, or "the user"): what they do goes where Review shows it.
export const namesUser = (text, name) => [name, 'the user'].filter(Boolean).some((n) => new RegExp(`(?<![\\p{L}\\p{N}_])${String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(String(text || '')));
const blockedRule = (name) => `blocked isn't for reaching ${name || 'the user'}: move it to waiting "${name || 'the user'}" and file what they do where Review shows it (task needs/after for a step, ask run for a command, pick ask for a decision)`;
// A BLOCKED turn report naming the user ends idle and says where requests go.
export const blockedReport = (st, name) => st?.status === 'blocked' && namesUser(st.note, name) ? { ...st, status: 'idle', note: `not BLOCKED: ${blockedRule(name)} | ${st.note}` } : st;
// Merge policy per goal. gated: a branch per task, merged from the Review tab. open: commit to main. Missing means gated.
const MERGE = ['gated', 'open'];
const expand = (p) => String(p || '').replace(/^~(?=$|\/)/, os.homedir());
// The commit a branch pointed at when it went to review: merge takes that, never a later tip.
export const realRepo = (p) => { try { return fs.realpathSync(expand(p)); } catch { return expand(p); } };
// Read from .git, no process; git only for a layout gitrefs doesn't know. Task edits stay sync, so two can't interleave.
const tipOf = (repo, branch) => {
  if (badBranch(branch)) return '';
  try { return refSha(expand(repo), `refs/heads/${branch}`); } catch {}
  try { return execFileSync('git', [...NO_BARE, ...at(repo), 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { stdio: 'pipe' }).toString().trim(); } catch { return ''; }
};
// A branch named after its task (t12-x, me/t12) is that task's alone, so every goal's repos are searched for it.
const ownBranch = (task) => !!task.branch && new RegExp(`(^|/)${task.id}(-|$)`).test(task.branch);
function pinTips(task, repos) {
  task.tips = {}; for (const r of new Set([task.repo, ...repos].filter(Boolean).map(realRepo))) { const sha = tipOf(r, task.branch); if (sha) task.tips[r] = sha; }
  if (!Object.keys(task.tips).length) delete task.tips;
}
// A branch name git takes as a branch, never as an option: git itself refuses to create -x, but update-ref can.
export const badBranch = (b) => { b = String(b || ''); return b.startsWith('-') || badRefName(b); };
const usable = (b) => { if (badBranch(b)) throw new Error(`${JSON.stringify(String(b))} is not a usable branch name: rename the branch`); return b; };
const hasBranch = (repo, branch) => !!tipOf(repo, branch);
// A review task names a branch. "repo:branch" pins the repo (a path or a goal repo's name); a bare branch is looked up in the goal's repos.
// task.host vouches only for the branch the hub fetched from that Mac; any other repo or branch drops it.
const where = (task) => `${task.repo || ''}:${task.branch || ''}`;
const unhost = (task, was) => { if (where(task) !== was) delete task.host; };
function resolveBranch(spec, goal) {
  const m = /^(.*?):([^:]+)$/.exec(String(spec || '').trim());
  let repo = m ? m[1] : '', branch = (m ? m[2] : String(spec || '')).trim();
  if (!branch) throw new Error('review needs a branch: task move <id> review [repo:]<branch> ["<test result>"]');
  usable(branch);
  const repos = goal?.repos || [];
  // A bare name (api) means the goal's repo of that name, else ~/<name>.
  if (repo && !/[/~]/.test(repo)) repo = repos.find((r) => path.basename(expand(r)) === repo) || `~/${repo}`;
  if (repo) { if (!hasBranch(repo, branch)) throw new Error(`no branch ${branch} in ${repo}`); return { repo, branch }; }
  if (!repos.length) return { branch };
  const found = repos.filter((r) => hasBranch(r, branch));
  // In several repos: one task across them. The first is the task's repo; merging takes every one.
  if (found.length) return { repo: found[0], branch };
  throw new Error(`branch ${branch} not found in ${repos.join(' ')}: commit on it first, or give repo:branch`);
}
// https://github.com/o/r for a repo whose origin is on GitHub (ssh, scp-style or https), else ''.
// The origin URL is kept a minute per repo: it was one sync git per review row each listing.
const origins = new Map();
function githubOf(repo) {
  const k = realRepo(repo), c = origins.get(k); if (c && Date.now() - c.at < 60000) return c.v;
  const v = githubOfNow(repo); origins.set(k, { v, at: Date.now() }); return v;
}
function githubOfNow(repo) {
  let u = ''; try { u = remotesOf(expand(repo)).find((r) => r.name === 'origin')?.urls[0] || ''; } catch { try { u = git(repo, ['remote', 'get-url', 'origin']); } catch { return ''; } }
  const m = u.match(/^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/(?:[^@/]+@)?github\.com\/)([^/]+)\/(.+?)(?:\.git)?\/?$/);
  return m ? `https://github.com/${m[1]}/${m[2]}` : '';
}
// Where git runs: -C for a checkout; --git-dir for a goal repo that is itself bare, which safe.bareRepository=explicit
// refuses to find from -C. Only a goal's own repo, and only one named *.git: a bare repo planted in a worktree, or in a
// goal folder that isn't a repo yet (core.worktree and drivers in its config), stays refused.
let goalRepos = () => [];
const isBare = (p) => /\.git$/i.test(realRepo(p)) && !fs.existsSync(path.join(p, '.git')) && fs.existsSync(path.join(p, 'HEAD')) && fs.existsSync(path.join(p, 'objects'));
const at = (repo) => { const p = expand(repo); return isBare(p) && goalRepos().includes(realRepo(p)) ? [`--git-dir=${realRepo(p)}`] : ['-C', p]; };
const git = (repo, args, opts = {}) => execFileSync('git', [...NO_BARE, ...at(repo), ...args], { stdio: 'pipe', encoding: 'utf8', maxBuffer: 32 << 20, env: { ...process.env, GIT_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0' }, ...opts }).trim();
// Async git for the merge listing: sync git per review branch froze the server for 17 s.
const pexec = promisify(execFile);
const gitA = async (repo, args) => (await pexec('git', [...NO_BARE, ...at(repo), ...args], { encoding: 'utf8', maxBuffer: 32 << 20, env: { ...process.env, GIT_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0' } })).stdout.trim();
const okA = (p) => p.then(() => true, () => false);
// Files that would conflict merging branch into base, [] if clean. merge-tree exits 1 on conflicts, file names after the tree id.
const conflictsA = (repo, base, branch) => gitA(repo, ['merge-tree', '--write-tree', '--name-only', base, branch]).then(() => [],
  (e) => { if (e.code !== 1) throw e; return String(e.stdout || '').split('\n\n')[0].split('\n').slice(1).filter(Boolean); });
async function baseOfA(repo) {
  try { return (await gitA(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).replace(/^origin\//, ''); } catch {}
  for (const b of ['main', 'master']) if (await okA(gitA(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]))) return b;
  throw new Error(`no main or master branch in ${repo}`);
}
// One lookup per repo per listing: many review branches share a repo.
const memo = () => { const m = new Map(); return (k, f) => (m.has(k) ? m : m.set(k, f())).get(k); };
// Every local and origin ref of a repo in one git call, once per listing: 85 review rows ran about 1,000 git
// processes and the Merge tab took 20-100 s under load. Map of refname to commit.
const refsA = (repo, q) => q(`refs ${realRepo(repo)}`, async () => new Map((await gitA(repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes/origin'])).split('\n').filter(Boolean).map((l) => l.split(' '))));
// What git says about a branch against its base never changes while both tips stay put, so it is kept across listings.
const facts = new Map();
const factsA = (key, f) => { if (facts.has(key)) return facts.get(key); if (facts.size > 2000) facts.clear(); const v = f(); facts.set(key, v); v.catch(() => facts.delete(key)); return v; };
// At most n at a time, results in order.
async function pool(items, n, f) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k]); } })); return out; }
// The branch a gated repo merges into: origin's default branch, else main, else master.
function baseOf(repo) {
  let head = ''; try { head = symRef(expand(repo), 'refs/remotes/origin/HEAD').replace(/^refs\/remotes\//, ''); } catch { try { head = git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']); } catch {} }
  if (head) return head.replace(/^origin\//, '');
  for (const b of ['main', 'master']) if (hasBranch(repo, b)) return b;
  throw new Error(`no main or master branch in ${repo}`);
}
// The branch a review branch was cut from: the local branch leaving the fewest commits to merge, if that is fewer
// than the default base leaves (a branch off a feature branch must not drag that branch into main). Task branches don't count.
const branchesOf = (repo) => { try { return branchNames(expand(repo)); } catch { return git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']).split('\n').filter(Boolean); } };
const rivals = (repo, branch, def) => branchesOf(repo).filter((b) => b !== branch && b !== def && !/^t\d+-/.test(b));
// Commits on branch that b lacks, by both tips, so a count never goes stale. countAhead fills it before a task edit:
// one git per local branch, all in one sync edit, froze the room.
const aheads = new Map();
const tipPair = (repo, b, branch) => { const x = tipOf(repo, b), y = tipOf(repo, branch); return x && y ? `${realRepo(repo)} ${x}..${y}` : ''; };
const keepAhead = (key, v) => { if (aheads.size > 5000) aheads.clear(); if (key) aheads.set(key, v); return v; };
async function countAhead(repo, branch) {
  try {
    const def = baseOf(repo);
    await pool([def, ...rivals(repo, branch, def)], 4, async (b) => { const key = tipPair(repo, b, branch); if (key && !aheads.has(key)) keepAhead(key, Number(await gitA(repo, ['rev-list', '--count', key.split(' ').pop()]))); });
  } catch {} // the edit itself says what is wrong
}
function detectBase(repo, branch) {
  const def = baseOf(repo), n = (b) => { const key = tipPair(repo, b, branch); return aheads.get(key) ?? keepAhead(key, Number(git(repo, ['rev-list', '--count', `${b}..${branch}`]))); };
  let best = def, min = n(def);
  for (const b of rivals(repo, branch, def)) {
    const k = n(b); if (k > 0 && k < min) { best = b; min = k; }
  }
  return best;
}
// Dates are UTC days (toISOString): count from that day's UTC midnight, never below 0.
const daysSince = (d) => (d ? Math.max(0, Math.floor((Date.now() - Date.parse(d + 'T00:00:00Z')) / 864e5)) : 0);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// Every harness worktree lives at ~/wt/<repo>-<task>.
export const WT = process.env.AGENTS_WT || path.join(os.homedir(), 'wt');
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
// Uncommitted changes in a worktree, not counting an untracked node_modules symlink (the usual way to share installs).
export const dirtyOfA = async (p) => (await gitA(p, ['status', '--porcelain'])).split('\n').filter(Boolean).filter((l) => !(/^\?\? node_modules\/?$/.test(l) && isLink(path.join(p, 'node_modules'))));
// Extra worktrees of a repo (not its main checkout): { path, branch, head, locked }.
// gitDir: repo is a git dir already resolved from a worktree's .git (a bare repo's), named outright. worktree list runs no driver.
const worktreesOfA = async (repo, gitDir) => { try { return parseWorktrees(gitDir ? (await pexec('git', [...NO_BARE, `--git-dir=${repo}`, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', maxBuffer: 32 << 20 })).stdout : await gitA(repo, ['worktree', 'list', '--porcelain'])); } catch { return []; } };
const parseWorktrees = (list) => {
  return list.split(/\n\n+/).slice(1).map((b) => ({ path: b.match(/^worktree (.+)$/m)?.[1], branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1] || '', head: b.match(/^HEAD (\w+)/m)?.[1]?.slice(0, 8) || '', locked: /^locked/m.test(b), prunable: /^prunable/m.test(b) })).filter((w) => w.path);
};
// Ignored files git worktree remove would delete without asking that nobody can rebuild: env files, keys, local secrets.
const SECRET = /^(\.env(\..+)?|\.dev\.vars|\.npmrc|\.netrc|credentials(\..+)?|secrets?(\..+)?|.+\.(pem|key|p8|p12|pfx|keystore|jks|mobileprovision))$/i;
const secretsOfA = async (p) => (await gitA(p, ['status', '--porcelain', '--ignored=matching', '--untracked-files=all'])).split('\n').filter((l) => l.startsWith('!! ')).map((l) => l.slice(3).replace(/\/$/, '')).filter((f) => SECRET.test(path.basename(f)));
// Worktrees on a branch or at one of the given paths: clean ones are removed (never --force), dirty, locked or holding ignored secrets (.env) kept; then prune.
// Off the event loop: removing a checkout of a big repo blocks for seconds.
async function dropWorktreesA(repo, branch, paths = []) {
  const out = { removed: [], kept: [] };
  for (const w of await worktreesOfA(repo)) {
    if (!((branch && w.branch === branch) || paths.includes(w.path))) continue;
    try {
      if (!fs.existsSync(w.path)) { out.removed.push(w.path); continue; }
      if (w.locked || (await dirtyOfA(w.path)).length || (await secretsOfA(w.path)).length) throw new Error('dirty');
      if (isLink(path.join(w.path, 'node_modules'))) fs.unlinkSync(path.join(w.path, 'node_modules'));
      await gitA(repo, ['worktree', 'remove', w.path]); out.removed.push(w.path);
    } catch { out.kept.push(w.path); }
  }
  try { await gitA(repo, ['worktree', 'prune']); } catch {}
  return out;
}
// branch -d, never -D: git refuses if it isn't merged. -d checks against HEAD, so run it where the base is checked out, else in a temp worktree.
async function deleteMergedA(repo, branch, into) {
  const base = into || await baseOfA(repo); if (!branch || branch === base || !(await okA(gitA(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])))) return false;
  if (Number(await gitA(repo, ['rev-list', '--count', `${base}..${branch}`])) > 0) return false;
  const onBase = (await gitA(repo, ['worktree', 'list', '--porcelain'])).split(/\n\n+/).find((b) => b.match(/^branch (.+)$/m)?.[1] === `refs/heads/${base}`)?.match(/^worktree (.+)$/m)?.[1];
  let tmp;
  try {
    let at = onBase;
    if (!at) { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-d-')); fs.rmdirSync(tmp); await gitA(repo, ['worktree', 'add', '--quiet', '--detach', tmp, base]); at = tmp; }
    await gitA(at, ['branch', '-d', branch]); return true;
  } catch { return false; } finally { if (tmp) { try { await gitA(repo, ['worktree', 'remove', tmp]); } catch {} try { await gitA(repo, ['worktree', 'prune']); } catch {} } }
}
const STOP = new Set('the a an and or of to in on for with is are be no not it its this that from at by as has have'.split(' '));
const words = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
// Review items carry an ask the user can read cold.
export const ASK_WORDS = 12;
export const plainAsk = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length >= ASK_WORDS;
export const ASK_RULE = `a review needs --ask "<plain words: what this is, why, and what the user decides>" (${ASK_WORDS}+ words, readable cold: no task ids or jargon without saying what they are)`;
// Two titles name the same thing when most of their words overlap (Jaccard over content words).
// Proactive: done tasks a squiggle filed for itself (by is its own id), finished at or after since.
// Its own idea: `idea` is stamped by the server on a note a squiggle filed in a turn nobody asked for (a scheduled wake).
// Not its own idea: filed for someone's request (asked: the user or the lead started that turn, or --asked), or older than the stamp.
export const askedFor = (t) => !!t.asked;
export const ownIdeas = (tasks, id, since) => { const t0 = Date.parse(since) || 0; return tasks.filter((t) => t.owner === id && t.by === id && t.idea && !askedFor(t) && t.status === 'done' && (t.finishedAt || 0) >= t0).map((t) => t.id); };
export function similar(a, b) { const x = words(a), y = words(b); if (!x.size || !y.size) return false; let i = 0; for (const w of x) if (y.has(w)) i++; return i / (x.size + y.size - i) >= 0.5; }
const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) freeze(v); } return o; };
export function createBoard(root, onChange, { userName, onConflict, whoIs, onSteps, leadFirst = () => false } = {}) {
  const GOALS = path.join(root, 'goals.json'), TASKS = path.join(root, 'tasks.json');
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const goals = () => { const g = read(GOALS, {}); for (const t of TIERS) { g[t] = g[t] || []; for (const x of g[t]) x.merge = x.merge === 'open' ? 'open' : 'gated'; } return g; };
  goalRepos = () => TIERS.flatMap((x) => goals()[x]).flatMap((g) => g.repos || []).map(realRepo);
  let lastNum = 0; // tasks.json `last` as of the newest read or write: saveTasks needn't parse the file again for it
  const tasks = () => { const d = read(TASKS, { tasks: [] }); lastNum = Math.max(lastNum, Number(d.last) || 0); return d.tasks; };
  // Read-only tasks: parsed once per change of tasks.json and frozen, so a wake or a tick over every squiggle
  // doesn't parse the whole file per caller. Callers that change tasks use tasks(), which always returns a fresh copy.
  let snap = null;
  const stamp = () => { try { const s = fs.statSync(TASKS); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return ''; } };
  const view = () => { const k = stamp(); if (!k) return Object.freeze([]); if (snap?.k !== k) snap = { k, t: freeze(tasks().map(marked)) }; return snap.t; };
  // rewrite: a step of the user's that breaks the line rule. Only on what is read, never saved.
  // lead 'pending': the lead hasn't passed it yet, so the user doesn't see it; steps from before the rule read that way too.
  const markSteps = (l) => l.map((x) => {
    const why = toRewrite(x), hold = !x.done && hisStep(x) && x.lead !== 'passed' && leadFirst();
    return why || hold ? { ...x, ...(why && { rewrite: why }), ...(hold && { lead: 'pending' }) } : x;
  });
  // gate is the server's word on the caller, never the request's: { free } for the user and the lead, else { by }. No gate is the harness itself.
  // fresh: the step is only now becoming the user's. A squiggle that rewords a passed step sends it back through the lead.
  function toLead(x, { gate, tried, asked }, how, fresh) {
    const { lead, tried: t0, asked: a0, by, ...plain } = x;
    if (!hisStep(x) || !leadFirst()) return plain;
    if (!gate || gate.free) return fresh ? { ...plain, lead: 'passed' } : x;
    if (fresh && !gate.by) throw Object.assign(new Error(`unlock to give ${userName || 'the user'} a step`), { code: 401, unlock: true });
    if (fresh) { const gap = triedGap({ tried, asked, by: gate.by, whoIs, user: userName }, how); if (gap) throw new Error(gap); }
    const cut = (s) => String(s || '').slice(0, 1000), from = gate.by || by;
    return { ...plain, lead: 'pending', tried: cut(tried || t0), asked: cut(asked || a0), ...(from && { by: from }) };
  }
  const marked = (t) => { for (const k of ['needs', 'after']) if (t[k]?.length) t[k] = markSteps(t[k]); return t; };
  const write = (f, v) => { fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); if (f === TASKS) snap = null; };
  const saveGoals = (g) => write(GOALS, g);
  // Ids never come back: tasks.json keeps the highest number ever handed out, so a dropped task's id stays retired.
  const num = (x) => parseInt(String(x.id).slice(1), 10) || 0;
  const lastId = (t) => (lastNum = Math.max(lastNum, ...t.map(num), 0));
  const saveTasks = (t) => write(TASKS, { last: lastId(t), tasks: t });
  // Merge steps name their owner: "Bea: …", "@ops …" or "Owner: …" (the user, or their name). whoIs(word, namesOnly) gives a squiggle id or 'owner'.
  // loose (steps filed before tags): the first squiggle named anywhere in the text.
  function tagStep(text, loose) {
    const m = whoIs && text.match(/^(\d+\.\s*)?@?([\w-]+)\s*:\s+|^(\d+\.\s*)?@([\w-]+)\s+/), w = m && whoIs(m[2] || m[4]);
    if (w) return { t: (m[1] || m[3] || '') + text.slice(m[0].length), who: w };
    for (const x of whoIs ? text.matchAll(loose ? /\b([A-Z][\w-]*)\b/g : /@([\w-]+)/g) : []) { const v = whoIs(x[1], loose); if (v) return { t: text, who: v }; }
    return { t: text };
  }
  // A step is a job someone does, never a permission. Only the opening verb counts: "open the page and press Approve" is a job.
  // A step tagged Owner is done from the Review tab with nothing else to go on: what's still unwritten in it, or ''.
  // A floor, not a proof: it catches the blanks a filer leaves; the prompt asks for the rest.
  const blankIn = (t) => { const m = t.match(/<[a-z][^<>\n]{0,40}>|\{\{[^}\n]*\}\}|\bYOUR_[A-Z]\w*|\b(?:TBD|TODO|FIXME)\b/); return m ? `${m[0]} is a blank: put the real value` : ''; };
  function stepGap(t) {
    const blank = blankIn(t); if (blank) return blank;
    if (/\b(generate|make up|come up with|pick|choose)\b[^.\n]*\b(secret|password|passphrase|token|key)\b/i.test(t)) return 'it leaves them to make a secret: file the exact command with ask run, or give it in More';
    if (/\bask \w+ (for|to)\b|\bsee (the )?(note|journal|thread|chat|docs?)\b|\b(details|instructions|values?|steps?) (is |are )?(in|on) (the )?(note|journal|thread|chat|docs?)\b/i.test(t)) return 'it points somewhere else: paste what they need into More';
    return '';
  }
  const fullStep = (t, id, list, n) => { const g = stepGap(t) || lineGap(t); if (g) throw new Error(`the owner does this step from the Review tab with nothing else to go on, and ${g}. ${lineRule(list, id, n, userName)}. If you can't yet, tag a squiggle to finish it, not Owner.`); };
  const APPROVAL = /^(\d+\.\s*)?(please\s+)?(approve|sign[- ]off|give (the|a|your) (go|ok|okay)\b|green[- ]?light|ok(ay)?\s+(the|this|running)\b|authori[sz]e)/i;
  const plainJob = (t, id) => { if (APPROVAL.test(t)) throw new Error(`a step is a job someone does, not a permission. For a yes or no from the owner: pick ask "<question>" "Yes" "No" --task ${id}, then file the job itself once they answer. A console click is a job: say it as one ("open <page> and press Approve")`); };
  // Each tagged squiggle hears its open steps; the user's stay theirs, in the Review tab. Untagged ones go to the task's owner to tag.
  const told = [];
  function tellSteps(task, list, only) {
    if (!onSteps) return;
    const per = new Map();
    (task[list] || []).forEach((x, i) => {
      if (x.done || (only && !only.includes(i)) || x.who === 'owner') return;
      const k = x.who || (task.owner && `?${task.owner}`); if (!k) return;
      per.set(k, [...(per.get(k) || []), { n: i + 1, t: x.t }]);
    });
    for (const [k, steps] of per) told.push(() => { try { onSteps({ id: task.id, title: task.title, list, who: k.replace(/^\?/, ''), untagged: k[0] === '?', steps }); } catch {} });
  }
  const flushTold = () => { for (const f of told.splice(0)) f(); };
  // Tag untagged steps (from older versions) once, from the names in them.
  if (whoIs) { const t = tasks(); let n = 0; for (const x of t) for (const k of ['needs', 'after']) for (const y of x[k] || []) if (!y.who && !y.done) { const g = tagStep(y.t).who ? tagStep(y.t) : tagStep(y.t, true); if (g.who) { Object.assign(y, g); n++; } } if (n) saveTasks(t); }

  // Agents edit these files directly too: any change on disk refreshes every open board.
  let timer;
  for (const f of [GOALS, TASKS]) {
    if (!fs.existsSync(f)) f === TASKS ? saveTasks([]) : saveGoals(goals());
    fs.watch(f, { persistent: false }, () => { clearTimeout(timer); timer = setTimeout(onChange, 120); });
  }

  function findGoal(g, id) {
    for (const t of TIERS) { const i = g[t].findIndex((x) => x.id === id); if (i >= 0) return { tier: t, i, goal: g[t][i] }; }
    throw new Error(`no goal ${id}`);
  }
  // One entry per repo: a quoted 'goal repos <id> "~/a ~/b"' is two repos, not one path.
  const repoList = (v) => [v ?? []].flat().flatMap((r) => String(r).split(/[\s,]+/)).filter(Boolean);
  const GOAL_FIELDS = ['title', 'owner', 'note', 'repos', 'merge', 'kind', 'due', 'tier'];
  function goalOp({ op, id, title, tier, owner, note, index, repos, merge, kind, due }) {
    const g = goals(), list = repoList(repos);
    // An area is an ongoing responsibility with no finish line; a goal finishes.
    if (kind !== undefined && !['goal', 'area'].includes(kind)) throw new Error('kind must be goal or area');
    if (merge !== undefined && !MERGE.includes(merge)) throw new Error(`merge must be one of ${MERGE.join(', ')}`);
    // Due (t83): YYYY-MM-DD shows on the goal card and the calendar; '' or clear removes it. It must round-trip: Date.parse reads Feb 30 as Mar 2.
    if (due === 'clear') due = '';
    if (due && !(/^\d{4}-\d{2}-\d{2}$/.test(due) && !isNaN(Date.parse(due)) && new Date(due).toISOString().slice(0, 10) === due)) throw new Error('due must be YYYY-MM-DD or clear');
    if (op === 'add') {
      if (!title) throw new Error('a goal needs a title');
      const goal = { id: slug(id || title), title, last_confirmed: today(), ...(owner ? { owner } : {}), ...(note ? { note } : {}), ...(list.length ? { repos: list } : {}), merge: merge || 'gated' };
      if (TIERS.some((t) => g[t].some((x) => x.id === goal.id))) goal.id += '-' + Date.now().toString(36).slice(-3);
      g[TIERS.includes(tier) ? tier : 'active'].push(goal); saveGoals(g); return goal;
    }
    const f = findGoal(g, id);
    if (op === 'drop') g[f.tier].splice(f.i, 1);
    else if (op === 'move') {
      if (!TIERS.includes(tier)) throw new Error(`tier must be one of ${TIERS.join(', ')}`);
      g[f.tier].splice(f.i, 1); f.goal.last_confirmed = today();
      g[tier].splice(index == null ? g[tier].length : Math.max(0, Math.min(index, g[tier].length)), 0, f.goal);
    } else if (op === 'confirm') f.goal.last_confirmed = today();
    else if (op === 'edit') {
      if (title != null) {
        if (!String(title).trim()) throw new Error('a goal needs a title');
        // 'goal edit <id> title <text>' once stored the word title.
        if (GOAL_FIELDS.includes(String(title).trim().toLowerCase())) throw new Error(`'${String(title).trim()}' is a field name, not a title: goal edit <id> title "<text>"`);
        f.goal.title = title;
      }
      if (owner !== undefined) { if (owner) f.goal.owner = owner; else delete f.goal.owner; }
      if (note !== undefined) { if (note) f.goal.note = note; else delete f.goal.note; }
      if (repos !== undefined) { if (list.length) f.goal.repos = list; else delete f.goal.repos; }
      if (merge !== undefined) f.goal.merge = merge;
      if (kind !== undefined) { if (kind === 'area') f.goal.kind = 'area'; else delete f.goal.kind; }
      if (due !== undefined) { if (due) f.goal.due = due; else delete f.goal.due; }
    } else throw new Error(`unknown goal op ${op}`);
    saveGoals(g); return f.goal;
  }

  // A worktree gets its own node_modules: a symlink to main's let npm ci in the worktree empty the main checkout.
  // An APFS clone (cp -c) copies no data and shares nothing after; old symlinks are swapped for one when the worktree is asked for again.
  async function ownModules(repo, at) {
    const src = path.join(expand(repo), 'node_modules'), dst = path.join(at, 'node_modules');
    if (fs.lstatSync(dst, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(dst);
    if (fs.existsSync(dst) || !fs.existsSync(src) || !fs.existsSync(path.join(at, 'package.json'))) return;
    try {
      await pexec('cp', ['-cR', src, dst]);
      // Some mains hold node_modules/node_modules -> main (left by an old ln -s); the copy must not point back.
      const self = path.join(dst, 'node_modules'); if (fs.lstatSync(self, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(self);
    } catch { fs.rmSync(dst, { recursive: true, force: true }); } // not APFS: the squiggle installs its own
  }
  // Checkouts run async (10-23): a sync worktree add froze every chat for a minute while Xcode builds loaded the disk.
  const adding = new Map();
  async function addWorktree(id, repo, at, br) {
    const have = (await worktreesOfA(repo)).find((w) => w.path === at || (w.branch === br && fs.existsSync(w.path)));
    if (!have) {
      fs.mkdirSync(WT, { recursive: true });
      await gitA(repo, hasBranch(repo, br) ? ['worktree', 'add', '--quiet', at, br] : ['worktree', 'add', '--quiet', '-b', br, at, baseOf(repo)]);
    }
    const p = have?.path || fs.realpathSync(at);
    await ownModules(repo, p);
    // Re-read: the board may have changed while git ran.
    const t = tasks(), task = t.find((x) => x.id === id);
    if (!task) throw new Error(`no task ${id}`);
    const was = where(task); task.repo = repo; task.branch = have?.branch || br; unhost(task, was); task.worktrees = [...new Set([...(task.worktrees || []), p])]; task.confirmed = today();
    saveTasks(t); return { ...task, path: p, created: !have };
  }
  // Worktrees a squiggle's open notes have or will get, by the names `task worktree` uses, so a sandbox can allow them
  // before they exist. Links are left out: they lead somewhere else.
  function worktreesFor(owner) {
    let base; try { base = path.join(fs.realpathSync(path.dirname(WT)), path.basename(WT)); } catch { return []; }
    const gs = TIERS.flatMap((x) => goals()[x]), out = new Set();
    for (const t of tasks()) {
      if (t.owner !== owner || t.status === 'done' || t.kind === 'suggestion') continue;
      const g = gs.find((x) => x.id === t.goal); if (g?.merge === 'open') continue;
      for (const repo of t.repo ? [t.repo] : g?.repos || []) out.add(path.join(base, `${path.basename(expand(repo))}-${t.id}`));
    }
    return [...out].filter((p) => !isLink(p) && !isLink(base)).sort();
  }
  function taskOp({ op, id, title, goal, owner, status, note, by, asked, idea, parent, split, titles, branch, act, text, n, who, repo: repoArg, evidence, why, ask, needAsk, bySquiggle, alert, size, step, gate, tried, askedOf, host }) {
    const t = tasks();
    // Suggestions: a squiggle notices something outside its task and files it for the lead, unowned and off every goal.
    // Similar titles (open or declined) count as the same suggestion. accept turns it into a normal task; decline closes it.
    if (op === 'suggest') {
      if (!String(title || '').trim()) throw new Error('a suggestion needs one line saying what you noticed');
      if (/^-{1,2}[a-z-]*$/i.test(String(title).trim())) throw new Error(`"${String(title).trim()}" is a flag, not a suggestion: suggest [--big] "<one line>" [evidence path or url]`);
      const same = t.find((x) => x.kind === 'suggestion' && (x.status !== 'done' || x.decision === 'declined') && similar(x.title, title));
      if (same) { if (by && by !== same.by && !(same.also || []).includes(by)) { same.also = [...(same.also || []), by]; saveTasks(t); } return { ...same, dup: true }; }
      const n = lastId(t) + 1;
      const task = { id: 't' + n, kind: 'suggestion', title: String(title).trim(), status: 'todo', created: today(), confirmed: today(), ...(by ? { by } : {}), ...(evidence ? { evidence: String(evidence).trim() } : {}), ...(size === 'big' ? { size: 'big' } : {}) };
      t.push(task); saveTasks(t); return task;
    }
    if (op === 'add') {
      if (!title) throw new Error('a task needs a title');
      const n = lastId(t) + 1;
      const task = { id: 't' + n, title, status: STATUSES.includes(status) ? status : 'todo', created: today(), confirmed: today(),
        ...(goal ? { goal } : {}), ...(owner ? { owner } : {}), ...(note ? { note } : {}), ...(by ? { by } : {}), ...(asked ? { asked: String(asked).slice(0, 40) } : idea ? { idea: true } : {}), ...(parent ? { parent } : {}), ...(split ? { split: true } : {}),
        ...(['serious', 'normal'].includes(alert) ? { alert, alertAt: Date.now() } : {}) };
      t.push(task); saveTasks(t); return task;
    }
    const task = t.find((x) => x.id === id);
    if (!task) throw new Error(`no task ${id}`);
    if (op === 'move' || op === 'drop') notMerging(id);
    // task worktree <id> [repo]: the only way a worktree is made. ~/wt/<repo>-<id> on the task's branch, recorded on the task.
    if (op === 'worktree') {
      const goal = task.goal ? TIERS.flatMap((x) => goals()[x]).find((g) => g.id === task.goal) : null;
      if (goal?.merge === 'open') throw new Error(`${goal.id} is an open goal: commit on main, no worktree`);
      const repos = goal?.repos || [], repo = repoArg || task.repo || (repos.length === 1 ? repos[0] : '');
      if (!repo) throw new Error(repos.length ? `say which repo: task worktree ${task.id} <${repos.join('|')}>` : `${task.id} has no repo: task worktree ${task.id} <repo>`);
      const name = path.basename(expand(repo)), at = path.join(WT, `${name}-${task.id}`), br = (task.repo && expand(task.repo) === expand(repo) && task.branch) || `${task.id}-${slug(task.title).slice(0, 30).replace(/-$/, '')}`;
      usable(br);
      if (!adding.has(at)) adding.set(at, addWorktree(task.id, repo, at, br).finally(() => adding.delete(at)));
      return adding.get(at);
    }
    // Big ideas: another squiggle backs or challenges an open suggestion in one line; one voice each, latest wins.
    if (op === 'back') {
      if (task.kind !== 'suggestion' || task.decision) throw new Error(`${task.id} is not an open suggestion`);
      const line = String(text || '').trim().slice(0, 300); if (!line) throw new Error(`say why, or the catch: suggestion back ${task.id} "<one line>"`);
      if (by && by === task.by) throw new Error(`${task.id} is your own idea: edit it with suggest, not back`);
      task.voices = [...(task.voices || []).filter((v) => v.by !== (by || 'owner')), { by: by || 'owner', text: line, at: today() }];
      saveTasks(t); return task;
    }
    if (op === 'accept' || op === 'decline') {
      if (task.kind !== 'suggestion') throw new Error(`${task.id} is not a suggestion`);
      if (task.decision) throw new Error(`${task.id} was already ${task.decision}`);
      if (op === 'accept') {
        const g = TIERS.flatMap((x) => goals()[x]).find((x) => x.id === goal); if (!g) throw new Error(`accept needs a goal: suggestion accept ${task.id} <goal> <owner>`);
        if (!owner) throw new Error(`accept needs an owner: suggestion accept ${task.id} ${goal} <owner>`);
        Object.assign(task, { goal, owner, decision: 'accepted', decidedBy: by || 'lead', decided: today(), confirmed: today() });
      } else {
        if (!String(why || '').trim()) throw new Error(`decline needs a reason: suggestion decline ${task.id} "<why>"`);
        Object.assign(task, { status: 'done', finished: today(), finishedAt: Date.now(), decision: 'declined', why: String(why).trim(), decidedBy: by || 'lead', decided: today() });
      }
      if (task.by) task.untold = true;
      saveTasks(t); return task;
    }
    if (op === 'split') {
      // One note becomes child notes that inherit its goal and owner; the parent stays as the umbrella.
      const list = (titles || []).map((x) => String(x).trim()).filter(Boolean);
      if (!list.length) throw new Error('split needs at least one subtask title');
      let n = lastId(t);
      const kids = list.map((title) => ({ id: 't' + ++n, title, status: 'todo', created: today(), confirmed: today(), parent: task.id,
        ...(task.goal ? { goal: task.goal } : {}), ...(task.owner ? { owner: task.owner } : {}), ...(by ? { by } : {}) }));
      t.push(...kids); delete task.split; task.confirmed = today();
      saveTasks(t); return { parent: task, subtasks: kids };
    }
    if (op === 'drop') { retire(task, true); t.splice(t.indexOf(task), 1); for (const k of t) if (k.parent === task.id) delete k.parent; }
    else if (op === 'move') {
      if (!STATUSES.includes(status)) throw new Error(`status must be one of ${STATUSES.join(', ')}`);
      if (status === 'waiting' && !String(note ?? (task.status === 'waiting' ? task.note : '') ?? '').trim()) throw new Error('waiting needs a note saying who or what it waits on (customer, vendor)');
      if (status === 'review') {
        const spec = branch || (task.repo ? `${task.repo}:${task.branch}` : task.branch);
        const goal = task.goal ? TIERS.flatMap((x) => goals()[x]).find((g) => g.id === task.goal) : null;
        Object.assign(task, resolveBranch(spec, goal)); task.reviewed = today();
        if (host) task.host = String(host); else delete task.host; // the Mac the branch came from
        const was = JSON.stringify(task.tips || {}); pinTips(task, reposFor(task, goal));
        if (task.shipped && JSON.stringify(task.tips || {}) !== was) delete task.shipped; // a sign-off covers the commit it saw
        try { const b = detectBase(task.repo, task.branch); if (b !== baseOf(task.repo)) task.base = b; else delete task.base; } catch {}
      } else if (branch) { const was = where(task); Object.assign(task, resolveBranch(branch, task.goal ? TIERS.flatMap((x) => goals()[x]).find((g) => g.id === task.goal) : null)); unhost(task, was); }
      if (status === 'blocked' && bySquiggle && namesUser(note ?? task.note, userName)) throw new Error(blockedRule(userName));
      // The ask: what this is, why, and what the user decides, readable cold. Squiggles can't put a branch in review without one.
      if (ask !== undefined) { if (String(ask).trim()) task.ask = String(ask).trim(); else delete task.ask; }
      if (status === 'review' && needAsk && !plainAsk(task.ask)) throw new Error(ASK_RULE);
      if (status === 'review') for (const l of ['needs', 'after']) (task[l] || []).forEach((x, i) => { const why = toRewrite(x); if (why) throw new Error(`${l} step ${i + 1} on ${task.id} is the owner's and ${why}. ${lineRule(l, task.id, i + 1, userName)}. New line: task ${l} ${task.id} edit ${i + 1} "<line>"`); });
      if (status === 'review' && task.status !== 'review') tellSteps(task, 'needs');
      if (status !== task.status) task.since = Date.now(); // stuck.mjs ages a note from here: a re-note isn't movement
      task.status = status; task.confirmed = today(); if (status === 'done') Object.assign(task, { finished: today(), finishedAt: Date.now() }); else { delete task.finished; delete task.finishedAt; }
      if (note !== undefined) task.note = note;
      if (status === 'done') retire(task);
    } else if (op === 'confirm') task.confirmed = today();
    // task ship <id> [note]: a guardian signs off on the reviewed commit; refused once the branch moved past it.
    else if (op === 'ship') {
      if (task.status !== 'review' || !task.branch) throw new Error(`${task.id} is not in review on a branch`);
      const goal = goalOf(task.goal);
      if (!task.tips) pinTips(task, reposFor(task, goal));
      for (const [r, want] of Object.entries(task.tips || {})) { const now = tipOf(r, task.branch); if (now !== want) throw new Error(`${task.branch} moved since review (${want.slice(0, 7)} → ${now ? now.slice(0, 7) : 'gone'}) in ${r}: ${task.owner || 'the owner'} moves it to review again, then you review that`); }
      const sha = task.tips?.[realRepo(task.repo)] || '';
      if (!sha) throw new Error(`branch ${task.branch} is gone from ${task.repo}`);
      task.shipped = [...(task.shipped || []).filter((x) => x.by !== (by || 'lead')), { by: by || 'lead', sha, date: today(), ...(String(note || '').trim() ? { note: String(note).trim() } : {}) }];
      task.confirmed = today();
    }
    // task base <id> <branch>|auto: the branch the Review tab merges into; auto re-detects, the default base clears it.
    else if (op === 'base') {
      if (!task.repo || !task.branch) throw new Error(`${task.id} has no branch yet`);
      if (!hasBranch(task.repo, task.branch)) throw new Error(`branch ${task.branch} is gone from ${task.repo}`);
      const b = branch === 'auto' || !branch ? detectBase(task.repo, task.branch) : String(branch);
      usable(b);
      if (b === task.branch) throw new Error('a branch cannot merge into itself');
      if (!hasBranch(task.repo, b)) throw new Error(`no branch ${b} in ${task.repo}`);
      if (b !== baseOf(task.repo)) task.base = b; else delete task.base;
    }
    // The user's steps around the Merge button, { t, done } each: needs before merging (stacked tasks, deploy
    // order, syncs) and after merging (e.g. a one-time migration). A squiggle's own checks go on neither.
    else if (op === 'needs' || op === 'after') {
      const list = task[op] || [], i = Number(n) - 1, what = op === 'needs' ? 'need' : 'after-merge step';
      const filing = { gate, tried, asked: askedOf }, how = `task ${op} ${task.id} ${act}${act === 'add' ? '' : ` ${n}`} ${act === 'tag' ? 'owner' : '"Owner: <step>"'}`;
      if (act === 'add') {
        const t = String(text || '').trim();
        if (!t) throw new Error(op === 'needs' ? 'needs add "<owner>: <what they must do before merging>"' : 'after add "<owner>: <what they must do after merging>"');
        if (op === 'needs' && /^after\b/i.test(t)) throw new Error(`that is after merging: task after ${task.id} add "<owner>: <step>"`);
        const g = tagStep(t);
        if (whoIs && !g.who) throw new Error(`tag the step's owner first, a squiggle or Owner: task ${op} ${task.id} add "Owner: ${t.replace(/"/g, "'")}"`);
        plainJob(g.t, task.id);
        if (g.who === 'owner') fullStep(g.t, task.id, op, list.length + 1);
        list.push(toLead({ t: g.t, done: false, ...(g.who ? { who: g.who } : {}) }, filing, how, true));
        if (op === 'needs' ? task.status === 'review' : task.status === 'done') { task[op] = list; tellSteps(task, op, [list.length - 1]); }
      }
      else if (act === 'tag') {
        if (!list[i]) throw new Error(`no ${what} ${n} on ${task.id}`);
        const w = whoIs?.(String(who || '').replace(/^@/, '')); if (!w) throw new Error(`tag ${n} with a squiggle's id or name, or Owner`);
        if (w === 'owner') fullStep(list[i].t, task.id, op, i + 1);
        list[i] = toLead({ ...list[i], who: w }, filing, how, !hisStep(list[i]));
        if (op === 'needs' ? task.status === 'review' : task.status === 'done') { task[op] = list; tellSteps(task, op, [i]); }
      }
      // A new line for a step: its owner, More and place stay.
      else if (act === 'edit') {
        if (!list[i]) throw new Error(`no ${what} ${n} on ${task.id}`);
        const t = String(text || '').trim(), g = tagStep(t); if (!t) throw new Error(`${op} ${task.id} edit ${n} "<new line>"`);
        plainJob(g.t, task.id); const x = { ...list[i], t: g.t, ...(g.who && { who: g.who }) };
        if (hisStep(x)) fullStep(x.t, task.id, op, i + 1);
        list[i] = toLead(x, filing, how, !hisStep(list[i]));
      }
      // The full steps behind a one-line step: the Review tab shows them under More.
      else if (act === 'more') {
        if (!list[i]) throw new Error(`no ${what} ${n} on ${task.id}`);
        const m = String(text || '').trim(); if (m.length > 20000) throw new Error('more is 20000 characters at most');
        const blank = hisStep(list[i]) && blankIn(m); if (blank) throw new Error(`the owner does this step with nothing else to go on, and ${blank}`);
        if (m) list[i].more = m; else delete list[i].more;
        list[i] = toLead(list[i], filing, how, false);
      }
      // The lead's check: pass puts the step before the user, back hands it to the squiggle who should do it.
      else if (act === 'pass' || act === 'back') {
        if (gate && !gate.free) throw Object.assign(new Error('only the lead or the owner passes a step or sends it back'), { code: 403 });
        if (!list[i]) throw new Error(`no ${what} ${n} on ${task.id}`);
        if (step !== undefined && step !== list[i].t) throw new Error(`the steps on ${task.id} changed: look again`);
        if (!withLead(markSteps([list[i]])[0])) throw new Error(`step ${n} on ${task.id} isn't waiting on the lead`);
        if (act === 'pass') { fullStep(list[i].t, task.id, op, i + 1); list[i] = { ...list[i], who: 'owner', lead: 'passed' }; }
        else {
          const g = tagStep(String(text || '').trim());
          if (!g.who || g.who === 'owner' || !g.t) throw new Error(`say who should do it: task ${op} ${task.id} back ${n} "<squiggle>: <what to do>"`);
          plainJob(g.t, task.id);
          list[i] = toLead({ ...list[i], t: g.t, who: g.who }, filing, how, false);
        }
      }
      else if (act === 'done' || act === 'undo') { if (!list[i]) throw new Error(`no ${what} ${n} on ${task.id}`); if (step !== undefined && step !== list[i].t) throw new Error(`the steps on ${task.id} changed: look again`); list[i].done = act === 'done'; }
      else if (act === 'drop') { if (!list[i]) throw new Error(`no ${what} ${n} on ${task.id}`); list.splice(i, 1); }
      else if (act === 'clear') list.length = 0;
      else throw new Error(`${op} add|edit|done|undo|drop|tag|more|pass|back|clear`);
      if (list.length) task[op] = list; else delete task[op];
    }
    else if (op === 'edit') {
      for (const [k, v] of Object.entries({ title, goal, owner, note, asked, ask })) if (v !== undefined) { if (v) task[k] = v; else delete task[k]; }
      const was = where(task);
      if (branch !== undefined) { if (branch) Object.assign(task, resolveBranch(branch, task.goal ? TIERS.flatMap((x) => goals()[x]).find((g) => g.id === task.goal) : null)); else { delete task.branch; delete task.repo; } }
      unhost(task, was);
      if (parent !== undefined) { if (parent && parent !== task.id) task.parent = parent; else delete task.parent; }
      if (split !== undefined) { if (split === true || split === 'true') task.split = true; else delete task.split; }
      task.confirmed = today();
    } else throw new Error(`unknown task op ${op}`);
    saveTasks(t); flushTold(); return task;
  }

  // A finished or dropped task takes its worktrees with it: clean ones go, merged branches are deleted (-d). Dirty ones stay, and say so.
  // After the move is saved and off the event loop: removing a big checkout takes seconds. Skipped if the task came back meanwhile.
  const retiring = new Set();
  function retire(task, dropped) {
    if (!task.repo || (!task.branch && !task.worktrees?.length)) return;
    const { id, repo, branch, base, worktrees = [] } = task;
    const live = () => { const x = tasks().find((k) => k.id === id); return dropped ? !x : x?.status === 'done'; };
    const p = (async () => {
      await null; // taskOp saves the move first
      if (branch === (base || await baseOfA(repo))) return;
      if (!live()) return;
      const w = await dropWorktreesA(repo, branch, worktrees), gone = !w.kept.length && live() && await deleteMergedA(repo, branch, base);
      const t = tasks(), x = !dropped && t.find((k) => k.id === id);
      if (x) {
        const real = (q) => { try { return fs.realpathSync(q); } catch { return q; } }, out = new Set(w.removed.map(real)); // git names /private/var for /var
        x.worktrees = (x.worktrees || []).filter((q) => !out.has(q) && !out.has(real(q)) && fs.existsSync(q)); if (!x.worktrees.length) delete x.worktrees;
        if (w.kept.length) x.note = `worktree with uncommitted work kept: ${w.kept.join(', ')}${x.note ? ` — ${x.note}` : ''}`;
        saveTasks(t);
      }
      return { ...w, branchDeleted: gone };
    })().catch(() => {}).finally(() => retiring.delete(p));
    retiring.add(p);
  }
  // Resolves when every pending retire is done (tests, clean shutdown).
  const retired = () => Promise.all([...retiring]);
  // Every extra worktree in the goals' repos and every folder in the worktree dir, with the task that owns it. No live task = orphan.
  // plain: a folder there git can't place, its repo gone or never one. Listed so nothing there goes unseen; nothing removes it.
  async function worktrees() {
    let wtReal = WT; try { wtReal = fs.realpathSync(WT); } catch {}
    const t = tasks(), seen = new Set(), out = [], rc = {}, realOf = (r) => r ? (rc[r] ??= (() => { try { return fs.realpathSync(expand(r)); } catch { return ''; } })()) : '';
    const temp = (p) => /\/(merge-t\d+-|branch-d-)[^/]+$/.test(p); // the Review tab's own temp worktrees, gone in a moment
    const check = []; // rows whose dirty count is read at the end, several at once (one at a time, 134 took 9-43 s)
    const lists = new Map(); // real repo -> its worktree list, fetched several at once
    const fetch = (repo, gitDir) => { let real; try { real = fs.realpathSync(expand(repo)); } catch { return; } if (!lists.has(real)) lists.set(real, worktreesOfA(gitDir ? real : repo, gitDir)); }; // off the loop
    const scan = async (repo, gitDir) => {
      let real; try { real = fs.realpathSync(expand(repo)); } catch { return; } if (seen.has(real)) return; seen.add(real);
      fetch(repo, gitDir);
      for (const w of await lists.get(real)) {
        if (temp(w.path)) continue;
        const task = t.find((x) => x.status !== 'done' && ((x.worktrees || []).includes(w.path) || (w.branch && x.branch === w.branch && realOf(x.repo) === real))) || null;
        const missing = !fs.existsSync(w.path);
        out.push({ repo: real, path: w.path, branch: w.branch, head: w.head, dirty: 0, missing, home: w.path.startsWith(wtReal + '/'),
          task: task?.id || '', status: task?.status || '', owner: task?.owner || '', title: task?.title || '', orphan: !task });
        if (!missing) check.push(out.at(-1));
      }
    };
    const repos = TIERS.flatMap((x) => goals()[x]).flatMap((g) => g.repos || []);
    repos.forEach((r) => fetch(r)); // all lists start now; scan still walks them in goal order, so rows keep their order
    for (const repo of repos) await scan(repo);
    let folders = []; try { folders = fs.readdirSync(wtReal, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => path.join(wtReal, d.name)); } catch {}
    const listed = (p) => out.some((w) => w.path === p);
    for (const p of folders) {
      if (listed(p) || temp(p)) continue;
      if (fs.existsSync(path.join(p, '.git'))) { // the .git check: a bare folder must not resolve to a repo above the worktree dir
        try { const c = await gitA(p, ['rev-parse', '--path-format=absolute', '--git-common-dir']); await (path.basename(c) === '.git' ? scan(path.dirname(c)) : scan(c, true)); } catch {}
        if (listed(p)) continue;
      }
      const task = t.find((x) => x.status !== 'done' && (x.worktrees || []).includes(p)) || null;
      out.push({ repo: '', path: p, branch: '', head: '', dirty: 0, missing: false, home: true, plain: true, task: task?.id || '', status: task?.status || '', owner: task?.owner || '', title: task?.title || '', orphan: !task });
    }
    await pool(check, 6, async (r) => { try { r.dirty = (await dirtyOfA(r.path)).length; } catch {} });
    return out;
  }
  // The lead keeps one note listing orphan worktrees: refreshed when the list changes, done when there are none.
  async function orphanNotes() {
    const list = (await worktrees()).filter((x) => x.orphan), t = tasks(), cur = t.find((x) => x.status !== 'done' && x.owner === 'lead' && String(x.title).startsWith('Orphan worktrees'));
    const note = list.map((w) => w.plain ? `${w.path} (not a working worktree)` : `${w.path} (${path.basename(w.repo)}${w.branch ? ` ${w.branch}` : ' detached'}${w.dirty ? `, ${w.dirty} uncommitted` : ''})`).join('; ');
    if (!list.length) return cur ? taskOp({ op: 'move', id: cur.id, status: 'done', note: 'no orphan worktrees left' }) : null;
    const title = `Orphan worktrees: ${list.length} with no live task. Find each owner (task edit <id> branch repo:branch) or remove it if clean and merged. See: worktrees`;
    if (cur) return cur.note === note ? cur : taskOp({ op: 'edit', id: cur.id, title, note });
    // Filed under the goal that holds the first orphan's repo; no goal if none does.
    const goal = TIERS.flatMap((x) => goals()[x]).find((g) => (g.repos || []).some((r) => (() => { try { return fs.realpathSync(expand(r)); } catch { return ''; } })() === list[0].repo));
    return taskOp({ op: 'add', title, goal: goal?.id, owner: 'lead', by: 'harness', note });
  }

  // ---------- merge queue: review tasks of gated goals ----------
  const goalOf = (id) => (id ? TIERS.flatMap((x) => goals()[x]).find((g) => g.id === id) : null);
  // Repos a review branch may sit in: its goal's, and for a task-named branch every goal's.
  const reposFor = (task, goal) => [...(goal?.repos || []), ...(ownBranch(task) ? TIERS.flatMap((x) => goals()[x]).flatMap((g) => g.repos || []) : [])];
  // One repo's side of a review branch: base, ahead/behind, conflicts, log, links.
  async function repoInfo(repo, branch, q, into) {
    const r = { repo, branch };
    try {
      usable(branch); if (into) usable(into);
      const refs = await refsA(repo, q);
      if (!refs.has(`refs/heads/${branch}`)) throw new Error(`branch ${branch} is gone from ${repo}`);
      const base = into || await q(`base ${repo}`, () => baseOfA(repo));
      if (into && !refs.has(`refs/heads/${into}`)) throw new Error(`base branch ${into} is gone from ${repo}: task base <id> <branch>|auto`);
      r.tip = refs.get(`refs/heads/${branch}`);
      r.base = base; r.head = await q(`head ${repo}`, () => gitA(repo, ['rev-parse', '--abbrev-ref', 'HEAD']));
      const baseTip = refs.get(`refs/heads/${base}`) || await gitA(repo, ['rev-parse', base]);
      Object.assign(r, await factsA(`info ${realRepo(repo)} ${base}@${baseTip} ${branch}@${r.tip}`, async () => {
        const ahead = Number(await gitA(repo, ['rev-list', '--count', `${baseTip}..${r.tip}`])), behind = Number(await gitA(repo, ['rev-list', '--count', `${r.tip}..${baseTip}`]));
        return { ahead, behind, conflicts: ahead && behind ? await conflictsA(repo, baseTip, r.tip) : [],
          log: (await gitA(repo, ['log', '--format=%h %s', `${baseTip}..${r.tip}`])).split('\n').filter(Boolean) };
      }));
      r.conflicts = [...r.conflicts]; r.log = [...r.log];
      r.dirty = await q(`dirty ${repo}`, async () => (await gitA(repo, ['status', '--porcelain'])).split('\n').filter(Boolean).length);
      // Links, never a push: GitHub Desktop opens any local branch; the compare page only when origin already has it (as of the last fetch).
      const gh = githubOf(repo);
      if (gh) {
        r.desktop = `x-github-client://openRepo/${gh}?branch=${encodeURIComponent(branch)}`;
        const onRemote = refs.has(`refs/remotes/origin/${branch}`);
        if (onRemote) r.compare = `${gh}/compare/${base.replace(/^origin\//, '')}...${branch.split('/').map(encodeURIComponent).join('/')}`;
      }
    } catch (e) { r.error = String(e.message || e).split('\n')[0]; }
    return r;
  }
  // The goal's other repos carrying the same branch with commits to merge: one task, several repos.
  async function otherRepos(task, q) {
    const seen = new Set([realRepo(task.repo)]), out = [];
    for (const repo of reposFor(task, goalOf(task.goal))) {
      if (seen.has(realRepo(repo))) continue; seen.add(realRepo(repo));
      try { if (!(await refsA(repo, q)).has(`refs/heads/${task.branch}`)) continue; } catch { continue; }
      const o = await repoInfo(repo, task.branch, q);
      if (o.error || o.ahead > 0) out.push(o);
    }
    return out;
  }
  async function mergeInfo(task, q) {
    const goal = goalOf(task.goal), reviewed = task.reviewed || task.confirmed, age = daysSince(reviewed);
    const r = { id: task.id, title: task.title, goal: task.goal, goalTitle: goal?.title || '', owner: task.owner || '', repo: task.repo || '', branch: task.branch || '',
      result: task.note || '', ask: task.ask || '', ...(task.base ? { into: task.base } : {}), needs: task.needs || [], after: task.after || [], reviewed, age, stale: age >= 7 };
    if (!task.branch) return { ...r, error: 'no branch on the task' };
    if (!task.repo) return { ...r, error: 'no repo on the task: set it with task edit <id> branch repo:branch' };
    const { repo: _r, branch: _b, ...one } = await repoInfo(task.repo, task.branch, q, task.base);
    Object.assign(r, one);
    if (r.error) return r;
    // Reviewed commit: a branch that moved after review needs reviewing again before it merges.
    const pin = (o) => {
      const want = task.tips?.[realRepo(o.repo)]; if (!want || !o.tip) return;
      o.pin = want; if (o.tip !== want && !o.error) o.error = o.moved = `${o.branch} moved since review (${want.slice(0, 7)} → ${o.tip.slice(0, 7)}): review it again, then task move ${task.id} review`;
    };
    pin(r); r.sha = (r.pin || r.tip || '').slice(0, 7); if (task.shipped) r.shipped = task.shipped.map((x) => ({ ...x, sha: x.sha.slice(0, 7) }));
    const others = await otherRepos(task, q); others.forEach(pin);
    if (others.length) {
      r.others = others;
      const bad = others.find((o) => o.error);
      if (bad) r.error = `${path.basename(expand(bad.repo))}: ${bad.error}`;
      r.conflicts = [...r.conflicts, ...others.flatMap((o) => (o.conflicts || []).map((f) => `${path.basename(expand(o.repo))}: ${f}`))];
      const off = others.find((o) => o.head !== o.base && o.head === o.branch);
      if (off && !r.error) r.error = `${path.basename(expand(off.repo))} has ${off.branch} checked out: switch it away first`;
    }
    return r;
  }
  // The user merges every review branch: a gated goal's, and an open goal's when the work sits on a branch, not main.
  const needsUser = (t) => (goalOf(t.goal)?.merge || 'gated') === 'gated' || (!!t.branch && !/^(main|master)$/.test(t.branch));
  const inQueue = () => tasks().filter((t) => t.status === 'review' && needsUser(t));
  // Why a review branch no longer needs the Review tab, or '' if it still does. Never touches the branch.
  async function mergedOutside(task, q) {
    if (!task.repo || !task.branch || !fs.existsSync(expand(task.repo))) return '';
    try {
      const refs = await refsA(task.repo, q), tip = refs.get(`refs/heads/${task.branch}`);
      if (!tip) return 'branch gone';
      const base = task.base || await q(`base ${task.repo}`, () => baseOfA(task.repo));
      const tips = [[base, refs.get(`refs/heads/${base}`) || ''], [`origin/${base}`, refs.get(`refs/remotes/origin/${base}`) || '']];
      return await factsA(`outside ${realRepo(task.repo)} ${task.branch}@${tip} ${tips.map((x) => x.join('@')).join(' ')}`, async () => {
        // A branch nobody committed to sits on base too; only a moved branch can have been merged.
        const reflog = (await gitA(task.repo, ['reflog', 'show', '--format=%H', `refs/heads/${task.branch}`])).split('\n').filter(Boolean);
        if (reflog.length === 1) return '';
        for (const [b, bt] of tips) {
          if (!bt) continue;
          if (await okA(gitA(task.repo, ['merge-base', '--is-ancestor', tip, bt]))) return `merged outside into ${b}`;
          const cherry = (await gitA(task.repo, ['cherry', bt, tip])).split('\n').filter(Boolean);
          if (cherry.length && cherry.every((l) => l.startsWith('-'))) return `merged outside into ${b} (same patches)`;
        }
        return '';
      });
    } catch {}
    return '';
  }
  // Close review tasks whose branch was merged (or deleted) outside the Review tab.
  async function mergeSweep(q = memo()) {
    const closed = (await pool(inQueue(), 6, async (t) => ({ id: t.id, why: await mergedOutside(t, q) }))).filter((x) => x.why);
    if (!closed.length) return closed;
    // git first, off the loop ; then read, change and save the board in one sync step so no other write is lost.
    for (const c of closed) { const x = tasks().find((k) => k.id === c.id); if (x?.status === 'review') c.w = await dropWorktreesA(x.repo, x.branch, x.worktrees || []); }
    const t = tasks();
    for (const c of closed) {
      const x = t.find((k) => k.id === c.id), w = c.w; delete c.w;
      if (x?.status !== 'review' || !w) { c.why = ''; continue; } // moved while git ran
      x.worktrees = (x.worktrees || []).filter((p) => w.kept.includes(p)); if (!x.worktrees.length) delete x.worktrees;
      if (w.removed.length) c.worktrees = w.removed;
      const why = c.why + (w.kept.length ? `; worktree with uncommitted work kept: ${w.kept.join(', ')}` : '');
      x.status = 'done'; x.finished = today(); x.finishedAt = Date.now(); x.confirmed = today(); x.note = `${why}${x.note ? ` — ${x.note}` : ''}`;
    }
    saveTasks(t); return closed.filter((c) => c.why);
  }
  // Concurrent callers share one listing; git runs off the event loop, 6 branches at a time.
  let listing = null;
  // Steps come off the board last: git takes seconds, and a step ticked meanwhile must not come back open.
  const liveSteps = (list) => { const now = new Map(tasks().map((t) => [t.id, t])); return list.map((r) => { const t = now.get(r.id); return t ? { ...r, needs: markSteps(t.needs || []), after: markSteps(t.after || []) } : r; }); };
  const merges = () => listing ||= (async () => { const q = memo(); await mergeSweep(q); return liveSteps(await conflictSweep(await pool(inQueue(), 6, (t) => mergeInfo(t, q)))); })().finally(() => { listing = null; });
  // Auto send-back: a review branch that conflicts with its base goes back to doing with the files, and onConflict
  // tells the owner. Once per conflict: the same branch and base commits stay in review if resubmitted unchanged.
  async function conflictSweep(list) {
    if (!onConflict) return list;
    const sent = [];
    for (const r of list) {
      if ((r.error && r.error !== r.moved) || !r.conflicts?.length) continue; // moved since review still goes back for its conflicts
      let key; try { key = `${await gitA(r.repo, ['rev-parse', r.branch])} ${await gitA(r.repo, ['rev-parse', r.base])}`; } catch { continue; }
      const t = tasks(), x = t.find((k) => k.id === r.id);
      if (x?.status !== 'review' || x.conflictSent === key) continue;
      x.conflictSent = key; saveTasks(t);
      const note = `conflicts with ${r.base}: ${r.conflicts.join(', ')}. Merge ${r.base} into ${r.branch}, fix, test, move back to review`;
      taskOp({ op: 'move', id: r.id, status: 'doing', note: `sent back by the harness: ${note}` });
      sent.push(r.id); try { onConflict({ id: r.id, owner: r.owner, title: r.title, note }); } catch {}
    }
    return list.filter((r) => !sent.includes(r.id));
  }
  // Merging this task needs the user or the lead. No task: board.merge says so.
  const gated = (id) => { const t = tasks().find((x) => x.id === id); return !!t && needsUser(t); };
  function mergeTask(id) {
    const t = tasks().find((x) => x.id === id);
    if (!t) throw new Error(`no task ${id}`);
    if (t.status !== 'review') throw new Error(`${id} is ${t.status}, not in review`);
    return t;
  }
  async function mergeDiff(id) {
    const r = await mergeInfo(mergeTask(id), memo());
    if (r.error) throw new Error(r.error);
    const [stat, diff] = await Promise.all([['diff', '--stat'], ['diff']].map((a) => gitA(r.repo, [...a, '--no-ext-diff', '--no-textconv', `${r.base}...${r.branch}`])));
    return { ...r, stat, diff };
  }
  // Merge into the base branch without touching the user's checkout. Where the base is checked out (their checkout or a
  // worktree), merge there, but only after git merge-tree proves it conflict-free, so nothing is ever aborted over their
  // uncommitted work; git itself refuses if a dirty file would be overwritten. Otherwise merge in a temp worktree on the base.
  // Fast-forward when possible, a merge commit otherwise. A conflict is reported: send it back.
  // by: who merged or sent back, a human id from the page or a squiggle id from the CLI.
  // One merge per task at a time: a second click joins the running one. While it only reads, a send back
  // (or move, drop) still wins and the merge stops; once git starts writing they're refused until it ends.
  const merging = new Map(), writing = new Set();
  const mergeState = (id) => writing.has(id) ? 'writing' : merging.has(id) ? 'checking' : null;
  const notMerging = (id) => { if (writing.has(id)) throw new Error(`${id} is merging right now: try again when it finishes`); };
  function merge(id, by) {
    if (!merging.has(id)) merging.set(id, mergeNow(id, by).finally(() => { merging.delete(id); writing.delete(id); }));
    return merging.get(id);
  }
  async function mergeNow(id, by) {
    const task = mergeTask(id), r = await mergeInfo(task, memo());
    mergeTask(id); writing.add(id); // sent back while git read? stop here; otherwise lock it
    // Committed straight on the base (open goals, 'review main'): nothing to merge, it's already in.
    if (r.base && r.branch === r.base && !r.others?.length) {
      const t = tasks(), x = t.find((k) => k.id === id);
      x.status = 'done'; x.finished = today(); x.finishedAt = Date.now(); x.confirmed = today(); if (by) x.mergedBy = by;
      x.note = `already on ${r.base}${by ? `, closed by ${by}` : ''}${x.note ? ` — ${x.note}` : ''}`;
      tellSteps(x, 'after'); saveTasks(t); flushTold(); return { ...r, merged: [], task: x, worktrees: [] };
    }
    if (r.error) throw new Error(r.error);
    if (r.conflicts?.length) throw new Error(`conflicts merging ${r.branch} into ${r.base}: ${r.conflicts.join(', ')}: send it back`);
    // Every repo was checked above before any merges. If a later one still fails, the task stays in review and says which went in.
    const sides = [{ ...r, worktrees: task.worktrees || [] }, ...(r.others || []).map((o) => ({ ...o, worktrees: task.worktrees || [] }))];
    const done = [], removed = [], kept = [];
    for (const side of sides) {
      try { const m = await mergeRepo(id, side); done.push({ repo: side.repo, base: side.base, sha: m.sha }); removed.push(...m.removed); kept.push(...m.kept); }
      catch (e) {
        if (!done.length) throw e;
        const t = tasks(), x = t.find((k) => k.id === id), name = (p) => path.basename(expand(p));
        x.note = `partly merged: ${done.map((d) => `${name(d.repo)} ${d.base}@${d.sha}`).join(', ')}; ${name(side.repo)} failed: ${e.message}${x.note ? ` — ${x.note}` : ''}`;
        if (x.repo !== side.repo) x.repo = side.repo; // what's left to merge
        saveTasks(t); throw Object.assign(new Error(`${done.map((d) => name(d.repo)).join(', ')} merged; ${name(side.repo)} failed: ${e.message}`), { merged: done }); // what went in can still upload
      }
    }
    const t = tasks(), x = t.find((k) => k.id === id), main = done[0];
    const where = done.length > 1 ? done.map((d) => `${path.basename(expand(d.repo))} ${d.base}@${d.sha}`).join(', ') : `${main.base} at ${main.sha}`;
    x.status = 'done'; x.finished = today(); x.finishedAt = Date.now(); x.confirmed = today(); x.merged = done.map((d) => `${d.base}@${d.sha}`).join(' '); if (by) x.mergedBy = by;
    x.worktrees = (x.worktrees || []).filter((p) => kept.includes(p)); if (!x.worktrees.length) delete x.worktrees;
    const k = kept.length ? `; branch kept, worktree with uncommitted work: ${kept.join(', ')}` : '';
    x.note = `merged into ${where}${by ? ` by ${by}` : ''}${k}${x.note ? ` — ${x.note}` : ''}`;
    tellSteps(x, 'after'); saveTasks(t); flushTold(); return { ...r, sha: main.sha, merged: done, task: x, worktrees: removed };
  }
  // Merge one repo's side of a review branch into its base; returns { sha, removed, kept } worktrees.
  async function mergeRepo(id, r) {
    if (r.head === r.branch) throw new Error(`${r.repo} has ${r.branch} checked out: switch it away first`);
    const wts = (await gitA(r.repo, ['worktree', 'list', '--porcelain'])).split(/\n\n+/);
    const onBase = wts.find((b) => b.match(/^branch (.+)$/m)?.[1] === `refs/heads/${r.base}`)?.match(/^worktree (.+)$/m)?.[1];
    let sha, tmp, w;
    try {
      if (r.ahead > 0) {
        const what = r.pin || r.branch; // the reviewed commit, never a newer tip
        try { await gitA(r.repo, ['merge-tree', '--write-tree', r.base, what]); }
        catch (e) { throw new Error(/conflict/i.test(String(e.stdout || '') + String(e.stderr || '')) ? `conflicts merging ${r.branch} into ${r.base}: send it back` : String(e.stderr || e.message).trim().split('\n').pop()); }
        let at = onBase;
        if (!at) { tmp = fs.mkdtempSync(path.join(os.tmpdir(), `merge-${id}-`)); fs.rmdirSync(tmp); await gitA(r.repo, ['worktree', 'add', '--quiet', tmp, r.base]); at = tmp; }
        try { await gitA(at, ['merge', '--no-edit', ...(r.pin ? ['-m', `Merge branch '${r.branch}'`] : []), what]); }
        catch (e) {
          const out = (String(e.stdout || '') + String(e.stderr || '')).trim();
          throw new Error(/commit your changes or stash/i.test(out) ? `${r.base} is checked out at ${at} with uncommitted changes the merge would overwrite: commit or stash them, then merge again` : out.split('\n').filter(Boolean).slice(-3).join(' ') || 'merge failed');
        }
      }
      sha = await gitA(r.repo, ['rev-parse', '--short', r.base]);
      // A branch checked out in a worktree can't be deleted: remove clean worktrees first; a dirty one keeps the branch.
      // branch -d checks against HEAD, so run it where the base is checked out (the user's HEAD may be elsewhere).
      w = await dropWorktreesA(r.repo, r.branch, r.worktrees || []);
      if (!w.kept.length) {
        let at = onBase || tmp;
        if (!at) { tmp = fs.mkdtempSync(path.join(os.tmpdir(), `merge-${id}-`)); fs.rmdirSync(tmp); await gitA(r.repo, ['worktree', 'add', '--quiet', '--detach', tmp, r.base]); at = tmp; }
        await gitA(at, ['branch', '-d', r.branch]);
      }
    } finally { if (tmp) { try { await gitA(r.repo, ['worktree', 'remove', tmp]); } catch {} try { await gitA(r.repo, ['worktree', 'prune']); } catch {} } }
    return { sha, removed: w.removed, kept: w.kept };
  }
  // The author hears what became of their suggestions at their next wake, once.
  function suggestionNews(id) {
    if (!view().some((x) => x.kind === 'suggestion' && x.by === id && x.untold)) return [];
    const t = tasks(), mine = t.filter((x) => x.kind === 'suggestion' && x.by === id && x.untold); if (!mine.length) return [];
    for (const x of mine) delete x.untold; saveTasks(t);
    return mine.map((x) => x.decision === 'accepted' ? `${x.id} "${x.title}" accepted, on ${x.goal} for ${x.owner}` : `${x.id} "${x.title}" declined: ${x.why}`);
  }
  function mergeBack(id, note, by) {
    notMerging(id); mergeTask(id); if (!String(note || '').trim()) throw new Error('send back needs a note saying what to fix');
    return taskOp({ op: 'move', id, status: 'doing', note: `sent back${by ? ` by ${by}` : ''}: ${String(note).trim()}` });
  }

  // Count a branch's commits before the edit that needs them: taskOp is one sync step, so git inside it stops the room.
  async function warmBase({ op: kind, id, status, branch }) {
    const auto = kind === 'base' && (!branch || branch === 'auto');
    if (!auto && !(kind === 'move' && status === 'review')) return;
    try {
      const task = tasks().find((t) => t.id === id); if (!task) return;
      const goal = task.goal ? TIERS.flatMap((x) => goals()[x]).find((g) => g.id === task.goal) : null;
      const at = auto ? task : resolveBranch(branch || (task.repo ? `${task.repo}:${task.branch}` : task.branch), goal);
      if (at.repo && at.branch) await countAhead(at.repo, at.branch);
    } catch {} // the edit itself says what is wrong
  }
  // Branches the hub fetched from this Mac: pullBranch moves an existing hub branch only when one of these holds it.
  const hostedBy = (machine) => (repo, branch) => tasks().some((t) => t.host === machine && t.branch === branch && t.repo && realRepo(t.repo) === realRepo(repo));
  return { retired, goals, tasks, view, goalOp, taskOp, warmBase, hostedBy, suggestionNews, merges, mergeSweep, mergeDiff, merge, mergeState, gated, mergeBack, worktrees, worktreesFor, orphanNotes, TIERS, STATUSES, MERGE };
}
