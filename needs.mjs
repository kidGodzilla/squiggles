// Needs you: everything waiting on the user in one list. Asks to run, watches to approve, picks to answer, the user's open steps on waiting tasks, merges a reviewer has shipped
// (no open before-merge steps, no conflicts). A BLOCKED squiggle is the team's business, never here (blocked.mjs). Served at /api/needs;
// the phone shows it at the top of the Lead chat, the CLI prints it with `needs`.
// Serious alerts: the owner squiggle gets the note first; one still open ESCALATE_MS after filing leads the list.
export const ESCALATE_MS = 2 * 3600e3;
// The owner hears of a serious alert the moment it's filed, not at its next scheduled wake.
export const alertWake = (t, from, user = 'the user') => `Serious alert ${t.id}${from ? ` from ${from}` : ''}: ${t.title}${t.note ? `\n${t.note}` : ''}\n\nFix it now, or say what you need (a teammate: BLOCKED naming them; ${user}: ask run or pick). Still open ${ESCALATE_MS / 3600e3} hours after filing, it joins ${user}'s Review list. Journal it and end with a status line.`;
// The user's open steps on waiting tasks: the Merge row shows a step only once its task is in review. Untagged reads as theirs, as there.
export const hisStep = (x) => !x.who || x.who === 'owner';
// A step of the user's is one line of plain words; the rest goes in More or behind a Run button.
// What's wrong with it, or ''. A floor: it catches the usual shapes, not every one.
export const STEP_WORDS = 15;
const PROGRAM = /(?:^|[\s(])(?:sudo|xcrun|curl|openssl|npm|npx|pnpm|yarn|docker|ssh|scp|rsync|brew|dokku|git|gh|node|python3?|pip3?|wrangler|rclone|psql|mongosh|kubectl|launchctl|claude|codex|chmod|cd) [a-z.\/~-]/;
const SHELL = /[\x60]|\s--?[a-z][\w-]*(?=[\s=]|$)|&&|\|\||\s\|\s|\$[A-Za-z_{(]|\b[A-Za-z_]\w*=\S|\w\(\)|[{};]\s*$/;
const FILE = /(?:^|[\s("'])(?:~|\.{1,2})?\/[\w.-]|\b[\w.-]+\/[\w.-]+\/[\w.-]+|\b(?!(?:Node|Next|Vue|Three)\.js\b)[\w-]+\.(?:[cm]?js|jsx|tsx?|sh|py|json|ya?ml|toml|sql|swift|plist|env|md)\b/;
const LINK = /\b[a-z][a-z\d+.-]*:\/\/|\bwww\.|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|app|dev|ai|co|me|us|uk|eu|cloud|email)\b/i;
const HASH = /\b(?=[a-f]*\d)(?=\d*[a-f])[\da-f]{7,}\b|\b(?=\w*\d)(?=\w*[a-z])\w{20,}\b|\b(?:[\da-f]{2}:){4}/i;
export function lineGap(t) {
  const s = String(t || '').trim(), n = s.replace(/^\d+\.\s+/, '').split(/\s+/).length;
  if (s.includes('\n')) return 'it has more than one line';
  if (LINK.test(s)) return 'it holds a link';
  if (PROGRAM.test(s) || SHELL.test(s) || FILE.test(s)) return 'it holds a command or code';
  if (HASH.test(s)) return 'it holds a hash or key';
  return n > STEP_WORDS ? `it is ${n} words` : '';
}
export const toRewrite = (x) => (!x.done && hisStep(x) ? lineGap(x.t) : '');
// The lead sees an ask or a step of the user's first, so Review holds only what nobody on the team can do.
// Filing one says what was tried and which teammate was asked. What's missing, or ''. whoIs(word) gives a squiggle id or 'owner'.
export function triedGap({ tried, asked, by, whoIs, user = 'the user' }, how) {
  const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
  const m = String(asked || '').trim().match(/^@?([\w-]+)\s*:\s*([\s\S]+)$/), who = m && whoIs(m[1]);
  const gap = words(tried) < 3 ? 'say what you tried' : !who || who === 'owner' ? 'name the teammate you asked' : who === by ? 'ask a teammate, not yourself' : words(m[2]) < 2 ? `say what ${m[1]} answered` : '';
  return gap && `the lead checks this before ${user} sees it: ${gap}. ${how} --tried "<what you tried>" --asked "<teammate>: <what they said>"`;
}
export const withLead = (x) => !x.done && hisStep(x) && x.lead === 'pending';
export const lineRule = (list, id, n = '<n>', user = 'the user') => `Say it in one plain line of ${STEP_WORDS} words or fewer. A command: file it with ask run "<command>" "<why>", so ${user} gets a Run button. Click steps, links and values go in More: task ${list} ${id} more ${n} --file <path>`;
// Old steps that break the rule: the owner hears at each wake, the user sees none of them (a finished task's before-merge steps are over).
export function rewriteBrief(tasks, id, lead, user = 'the user') {
  const rows = [];
  for (const t of tasks) if (t.owner ? t.owner === id : lead) for (const list of t.status === 'done' ? ['after'] : ['needs', 'after'])
    (t[list] || []).forEach((x, i) => { const why = toRewrite(x); if (why) rows.push(`- task ${list} ${t.id} edit ${i + 1} "<new line>" (${why}): ${ONE(x.t, 120)}`); });
  return rows.length ? `Rewrite these steps for ${user}; they can't see them until you do. ${lineRule('needs|after', '<id>', '<n>', user)}\n${rows.slice(0, 10).join('\n')}${rows.length > 10 ? `\n…and ${rows.length - 10} more` : ''}` : '';
}
// What the task's owner hears when one is done: nothing else tells them. Null when there's nothing to tell.
export function stepDone({ op, act, n, by }, task, user = 'the user') {
  const x = (op === 'needs' || op === 'after') && act === 'done' && task?.status === 'waiting' && task.owner && task.owner !== by && task[op]?.[Number(n) - 1];
  if (!x || !hisStep(x)) return null;
  const left = [...(task.needs || []), ...(task.after || [])].filter((y) => !y.done && hisStep(y)).length;
  return `${user[0].toUpperCase()}${user.slice(1)}'s step on ${task.id} "${String(task.title).slice(0, 80)}" is done: ${x.t}\n${left ? `Still open for ${user} on it: ${left}.` : `Nothing else on it waits on ${user}.`} Check it took, carry the task on, journal it and end with a status line.`;
}
export function needsList({ asks = [], picks = [], merges = [], tasks = [], watches = [], holds = [], now = Date.now() } = {}) {
  const out = [];
  for (const t of tasks) if (t.alert === 'serious' && t.status !== 'done' && now - (t.alertAt || 0) >= ESCALATE_MS) out.push({ kind: 'alert', id: t.id, by: t.owner, text: t.title, task: t.id, at: t.alertAt });
  for (const a of asks) out.push({ kind: 'ask', id: a.id, by: a.by, text: a.why || a.cmd, cwd: a.cwd, at: a.created });
  for (const w of watches) if (w.state === 'pending') out.push({ kind: 'watch', id: w.id, by: w.owner, text: w.why || w.cmd, cmd: w.cmd, cwd: w.cwd, every: w.every, timeout: w.timeout, ignore: w.ignore, added: w.added, why: w.why, hash: w.hash, task: w.task, runsFor: w.runsFor, at: w.created });
  for (const p of picks) if (!p.status || p.status === 'open') out.push({ kind: 'pick', id: p.id, by: p.by, text: p.question, options: (p.options || []).map((o) => o.label), task: p.task, at: p.created });
  // A goal on hold stays silent.
  for (const t of tasks) if (t.status === 'waiting' && !holds.includes(t.goal)) for (const list of ['needs', 'after']) (t[list] || []).forEach((x, i) => {
    if (!x.done && hisStep(x) && !withLead(x) && !lineGap(x.t)) out.push({ kind: 'step', id: t.id, by: t.owner, text: x.t, list, n: i + 1, ask: t.ask || t.title, ...(x.more && { more: x.more }), task: t.id });
  });
  for (const m of merges) {
    if (m.error || !m.shipped?.length || (m.needs || []).some((x) => !x.done) || m.conflicts?.length) continue;
    out.push({ kind: 'merge', id: m.id, by: m.owner, text: m.title, repo: m.repo, branch: m.branch, base: m.base, shipped: m.shipped.map((x) => x.by), at: m.reviewed });
  }
  return out;
}
// What waits on the lead's pass: asks, then steps (a finished task's before-merge steps are over).
export function leadList({ asks = [], tasks = [], holds = [] } = {}) {
  const out = asks.map((a) => ({ kind: 'ask', id: a.id, by: a.by, text: a.why, cmd: a.cmd, cwd: a.cwd, tried: a.tried, asked: a.asked, at: a.created }));
  for (const t of tasks) if (!holds.includes(t.goal)) for (const list of t.status === 'done' ? ['after'] : ['needs', 'after']) (t[list] || []).forEach((x, i) => {
    if (withLead(x)) out.push({ kind: 'step', id: t.id, list, n: i + 1, by: x.by || t.owner, text: x.t, for: t.title, status: t.status, ...(x.more && { more: x.more }), tried: x.tried, asked: x.asked });
  });
  return out;
}
export const describeLead = (l) => l.map((x) => {
  const at = (act) => (x.kind === 'ask' ? `ask ${act} ${x.id}` : `task ${x.list} ${x.id} ${act} ${x.n}`);
  return `${x.kind === 'ask' ? 'Run ' : 'Step'}  ${x.id}  ${x.by}  ${x.text}${x.cmd ? `\n    cwd ${x.cwd}\n    ${JSON.stringify(x.cmd)}` : ''}${x.for ? `\n    for: ${ONE(x.for)} (${x.status})` : ''}${x.more ? `\n    more: ${x.more.replace(/\n/g, '\n      ')}` : ''}\n    tried: ${x.tried || 'not said'}\n    asked: ${x.asked || 'not said'}\n    ${at('pass')}  or  ${at('back')} "<who>: <what to do>"`;
}).join('\n');
const WORD = { alert: 'Alert', ask: 'Run', watch: 'Watch', pick: 'Pick', merge: 'Merge' };
const stepLine = (n) => `Step  ${n.id}  ${n.by}  ${n.text}\n  for: ${ONE(n.ask, 300)}${n.more ? `\n  full steps:\n${n.more.replace(/^/gm, '    ')}` : ''}\n  when done: task ${n.list} ${n.id} done ${n.n}`;
export const describeNeeds = (l) => l.length
  ? l.map((n) => n.kind === 'step' ? stepLine(n) : `${WORD[n.kind]}  ${n.id}  ${n.by}  ${String(n.text).split('\n')[0]}${n.options ? `  [${n.options.join(' | ')}]` : ''}${n.shipped ? `  (shipped by ${n.shipped.join(', ')})` : ''}`).join('\n')
  : 'nothing needs you';
// Ask the owner: a Review item as the opening of a message to whoever filed it. The page's Ask button
// (aboutLine in ui/review.js, same shape) and `tell <id> --about <item>` both start the message with it.
const ONE = (s, n = 90) => { const l = String(s || '').split('\n')[0].trim(); return l.length > n ? `${l.slice(0, n - 1)}…` : l; };
export const aboutText = (it) => `About ${it.id}${it.text ? ` (${ONE(it.text)})` : ''}: `;
// Finds an item by id among what waits on the owner, then the board's tasks. Null when none has it.
export function findAbout(id, { needs = [], tasks = [] } = {}) {
  const n = needs.find((x) => x.id === id && x.kind !== 'step'); if (n) return { kind: n.kind, id, by: n.by, text: n.text };
  const t = tasks.find((x) => x.id === id); if (t) return { kind: 'task', id, by: t.owner, text: t.title };
  return null;
}
