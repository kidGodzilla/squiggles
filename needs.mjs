// Needs you: everything waiting on the user in one list. Asks to run, watches to approve, picks to answer, the user's open steps on waiting tasks, merges a reviewer has shipped
// (no open before-merge steps, no conflicts), and squiggles whose last status was BLOCKED. Served at /api/needs;
// the phone shows it at the top of the Lead chat, the CLI prints it with `needs`.
// Serious alerts: the owner squiggle gets the note first; one still open ESCALATE_MS after filing leads the list.
export const ESCALATE_MS = 2 * 3600e3;
// The owner hears of a serious alert the moment it's filed, not at its next scheduled wake.
export const alertWake = (t, from, user = 'the user') => `Serious alert ${t.id}${from ? ` from ${from}` : ''}: ${t.title}${t.note ? `\n${t.note}` : ''}\n\nFix it now, or say what you need (BLOCKED, ask run, pick). Still open ${ESCALATE_MS / 3600e3} hours after filing, it joins ${user}'s Review list. Journal it and end with a status line.`;
// The user's open steps on waiting tasks: the Merge row shows a step only once its task is in review. Untagged reads as theirs, as there.
const hisStep = (x) => !x.who || x.who === 'owner';
// What the task's owner hears when one is done: nothing else tells them. Null when there's nothing to tell.
export function stepDone({ op, act, n, by }, task, user = 'the user') {
  const x = (op === 'needs' || op === 'after') && act === 'done' && task?.status === 'waiting' && task.owner && task.owner !== by && task[op]?.[Number(n) - 1];
  if (!x || !hisStep(x)) return null;
  const left = [...(task.needs || []), ...(task.after || [])].filter((y) => !y.done && hisStep(y)).length;
  return `${user[0].toUpperCase()}${user.slice(1)}'s step on ${task.id} "${String(task.title).slice(0, 80)}" is done: ${x.t}\n${left ? `Still open for ${user} on it: ${left}.` : `Nothing else on it waits on ${user}.`} Check it took, carry the task on, journal it and end with a status line.`;
}
export function needsList({ asks = [], picks = [], merges = [], squiggles = [], tasks = [], watches = [], holds = [], now = Date.now() } = {}) {
  const out = [];
  for (const t of tasks) if (t.alert === 'serious' && t.status !== 'done' && now - (t.alertAt || 0) >= ESCALATE_MS) out.push({ kind: 'alert', id: t.id, by: t.owner, text: t.title, task: t.id, at: t.alertAt });
  for (const a of asks) out.push({ kind: 'ask', id: a.id, by: a.by, text: a.why || a.cmd, cwd: a.cwd, at: a.created });
  for (const w of watches) if (w.state === 'pending') out.push({ kind: 'watch', id: w.id, by: w.owner, text: w.why || w.cmd, cmd: w.cmd, cwd: w.cwd, every: w.every, timeout: w.timeout, ignore: w.ignore, added: w.added, why: w.why, hash: w.hash, task: w.task, runsFor: w.runsFor, at: w.created });
  for (const p of picks) if (!p.status || p.status === 'open') out.push({ kind: 'pick', id: p.id, by: p.by, text: p.question, options: (p.options || []).map((o) => o.label), task: p.task, at: p.created });
  // A goal on hold stays silent.
  for (const t of tasks) if (t.status === 'waiting' && !holds.includes(t.goal)) for (const list of ['needs', 'after']) (t[list] || []).forEach((x, i) => {
    if (!x.done && hisStep(x)) out.push({ kind: 'step', id: t.id, by: t.owner, text: x.t, list, n: i + 1, ask: t.ask || t.title, ...(x.more && { more: x.more }), task: t.id });
  });
  for (const m of merges) {
    if (m.error || !m.shipped?.length || (m.needs || []).some((x) => !x.done) || m.conflicts?.length) continue;
    out.push({ kind: 'merge', id: m.id, by: m.owner, text: m.title, repo: m.repo, branch: m.branch, base: m.base, shipped: m.shipped.map((x) => x.by), at: m.reviewed });
  }
  for (const s of squiggles) if (s.status === 'blocked' && !s.paused) out.push({ kind: 'blocked', id: s.id, by: s.id, text: s.note || 'Blocked' });
  return out;
}
const WORD = { alert: 'Alert', ask: 'Run', watch: 'Watch', pick: 'Pick', merge: 'Merge', blocked: 'Blocked' };
const stepLine = (n) => `Step  ${n.id}  ${n.by}  ${n.text}\n  for: ${ONE(n.ask, 300)}${n.more ? `\n  full steps:\n${n.more.replace(/^/gm, '    ')}` : ''}\n  when done: task ${n.list} ${n.id} done ${n.n}`;
export const describeNeeds = (l) => l.length
  ? l.map((n) => n.kind === 'step' ? stepLine(n) : `${WORD[n.kind]}  ${n.kind === 'blocked' ? n.id : `${n.id}  ${n.by}`}  ${String(n.text).split('\n')[0]}${n.options ? `  [${n.options.join(' | ')}]` : ''}${n.shipped ? `  (shipped by ${n.shipped.join(', ')})` : ''}`).join('\n')
  : 'nothing needs you';
// Ask the owner: a Review item as the opening of a message to whoever filed it. The page's Ask button
// (aboutLine in ui/review.js, same shape) and `tell <id> --about <item>` both start the message with it.
const ONE = (s, n = 90) => { const l = String(s || '').split('\n')[0].trim(); return l.length > n ? `${l.slice(0, n - 1)}…` : l; };
export const aboutText = (it) => it.kind === 'blocked' ? `About your blocked status (${ONE(it.text)}): ` : `About ${it.id}${it.text ? ` (${ONE(it.text)})` : ''}: `;
// Finds an item by id among what waits on the owner, then the board's tasks. Null when none has it.
export function findAbout(id, { needs = [], tasks = [] } = {}) {
  const n = needs.find((x) => x.id === id && x.kind !== 'blocked' && x.kind !== 'step'); if (n) return { kind: n.kind, id, by: n.by, text: n.text };
  const t = tasks.find((x) => x.id === id); if (t) return { kind: 'task', id, by: t.owner, text: t.title };
  return null;
}
