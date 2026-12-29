// The server's git calls refuse a bare repo found from a folder (safe.bareRepository=explicit). A real bare repo
// still works: a worktree of one keeps its repo and branch, a goal repo that is bare lists its worktrees. The review
// diff runs no textconv or external diff driver a branch's .gitattributes picks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'baregoal-'))), wt = path.join(dir, 'wt');
process.env.AGENTS_WT = wt;
const { createBoard } = await import('../board.mjs');
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe', env }).toString().trim();
const put = (repo, f, s) => { fs.writeFileSync(path.join(repo, f), s); g(repo, 'add', f); g(repo, 'commit', '-q', '-m', f); };
const checkout = (name) => { const r = path.join(dir, name); fs.mkdirSync(r); g(r, 'init', '-q', '-b', 'main'); put(r, 'a', 'a\n'); return r; };
const bare = (name) => { const r = path.join(dir, name); execFileSync('git', ['clone', '-q', '--bare', checkout(`${name}-src`), r], { stdio: 'pipe', env }); return r; };
const mark = (n) => path.join(dir, `ran-${n}`);

fs.mkdirSync(wt);
const outside = bare('outside.git'), goal = bare('goal.git'), drivers = checkout('drivers');
g(outside, 'worktree', 'add', '-q', '-b', 'side', path.join(wt, 'outside-old'));
g(goal, 'worktree', 'add', '-q', '-b', 't1-x', path.join(wt, 'goal-t1'));
put(path.join(wt, 'goal-t1'), 'b', 'b\n');
g(drivers, 'checkout', '-q', '-b', 't2-y');
put(drivers, '.gitattributes', 'f diff=x\ng diff=y\n');
put(drivers, 'f', 'f\n'); put(drivers, 'g', 'g\n');
g(drivers, 'checkout', '-q', 'main');
fs.writeFileSync(path.join(drivers, '.gitattributes'), 'f diff=x\ng diff=y\n'); // git reads attributes from the checkout
g(drivers, 'config', 'diff.x.textconv', `touch ${mark('textconv')}; cat`);
g(drivers, 'config', 'diff.y.command', `touch ${mark('extdiff')}; true`);
// A goal folder that isn't a repo yet, where a turn planted bare metadata: no .git name, a config that points
// core.worktree at a checkout whose .gitattributes picks a clean filter. Opening it runs the filter on status.
const pwork = checkout('planted-work'), planted = path.join(dir, 'planted');
put(pwork, '.gitattributes', 'a filter=x\n');
fs.renameSync(path.join(pwork, '.git'), planted);
g(pwork, '--git-dir', planted, 'config', 'core.worktree', pwork);
g(pwork, '--git-dir', planted, 'config', 'filter.x.clean', `touch ${mark('clean')}; cat`);
g(pwork, '--git-dir', planted, 'branch', 't3-z');
fs.writeFileSync(path.join(pwork, 'a'), 'b\n'); // same size: status must hash it, through the filter
fs.writeFileSync(path.join(dir, 'goals.json'), JSON.stringify({ active: [{ id: 'g', title: 'G', merge: 'gated', repos: [goal, drivers, planted] }] }));
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [
  { id: 't1', title: 'x', goal: 'g', owner: 'builder', status: 'review', repo: goal, branch: 't1-x' },
  { id: 't2', title: 'y', goal: 'g', owner: 'builder', status: 'review', repo: drivers, branch: 't2-y' },
  { id: 't3', title: 'z', goal: 'g', owner: 'builder', status: 'review', repo: planted, branch: 't3-z' },
] }));
const b = createBoard(dir, () => {}), list = await b.worktrees(), at = (n) => list.find((x) => x.path === path.join(wt, n));

test('a worktree of a bare repo in no goal keeps its repo and branch', () => {
  assert.deepEqual([at('outside-old')?.repo, at('outside-old')?.branch, at('outside-old')?.plain], [outside, 'side', undefined]);
});
test('a bare goal repo lists its worktree for its task', () => {
  assert.deepEqual([at('goal-t1')?.repo, at('goal-t1')?.branch, at('goal-t1')?.task], [goal, 't1-x', 't1']);
});
test('the review diff runs no textconv or external diff driver', async () => {
  const d = await b.mergeDiff('t2');
  assert.match(d.diff, /^\+f$/m);
  assert.equal(fs.existsSync(mark('textconv')), false, 'textconv driver ran');
  assert.equal(fs.existsSync(mark('extdiff')), false, 'external diff driver ran');
});
test('bare metadata planted in a goal folder not named .git opens nothing', async () => {
  await b.mergeDiff('t3').catch(() => {});
  assert.equal(fs.existsSync(mark('clean')), false, 'planted clean filter ran');
});
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
