#!/usr/bin/env node
// Harness CLI, used by the lead (and by you from a terminal).
import { loadConfig } from '../config.mjs';
import { callWithUnlock } from './unlock.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { macHelper } from '../mac-helper.mjs';
const base = `http://127.0.0.1:${loadConfig().port}/api`;
// --tried and --asked: what a squiggle says when it files an ask or a step of the owner's. Cut out of the arguments, so they may stand anywhere.
const takeFlag = (l, f) => { const i = l.indexOf(f); return i < 0 ? undefined : l.splice(i, 2)[1] ?? ''; };
const steps = (l, w) => (l || []).map((x, i) => `\n    ${w} ${i + 1} (${x.who || 'untagged'}${x.done ? ', done' : x.who && x.who !== 'owner' ? ', waiting' : ''}${x.rewrite ? `, the owner can't see it: ${x.rewrite}` : ''}${x.lead === 'pending' ? ', with the lead' : ''}): ${x.t}${x.more ? `\n      more: ${x.more.replace(/\n/g, '\n      ')}` : ''}`).join('');
// Merges whose main isn't on GitHub.
const uploadLines = async () => (await call('/uploads')).map((u) => `${u.repo} ${u.base}  ${u.status === 'failed' ? `merged here, NOT ON GITHUB: ${u.why}. Retry: merge upload ${u.repo}` : 'uploading to GitHub'}`).join('\n');
// Merged tasks whose after-merge steps aren't all ticked, each with its owner.
const afterMerge = async () => {
  const t = (await call('/board')).tasks.filter((x) => x.status === 'done' && x.after?.some((n) => !n.done));
  return t.length ? 'After merging:\n' + t.map((x) => `${x.id}  ${x.title}${x.owner ? `  @${x.owner}` : ''}${steps(x.after, 'after')}`).join('\n') : '';
};
const [cmd, ...a] = process.argv.slice(2);

// Your terminal unlocks squiggle settings, charters, hiring, stopping, clearing and removing, quitting, deleting shared files and sharing; merges stay browser-only.
const UNLOCKS = /^\/(squiggles(\/[^/]+\/(update|stop|clear|remove))?|files|quit|slots|share|watches|humans|room|peers|machines|push|asks|tasks)$/;
// A local picture as the data URL the room takes (tell and post --image).
const imageUrl = async (img) => {
  const { readFileSync } = await import('node:fs'), { resolve, extname, basename } = await import('node:path');
  const e = extname(img).toLowerCase(), pic = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp' }[e];
  // PDFs and text files ride the same flag; the server keeps the name.
  const type = pic ? `image/${pic}` : e === '.pdf' ? 'application/pdf' : /^\.(txt|md|csv|json|log|ya?ml|html|xml|js|mjs|ts|py|sh|swift|css)$/.test(e) ? 'text/plain' : '';
  if (!type) throw new Error('--image must be an image (png, jpg, gif, webp), a PDF or a text file');
  return `data:${type}${pic ? '' : `;name=${encodeURIComponent(basename(img))}`};base64,${readFileSync(resolve(img)).toString('base64')}`;
};
const call = (path, body) => callWithUnlock(base, path, body, process.stdin.isTTY && UNLOCKS.test(path) && (() => askCode('this change')));

// The room passcode, typed at a terminal and not echoed. Squiggles have no terminal, so they can't answer it.
async function askCode(what) {
  if (!process.stdin.isTTY) throw new Error(`${what} needs the room passcode: run it from your terminal`);
  process.stderr.write(`Room passcode for ${what}: `);
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
  return new Promise((ok, no) => { let v = ''; const on = (c) => { for (const ch of c) {
    if (ch === '\r' || ch === '\n') { done(); return ok(v); }
    if (ch === '\u0003') { done(); return no(new Error('cancelled')); }
    v = ch === '\u007f' ? v.slice(0, -1) : v + ch;
  } }; const done = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', on); process.stderr.write('\n'); }; process.stdin.on('data', on); });
}
const codeIfSet = async (what) => ((await call('/passcode')).set ? askCode(what) : undefined);

function brief(e) {
  if (e.k === 'say') return e.text;
  if (e.k === 'tool') return `[${e.name}] ${e.text || e.file || e.arg || ''}`.slice(0, 220);
  if (e.k === 'out' && e.err) return `[error] ${e.text.slice(0, 200)}`;
  if (e.k === 'user') return `[${e.from}] ${e.text}`;
  if (e.k === 'end') return `[${e.status}] ${e.note || ''}`;
  return '';
}

const cmds = {
  list: async () => (await call('/squiggles')).map((s) =>
    `${s.id}${s.lead ? ' (lead)' : ''}  ${s.paused ? 'paused' : s.status === 'done' && s.proactive?.length ? `proactive (${s.proactive.join(', ')}, its own idea)` : s.status}  ${s.wakes ? `wakes ${s.wakes}` : `every ${s.every || 0}m`}${!s.lead && s.trust && s.trust !== 'medium' ? `  trust ${s.trust}` : ''}  ${s.name}, ${s.role}${s.note ? `  — ${s.note}` : ''}${Object.keys(s.subs || {}).length ? `  · subagents: ${Object.values(s.subs).map((x) => x.desc || x.type).join(', ')}` : ''}`).join('\n'),
  // team: the roster, with what each squiggle cares about and guards, its goals and how it runs (the Team tab)
  stuck: async () => (await import('../stuck.mjs')).describeStuck(await call('/stuck')),
  team: async () => {
    const [sq, b] = await Promise.all([call('/squiggles'), call('/board')]);
    const goals = Object.entries(b.goals).filter(([t]) => t !== 'done').flatMap(([, g]) => g);
    const line = (c, l) => (String(c || '').match(new RegExp(l + ':\\s*([^\\n]+)', 'i')) || [])[1];
    const every = (m) => (!m ? 'only when asked' : m % 60 ? `every ${m}m` : `every ${m / 60}h`);
    return sq.map((s) => [`${s.id}  ${s.name}, ${s.role}${s.lead ? ' (lead)' : ''}  ${s.paused ? 'paused' : s.status}${s.note ? `  — ${s.note}` : ''}`,
      line(s.charter, 'What you care about') && `  cares about: ${line(s.charter, 'What you care about')}`,
      line(s.charter, 'What you guard') && `  guards: ${line(s.charter, 'What you guard')}`,
      `  goals: ${goals.filter((g) => g.owner === s.id).map((g) => g.title).join('; ') || 'none'}`,
      `  MCP servers: ${s.mcp && !/^(none|off)$/i.test(s.mcp) ? s.mcp : 'none'}${s.skills ? ', skills on' : ''}`,
      `  runs ${s.wakes ? `at ${s.wakes}` : every(s.every)}, ${({ sonnet: 'Sonnet 5.5', 'gpt-6.1-sol': 'Codex 6.1 Sol' })[s.model] || s.model || 'Opus 5.5'}, ${s.permissionMode || 'auto'}, in ${s.cwd}`].filter(Boolean).join('\n')).join('\n\n');
  },
  wake: () => call(`/squiggles/${a[0]}/wake`, { why: a[1] || 'lead' }),
  // tell <id> "<text>" [--image <path>]: the image goes to the squiggle as an image block and shows in its chat.
  tell: async () => {
    const i = a.indexOf('--image'), img = i >= 0 ? a.splice(i, 2)[1] : '';
    // --pin x,y, repeatable: marks spots on the picture on that squiggle's shared screen, which goes with the message.
    const pins = []; for (let j; (j = a.indexOf('--pin')) >= 0;) pins.push(a.splice(j, 2)[1]);
    // --about <item>: the message opens with the Review item (pick, ask, watch, merge or task), as the page's Ask button does.
    const ab = a.indexOf('--about'), about = ab >= 0 ? a.splice(ab, 2)[1] : '';
    if (about) {
      const { findAbout, aboutText } = await import('../needs.mjs'), got = async (p) => { try { const r = await call(p); return r?.error ? null : r; } catch { return null; } };
      const [needs, board] = await Promise.all([got('/needs?merges=0'), got('/board')]);
      const it = findAbout(about, { needs: needs || [], tasks: board?.tasks?.tasks || board?.tasks || [] });
      if (!it) throw new Error(`no Review item or task ${about}`);
      a[1] = aboutText(it) + (a[1] || '');
    }
    if (pins.length) { const { parsePin } = await import('../pins.mjs'); return call(`/squiggles/${a[0]}/send`, { text: a[1] || '', pins: pins.map((p, n) => parsePin(p, n + 1)) }); }
    if (!img) return call(`/squiggles/${a[0]}/send`, { text: a[1] });
    return call(`/squiggles/${a[0]}/send`, { text: a[1] || '', images: [await imageUrl(img)] });
  },
  stop: () => call(`/squiggles/${a[0]}/stop`, {}),
  clear: () => call(`/squiggles/${a[0]}/clear`, {}),
  // react <chat> <emoji> [words from the message]: the newest message, or the newest holding those words. Again takes it back. react <chat> lists.
  react: async () => {
    if (!a[0]) throw new Error('react <chat> <emoji> [words from the message]');
    if (a[1]) { const r = await call('/react', { chat: a[0], emoji: a[1], match: a.slice(2).join(' ') }); return r.error ? r : r.list.some((x) => x.emoji === a[1]) ? `reacted ${a[1]}` : 'taken back'; }
    const r = await call('/react'), rows = Object.entries(r.items).filter(([k]) => k.startsWith(`${a[0]}:`)).slice(-20);
    return [...(r.on ? [] : ['reactions are off']), ...rows.map(([k, l]) => `${new Date(+k.split(':')[1]).toLocaleString()}  ${l.map((x) => `${x.emoji} ${x.by}`).join(', ')}`)].join('\n') || 'no reactions';
  },
  tail: async () => (await call(`/squiggles/${a[0]}/events?n=${a[1] || 60}`)).map(brief).filter(Boolean).join('\n'),
  journal: () => call(`/squiggles/${a[0]}/journal`),
  // Chat view: channels lists the sidebar; read <channel> [n] prints it; post <channel> "<text>" [--lead] wakes who it routes to.
  // channels [join|leave|star|unstar|mute|unmute|open|close <channel>] [--all] [--human <id>]: your list unless --human.
  // channels create <name> [--purpose "<text>"] [--private] [--add a,b]; channels add <#ch> <id>...; remove <#ch> <id>; purpose|rename <#ch> "<text>"; archive <#ch>; channels browse [goals|channels|archived] [words]
  channels: async () => {
    const hi = a.indexOf('--human'), human = hi >= 0 ? a.splice(hi, 2)[1] : '';
    const opt = (k) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a.splice(i, 2)[1] : undefined; };
    if (['create', 'add', 'remove', 'purpose', 'rename', 'archive'].includes(a[0])) {
      const op = a[0], h = human && { human };
      let r;
      if (op === 'create') {
        const purpose = opt('purpose'), members = opt('add'), priv = a.includes('--private'), name = a.slice(1).filter((x) => x !== '--private').join(' ');
        if (!name) throw new Error('usage: channels create <name> [--purpose "<text>"] [--private] [--add a,b]');
        r = await call('/chat/channel', { op, name, purpose, private: priv, members, ...h });
        return `made #${r.name}${r.private ? ' (private)' : ''}${r.added.length ? `, added ${r.added.join(', ')}` : ''}`;
      }
      const [, ch, ...rest] = a;
      if (!ch || (op !== 'archive' && !rest.length)) throw new Error(`usage: channels ${op} <#channel>${op === 'archive' ? '' : op === 'add' ? ' <id>...' : op === 'remove' ? ' <id>' : ' "<text>"'}`);
      r = await call('/chat/channel', { op, ch, ...(op === 'add' ? { members: rest } : op === 'remove' ? { id: rest[0] } : { value: rest.join(' ') }), ...h });
      return op === 'add' ? `added ${r.added.join(', ') || 'no one new'} to #${r.name}` : `${op} #${r.name}: done, ${r.members.length} in it`;
    }
    if (a[0] === 'browse') { // channels browse [goals|channels|archived] [words]: every channel you can see, joined or not
      const f = ['goals', 'channels', 'archived'].includes(a[1]) ? a[1] : '', q = a.slice(f ? 2 : 1).join(' ').toLowerCase().replace(/^#/, '');
      const r = await call(`/chat/browse?${new URLSearchParams({ ...(human && { human }) })}`);
      const rows = r.channels.filter((x) => (f === 'archived' ? x.archived : !x.archived && (!f || x.kind === f.slice(0, -1))) && (!q || `${x.name} ${x.purpose || ''}`.toLowerCase().includes(q)));
      return rows.map((x) => `  ${x.name}  ${x.joined ? 'joined' : 'not joined'}${x.archived ? ', archived' : ''}${x.private ? ', private' : ''}${x.members != null ? `, ${x.members} in it` : ''}${x.purpose ? `  ${x.purpose}` : x.owner ? `  ${x.owner}${x.due ? `, due ${x.due}` : ''}` : ''}`).join('\n') || 'no channels match';
    }
    const all = a.includes('--all'), [op, ch] = a.filter((x) => x !== '--all');
    if (op) {
      if (!ch) throw new Error('usage: channels join|leave|star|unstar|mute|unmute|open|close <#team|#lead|#goal|@id>');
      const l = await call('/chat/list', { op, ch, ...(human && { human }) });
      return `${op} ${ch}: ${l.joined.length} channels, ${l.dms.length} direct messages, ${l.starred.length} starred, ${l.muted.length} muted`;
    }
    const c = await call(`/chat/channels?${new URLSearchParams({ ...(human && { human }), ...(all && { all: '1' }) })}`);
    const mute = (x) => (x.muted ? '  muted' : ''), dm = (x) => `  ${x.name}${x.status ? `  ${x.status}` : ''}  (${x.id.replace(/^dm:/, '@')})${mute(x)}`;
    const chan = (x) => `  ${x.name}${x.goal ? `  (#${x.goal})` : ''}${mute(x)}`, row = (x) => (x.id.startsWith('dm:') ? dm(x) : chan(x));
    return [c.needs.length && ['Needs you', ...c.needs.map((x) => `  ${x.name}  ${x.status}${x.note ? `: ${x.note}` : ''}`)],
      c.starred?.length && ['Starred', ...c.starred.map(row)],
      ['Channels', ...c.channels.map(chan)], ['Direct messages', ...c.dms.map(dm)],
      c.more && (c.more.channels.length || c.more.dms.length) && [`More (not in the sidebar): ${[...c.more.channels.map((x) => x.goal ? `#${x.goal}` : x.name), ...c.more.dms.map((x) => x.id.replace(/^dm:/, '@'))].join(', ')}`]].filter(Boolean).flat().join('\n');
  },
  read: async () => {
    if (!a[0]) throw new Error('usage: read <#team|#lead|#goal|@id> [n]');
    const r = await call(`/chat/read?ch=${encodeURIComponent(a[0])}&n=${Number(a[1]) || 40}`);
    const at = (t) => { const d = new Date(t), z = (n) => String(n).padStart(2, '0'); return `${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
    return r.messages.map((m) => `${at(m.ts)}  ${m.from.id}${m.room !== m.from.id ? ` (to ${m.room})` : ''}: ${m.kind === 'status' ? `${m.status.toUpperCase()}${m.text ? `: ${m.text}` : ''}` : m.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n') || `nothing in ${r.ch} yet`;
  },
  // post <channel> "<text>" [--lead] [--image <path>]: Chat's composer, images included.
  post: async () => {
    const i = a.indexOf('--image'), img = i >= 0 ? a.splice(i, 2)[1] : '';
    const lead = a.includes('--lead'), [ch, ...t] = a.filter((x) => x !== '--lead');
    if (!ch || (!t.length && !img)) throw new Error('usage: post <#team|#lead|#goal|@id> "<text>" [--lead] [--image <path>]');
    const r = await call('/chat/post', { ch, text: t.join(' '), toLead: lead, ...(img && { images: [await imageUrl(img)] }) });
    return `posted in ${r.ch}, woke ${r.to.join(', ') || 'no one'}`;
  },
  // The owner and the lead only: closes a squiggle's transcript and journal to its peers.
  private: () => { if (!a[0] || !['on', 'off'].includes(a[1])) throw new Error('usage: private <id> on|off'); return call(`/squiggles/${a[0]}/update`, { private: a[1] === 'on' }); },
  charter: async () => a[1] == null
    ? (await call('/squiggles')).find((s) => s.id === a[0])?.charter ?? `no squiggle ${a[0]}`
    : (await call(`/squiggles/${a[0]}/update`, { charter: a[1] }), `${a[0]}'s responsibility updated`),
  // load [days]: the user's actions per day and what shipped.
  // notes <query>: search journals, charters, research/, files/, fileSources and docs/. Local: no server needed.
  notes: async () => { const { searchNotes, describeNotes, notesRoots } = await import('../notes.mjs'), { dataDir } = await import('../config.mjs'), os = await import('node:os'), path = await import('node:path'); const extra = Object.values(loadConfig().fileSources || {}).map((v) => path.resolve(String(v).replace(/^~(?=\/|$)/, os.homedir()))); return describeNotes(searchNotes(a.join(' '), { roots: notesRoots(dataDir(), extra) })); },
  load: async () => { const { describe } = await import('../load.mjs'); return (await call(`/load?days=${+a[0] || 7}`)).map((r) => `${r.date}  ${describe(r)}`).join('\n'); },
  usage: async () => { const { report } = await import('../usage.mjs'); return report(await call(`/usage?days=${+a[0] || 7}`)); },
  cost: async () => { const { describeCost } = await import('../cost.mjs'); const n = +a[0] || 1, rows = await call(`/cost?days=${n}`); return rows.length ? rows.map((r) => `${r.id.padEnd(10)} ${describeCost(r)}`).join('\n') : `no turns in ${n} day${n > 1 ? 's' : ''}`; },
  goals: async () => {
    const g = (await call('/board')).goals;
    const line = (x) => `  ${x.id}  ${x.title}${x.owner ? `  (owner ${x.owner})` : ''}${x.repos ? `  repos ${x.repos.join(' ')}` : ''}  merge ${x.merge}${x.due ? `  due ${x.due}` : ''}  confirmed ${x.last_confirmed}${x.note ? `  — ${x.note}` : ''}`;
    const all = ['active', 'hold', 'todo', 'done'].flatMap((t) => g[t] || []), areas = all.filter((x) => x.kind === 'area');
    return ['active', 'hold', 'todo', 'done'].map((t) => `${t.toUpperCase()}\n` + (g[t] || []).filter((x) => x.kind !== 'area').map(line).join('\n'))
      .concat(areas.length ? [`AREAS (ongoing, no finish line)\n${areas.map(line).join('\n')}`] : []).join('\n');
  },
  // goal add <title> [tier] [repos...] | goal repos <id> <repo...> | goal merge <id> gated|open | goal move <id> <active|hold|todo|done> | goal confirm <id> | goal owner <id> <squiggle> | goal edit <id> [title|owner|note|repos|merge|kind|due] <value> | goal note <id> <text> | goal kind <id> area|goal | goal drop <id>
  goal: () => {
    const [op, x, y] = a;
    if (op === 'add') return call('/goals', { op, title: x, tier: y, repos: a.slice(3) });
    if (op === 'move') return call('/goals', { op, id: x, tier: y, ...(a[3] != null ? { index: Number(a[3]) } : {}) });
    if (op === 'owner') return call('/goals', { op: 'edit', id: x, owner: y || '' });
    if (op === 'note') return call('/goals', { op: 'edit', id: x, note: y || '' });
    if (op === 'repos') return call('/goals', { op: 'edit', id: x, repos: a.slice(2) });
    if (op === 'merge') return call('/goals', { op: 'edit', id: x, merge: y });
    if (op === 'kind') return call('/goals', { op: 'edit', id: x, kind: y });
    if (op === 'due') return call('/goals', { op: 'edit', id: x, due: y || 'clear' });
    // goal edit <id> <field> <value> works like task edit; goal edit <id> <title> still renames.
    if (op === 'edit' && ['owner', 'note', 'repos', 'merge', 'kind', 'due'].includes(y)) return call('/goals', { op, id: x, [y]: y === 'repos' ? a.slice(3) : y === 'due' ? (a[3] || 'clear') : (a[3] ?? '') });
    if (op === 'edit') return call('/goals', { op, id: x, title: y === 'title' && a[3] != null ? a[3] : y });
    return call('/goals', { op, id: x });
  },
  tasks: async () => {
    const t = (await call('/board')).tasks.filter((x) => (x.kind !== 'suggestion' || x.decision === 'accepted') && (!a[0] || x.goal === a[0] || x.owner === a[0]));
    return t.filter((x) => x.status !== 'done' || a[0]).map((x) =>
      `${x.id}  ${x.status}  ${x.split ? '(needs splitting) ' : ''}${x.title}${x.parent ? `  (part of ${x.parent})` : ''}${x.goal ? `  [${x.goal}]` : ''}${x.owner ? `  @${x.owner}` : ''}${x.branch ? `  branch ${x.repo ? x.repo + ':' : ''}${x.branch}${x.base ? ` into ${x.base}` : ''}` : ''}${x.needs?.some((n) => !n.done) ? `  needs ${x.needs.filter((n) => !n.done).length} before merge` : ''}${x.after?.some((n) => !n.done) ? `  ${x.after.filter((n) => !n.done).length} after merge` : ''}${[...(x.needs || []), ...(x.after || [])].some((n) => n.rewrite) ? `  REWRITE a step for the owner (${x.needs?.some((n) => n.rewrite) ? 'needs' : 'after'} list)` : ''}  confirmed ${x.confirmed}${x.note ? `  — ${x.note}` : ''}`).join('\n') || 'no tasks';
  },
  // Command approvals: asks [all] | ask run "<cmd>" "<why>" (squiggles file) | ask show <id> | ask deny <id> ["note"].
  // Running is the owner's Run button only: no CLI run.
  asks: async () => {
    const l = await call(`/asks${a[0] === 'all' ? '?all=1' : ''}`);
    if (a[0] !== 'all') l.push(...await call('/asks?lead=1'));
    return l.map((x) => `${x.id}  ${x.status}${x.status === 'pending' && x.lead === 'pending' ? ', with the lead' : ''}  ${x.by}  ${x.why || ''}${x.status === 'returned' ? `\n    sent back: ${x.note}` : ''}\n    cwd ${x.cwd}\n    ${JSON.stringify(x.cmd)}`).join('\n') || (a[0] === 'all' ? 'no asks' : 'no pending asks');
  },
  // Needs you: asks, picks, steps and shipped merges waiting on the user; the phone's Lead chat shows the same list.
  // needs lead: what waits on the lead's pass before the owner sees it.
  needs: async () => { const m = await import('../needs.mjs'); return a[0] === 'lead' ? m.describeLead(await call('/needs?lead=1')) || 'nothing waits on the lead' : m.describeNeeds(await call('/needs')); },
  // Waits: waits [all|<id>] | wait add "<what>" --file <path>|--pid <pid> [--host <user@host>] [--every 2m] [--for 4h] [--task <id>] | wait add "<what>" --task <id> --until todo|doing|waiting|blocked|review|done [--for 3d] | wait drop <id>.
  waits: async () => {
    const one = a[0] && a[0] !== 'all', l = one ? [await call(`/waits?all=1`).then((x) => x.find((w) => w.id === a[0]) || Promise.reject(new Error(`no wait ${a[0]}`)))] : await call(`/waits${a[0] === 'all' ? '?all=1' : ''}`);
    const at = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return l.map((w) => `${w.id}  ${w.status}  ${w.by}  ${w.what}${w.task ? `  [${w.task}]` : ''}\n    ${w.state ? `${w.task} reaching ${w.state}` : w.file ? `file ${w.file}` : `pid ${w.pid}`}${w.host ? ` on ${w.host}` : ''}, every ${Math.round(w.every / 1000)}s until ${w.until - Date.now() > 20 * 3600e3 ? new Date(w.until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : at(w.until)}${w.checked ? `, checked ${at(w.checked)}` : ''}${w.lastFail ? `, check failing (${w.fails}): ${w.lastFail}` : ''}${w.result ? `\n    ${w.result}` : ''}`).join('\n') || (a[0] === 'all' ? 'no waits' : 'no open waits');
  },
  wait: async () => {
    const [op, ...rest] = a, flag = (n) => { const i = rest.indexOf(n); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
    if (op === 'add') {
      const w = await call('/waits', { op: 'add', file: flag('--file'), pid: flag('--pid'), host: flag('--host'), every: flag('--every'), max: flag('--for'), task: flag('--task'), state: flag('--until'), what: rest.join(' ') });
      return `${w.id} filed: the harness ${w.state ? `wakes you when ${w.task} is ${w.state}` : `checks every ${Math.round(w.every / 1000)}s and wakes you with the result`}. End your turn with WAITING: <what>.`;
    }
    if (op === 'drop') { const w = await call('/waits', { op: 'drop', id: rest[0] }); return `${w.id} dropped`; }
    throw new Error('wait add "<what>" --file <path>|--pid <pid> [--host <user@host>] [--every 2m] [--for 4h] [--task <id>] | wait add "<what>" --task <id> --until todo|doing|waiting|blocked|review|done [--for 3d] | wait drop <id>');
  },
  // Watches: watches [all|<id>] | watch add "<read-only command>" [--every 30m] [--timeout 10m] [--added] [--ignore <regex>] [--cwd <dir>] [--task <id>] | watch drop <id>.
  watches: async () => {
    const all = await call(`/watches${a[0] ? '?all=1' : ''}`), l = a[0] && a[0] !== 'all' ? all.filter((w) => w.id === a[0]) : all;
    if (a[0] && a[0] !== 'all' && !l.length) throw new Error(`no watch ${a[0]}`);
    const at = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return l.map((w) => `${w.id}  ${w.state}  ${w.owner}  every ${Math.round(w.every / 6e4)}m${w.timeout ? `, timeout ${Math.round(w.timeout / 1000)}s` : ''}${w.added ? ', new lines only' : ''}${w.task ? `  [${w.task}]` : ''}\n    cwd ${w.cwd}\n    ${JSON.stringify(w.cmd)}${w.ignore ? `\n    ignoring /${w.ignore}/` : ''}${w.runsFor ? `\n    runs for ${w.runsFor}: output reaches a non-Claude model` : ''}${w.lastRun ? `\n    ran ${at(w.lastRun)}, exit ${w.lastExit}${w.changed ? `, changed ${at(w.changed)}` : ''}` : ''}${w.why ? `\n    ${w.why}` : ''}`).join('\n') || 'no watches';
  },
  watch: async () => {
    const [op, ...rest] = a, flag = (n) => { const i = rest.indexOf(n); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
    if (op === 'add') {
      const w = await call('/watches', { op: 'add', added: (() => { const i = rest.indexOf('--added'); return i < 0 ? undefined : !!rest.splice(i, 1); })(), every: flag('--every'), timeout: flag('--timeout'), ignore: flag('--ignore'), cwd: flag('--cwd'), task: flag('--task'), cmd: rest.join(' ') });
      return `${w.id} filed, pending: nothing runs until the user approves this exact text.`;
    }
    if (op === 'drop') { const w = await call('/watches', { op: 'drop', id: rest[0] }); return `${w.id} dropped`; }
    if (op === 'approve') throw new Error('approve on the Review tab: it needs an unlocked browser');
    throw new Error('watch add "<read-only command>" [--every 30m] [--timeout 10m] [--added] [--ignore <regex>] [--cwd <dir>] [--task <id>] | watch drop <id>');
  },
  // Picks: picks [all] | pick ask "<question>" "<option>" "<option>"... [--why "<context>"] [--images <path>,<path>] [--task <id>]
  // | pick <id> <option number or label> (the owner's word, relayed by the lead) | pick later <id> [when] (set aside, comes back) | pick drop <id>.
  picks: async () => { const { describePicks } = await import('../picks.mjs'); if (a[0] === 'all') return describePicks(await call('/picks?all=1')); const [now, later] = await Promise.all([call('/picks'), call('/picks?later=1')]); return [now.length || !later.length ? describePicks(now) : '', later.length ? `set for later:\n${describePicks(later)}` : ''].filter(Boolean).join('\n'); },
  pick: async () => {
    const [op, ...rest] = a, flag = (n) => { const i = rest.indexOf(n); return i < 0 ? undefined : rest.splice(i, 2)[1]; };
    if (op === 'ask') {
      const task = flag('--task'), why = flag('--why'), images = (flag('--images') || '').split(',').map((s) => s.trim()), { resolve } = await import('node:path'), { homedir } = await import('node:os'), { realpathSync } = await import('node:fs');
      const real = (f) => { const r = resolve(f.replace(/^~(?=\/|$)/, homedir())); try { return realpathSync(r); } catch { return r; } }; // the page maps realpaths
      const [question, ...labels] = rest, r = await call('/picks', { op: 'ask', question, why, task, options: labels.map((label, i) => ({ label, ...(images[i] && { image: real(images[i]) }) })) });
      return `${r.id} filed: ${loadConfig().userName || 'the user'} sees it in the Review tab. You hear the answer.`;
    }
    if (op === 'drop') { const r = await call('/picks', { op: 'drop', id: rest[0] }); return `${r.id} dropped`; }
    if (op === 'later') { const r = await call('/picks', { op: 'later', id: rest[0], when: rest.slice(1).join(' ') }); return r.later ? `${r.id} set for later: back ${new Date(r.later).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : `${r.id} is back on Review`; }
    if (!op) throw new Error('pick ask "<question>" "<option>" "<option>" [--why "<context>"] [--images a.png,b.png] [--task <id>] | pick <id> <option> | pick later <id> [when: 3h default, or 30m|2h|1d|tonight|tomorrow|HH:MM|now] | pick drop <id>');
    const r = await call('/picks', { op: 'pick', id: op, option: rest.join(' ') }); return `${r.id}: ${r.answer}. ${r.by} is told.`;
  },
  ask: async () => {
    const tried = a[0] === 'run' ? takeFlag(a, '--tried') : undefined, asked = a[0] === 'run' ? takeFlag(a, '--asked') : undefined;
    const [op, x, ...rest] = a;
    if (op === 'run') { const r = await call('/asks', { op: 'file', cmd: x, why: rest.join(' '), cwd: process.cwd(), tried, asked }); return r.lead === 'pending' ? `${r.id} filed with the lead, who passes it to the owner or sends it back. You hear either way.` : `${r.id} filed: the owner sees it and runs or denies it. You hear the result.`; }
    // The lead's check.
    if (op === 'pass') { const r = await call('/asks', { op, id: x }); return `${r.id} passed, the owner sees it now:\n$ ${r.cmd}`; }
    if (op === 'back') { const r = await call('/asks', { op, id: x, note: rest.join(' ') }); return `${r.id} sent back, ${r.by} is told`; }
    if (op === 'show') { const r = await call(`/asks/${encodeURIComponent(x || '')}`); return `${r.id} ${r.status} by ${r.by}\ncwd: ${r.cwd}\n${r.cmd}${r.out != null ? `\n--- exit ${r.exit}, ${Math.round(r.ms / 1000)}s\n${r.out}` : ''}`; }
    if (op === 'deny') { const r = await call('/asks', { op: 'deny', id: x, note: rest.join(' ') || undefined }); return `${r.id} ${r.status}`; }
    if (op === 'exec' || op === 'approve') throw new Error('only the owner runs an ask, with Run on the page');
    throw new Error('ask run "<command>" "<why>" --tried "<what you tried>" --asked "<teammate>: <what they said>" | ask pass <id> | ask back <id> "<who>: <what to do>" | ask show <id> | ask deny <id> ["note"]');
  },
  // Suggestions: suggest "<one line>" [evidence path/url] files one for the lead; similar titles dedupe.
  suggest: async () => {
    const big = a[0] === '--big', x = big ? a.slice(1) : a; // --big: a medium or large change the team weighs in on first
    if (!x[0] || /^-/.test(x[0])) return 'suggest [--big] "<one line>" [evidence path or url]'; // --help files nothing
    const r = await call('/tasks', { op: 'suggest', title: x[0], evidence: x.slice(1).join(' ') || undefined, by: process.env.AGENTS_ID, ...(big ? { size: 'big' } : {}) });
    return r.dup ? `already suggested as ${r.id}: ${r.title}${r.decision ? ` (${r.decision}${r.why ? `: ${r.why}` : ''})` : ''}` : big ? `${r.id} filed as a big idea; the team weighs in on their dream wakes, then the lead brings it to the user` : `${r.id} suggested; the lead sees it with the next team report`;
  },
  // suggestions [all|big]: open ones, every one with the lead's decision, or the open big ideas with the team's voices
  suggestions: async () => {
    const t = (await call('/board')).tasks.filter((x) => x.kind === 'suggestion' && (a[0] === 'all' || !x.decision) && (a[0] !== 'big' || x.size === 'big'));
    if (a[0] === 'big') return t.map((x) => [`${x.id}  ${x.title}  by ${x.by || '?'}  ${x.created}${x.evidence ? `  evidence: ${x.evidence}` : ''}`, ...(x.voices || []).map((v) => `  ${v.by}: ${v.text}`)].join('\n')).join('\n') || 'no open big ideas';
    return t.map((x) => `${x.id}  ${x.decision || 'open'}${x.size === 'big' ? ' big' : ''}  ${x.title}  by ${x.by || '?'}${x.also?.length ? ` (also ${x.also.join(', ')})` : ''}${x.evidence ? `  evidence: ${x.evidence}` : ''}${x.decision === 'accepted' ? `  -> [${x.goal}] @${x.owner}` : ''}${x.why ? `  why: ${x.why}` : ''}`).join('\n') || (a[0] === 'all' ? 'no suggestions' : 'no open suggestions');
  },
  // suggestion accept <id> <goal> <owner> | suggestion decline <id> "<why>"
  suggestion: async () => {
    const [op, id, x, y] = a, by = process.env.AGENTS_ID || 'owner';
    if (op === 'accept') { const r = await call('/tasks', { op, id, goal: x, owner: y, by }); return `${r.id} accepted: on ${r.goal} for ${r.owner}`; }
    if (op === 'decline') { const r = await call('/tasks', { op, id, why: a.slice(2).join(' '), by }); return `${r.id} declined; ${r.by || 'the author'} hears why at their next wake`; }
    if (op === 'back') { const r = await call('/tasks', { op, id, text: a.slice(2).join(' '), by }); return `${r.id}: ${r.voices.length} voice${r.voices.length === 1 ? '' : 's'} now`; }
    throw new Error('usage: suggestion accept <id> <goal> <owner> | suggestion decline <id> "<why>" | suggestion back <id> "<why, or the catch>"');
  },
  // task worktree <id> [repo]: the only way to make a worktree, at ~/wt/<repo>-<id>, recorded on the task (gated goals) |
  // task needs <id> add "<owner>: <what they must do before merging>" | done|undo|drop <n> | tag <n> <owner> | clear (also task edit <id> needs ...) |
  // task after <id> add "<owner>: <what they must do after merging>" | done|undo|drop <n> | tag <n> <owner> | clear |
  // task add <title> [goal] [owner] [--asked <who>] [--alert serious|normal] | task split <id> <subtask>... | task claim <id> [owner] | task release <id> | task edit <id> split true|false | task edit <id> parent <id> | task move <id> <todo|doing|waiting|blocked|done> [note] | task move <id> review [repo:]<branch> [note] | task edit <id> branch [repo:]<branch> | task confirm <id> | task ship <id> [note] | task edit <id> <field> <value> | task drop <id>
  task: () => {
    const stepOp = [a[0], a[0] === 'edit' && a[2]].some((w) => w === 'needs' || w === 'after'), tried = stepOp ? takeFlag(a, '--tried') : undefined, askedOf = stepOp ? takeFlag(a, '--asked') : undefined;
    const [op, x, y, z] = a;
    if (op === 'add') { const i = a.indexOf('--asked'), asked = i > 0 ? a.splice(i, 2)[1] || 'owner' : undefined, j = a.indexOf('--alert'), alert = j > 0 ? a.splice(j, 2)[1] : undefined; if (alert && !['serious', 'normal'].includes(alert)) throw new Error('--alert is serious or normal'); const [, t, g, o] = a; return call('/tasks', { op, title: t, goal: g, owner: o, by: process.env.AGENTS_ID, asked, alert }); }
    // --ask "<plain words>": what the user reads cold on the Review tab; required to put a squiggle's branch in review.
    if (op === 'move' && y === 'review') { const i = a.indexOf('--ask'), ask = i > 0 ? a.splice(i, 2)[1] : undefined; return call('/tasks', { op, id: x, status: y, branch: a[3], note: a[4], ...(ask !== undefined && { ask }) }); }
    if (op === 'move') return call('/tasks', { op, id: x, status: y, note: z });
    if (op === 'claim') return call('/tasks', { op: 'edit', id: x, owner: y || process.env.AGENTS_ID || '' });
    if (op === 'release') return call('/tasks', { op: 'edit', id: x, owner: '' });
    if (op === 'split') return call('/tasks', { op, id: x, titles: a.slice(2), by: process.env.AGENTS_ID });
    // task base <id> <branch>|auto: what the Review tab merges into; set on review when the branch was cut from another branch.
    if (op === 'base') return call('/tasks', { op, id: x, branch: y || 'auto' }).then((t) => `${t.id} merges into ${t.base || 'the default branch'}`);
    if (op === 'worktree') return call('/tasks', { op, id: x, ...(y ? { repo: y } : {}) }).then((t) => `${t.created ? 'created' : 'already there'}: ${t.path} on ${t.branch}${t.later ? '\nNot writable this turn. End it now with an IDLE line: the next one starts by itself, and can write there.' : ''}`);
    // task needs|after <id> edit <n> "<new line>": its owner, More and place stay.
    if ((op === 'needs' || op === 'after') && y === 'edit') return call('/tasks', { op, id: x, act: 'edit', n: z, text: a[4] ?? '', tried, askedOf });
    if ((op === 'needs' || op === 'after') && y === 'more') { const text = a[4] === '--file' ? createRequire(import.meta.url)('node:fs').readFileSync(a[5], 'utf8') : a[4] ?? ''; return call('/tasks', { op, id: x, act: 'more', n: z, text }).then((t) => t?.error ? t : `${x} ${op} ${z}: ${t?.[op]?.[Number(z) - 1]?.more ? 'full steps stored' : 'full steps cleared'}`); }
    // task needs|after <id> pass <n> | back <n> "<squiggle>: <what to do>": the lead's check of a step for the owner.
    if ((op === 'needs' || op === 'after') && (y === 'pass' || y === 'back')) return call('/tasks', { op, id: x, act: y, n: z, text: a[4] }).then((t) => { const s = t[op][Number(z) - 1]; return y === 'pass' ? `passed, the owner sees it now: ${s.t}${s.more ? `\nmore: ${s.more}` : ''}` : `sent back to ${s.who}: ${s.t}`; });
    if (op === 'needs' || op === 'after' || (op === 'edit' && (y === 'needs' || y === 'after'))) { const [list, act, v] = op === 'edit' ? [y, z, a[4]] : [op, y, z]; return call('/tasks', { op: list, id: x, act, ...(/^\d+$/.test(v || '') ? { n: v } : { text: v }), ...(act === 'tag' ? { who: op === 'edit' ? a[5] : a[4] } : {}), tried, askedOf }); }
    // task ship <id> [note]: a guardian's sign-off, pinned to the commit under review.
    if (op === 'ship') return call('/tasks', { op, id: x, note: y, by: process.env.AGENTS_ID }).then((t) => `${t.id} shipped at ${t.shipped.at(-1).sha.slice(0, 7)}`);
    if (op === 'edit') return call('/tasks', { op, id: x, [y]: z ?? '' });
    return call('/tasks', { op, id: x });
  },
  // worktrees [check]: every extra worktree in the goals' repos and every folder in the worktree dir, with its task and owner; check refreshes the lead's orphan note.
  worktrees: async () => {
    const r = a[0] === 'check' ? (await call('/worktrees', {})).worktrees : await call('/worktrees'), home = (p) => p.replace(/^\/Users\/[^/]+/, '~');
    return r.map((w) => `${w.orphan ? 'ORPHAN  ' : `${w.task}  `}${home(w.path)}  ${w.plain ? 'not a working worktree' : w.branch || '(detached)'}${w.task ? `  ${w.status}${w.owner ? ` @${w.owner}` : ''}` : ''}${w.dirty ? `  ${w.dirty} uncommitted` : ''}${w.missing ? '  folder gone' : ''}${w.home ? '' : '  (not in ~/wt)'}`).join('\n') || 'no extra worktrees';
  },
  // merges | merge <task> | merge diff <task> | merge back <task> <note> | merge upload <repo> (retry main's upload to GitHub). The user merges from the Review tab; the lead runs `merge` only when they say so for that item.
  merges: async () => a[0] === 'refresh'
    ? ((r) => r.closed.length ? r.closed.map((c) => `${c.id} done: ${c.why}`).join('\n') : `nothing merged outside; ${r.merges.length} in review`)(await call('/merges', { op: 'refresh' }))
    : [await uploadLines(), (await call('/merges')).map((m) => m.error
    ? `${m.id}  ${m.title}  ${m.repo}:${m.branch}  — ${m.error}`
    : `${m.id}  ${m.title}  ${m.repo}:${m.branch}  ${m.ahead} ahead${m.behind ? `, ${m.behind} behind` : ''} of ${m.base}${m.others?.length ? `  + ${m.others.map((o) => `${o.repo}${o.error ? ` (${o.error})` : ` ${o.ahead} ahead`}`).join(', ')}` : ''}${m.conflicts?.length ? `  CONFLICTS: ${m.conflicts.join(', ')}` : ''}  ${m.age}d${m.stale ? ' STALE' : ''}${m.sha ? `  at ${m.sha}` : ''}${m.shipped?.length ? `  shipped by ${m.shipped.map((x) => x.by).join(', ')}` : ''}${m.owner ? `  @${m.owner}` : ''}${m.result ? `  — ${m.result}` : '  — no test result'}${steps(m.needs, 'needs')}${steps(m.after, 'after')}${m.desktop ? `\n    desktop: ${m.desktop}` : ''}${m.compare ? `\n    github: ${m.compare}` : ''}`).join('\n'), await afterMerge()].filter(Boolean).join('\n\n') || 'nothing in review',
  // meetings [days] [from YYYY-MM-DD] (past ones say Done or Missed) | meeting add "<title>" "<when>" <id,id> [once|daily|weekdays|weekly] ["<agenda>"] | meeting edit <id> <field> <value> (presenters <id,id> sets the turn order; showtell true|false builds each presenter's agenda from their work since the last one) | meeting cancel <id> [date] | meeting start <id> | meeting next | meeting end | meeting now
  meetings: async () => {
    const { upcoming } = await call(`/meetings?days=${Number(a[0]) || 7}${a[1] ? `&from=${a[1]}T00:00` : ''}`);
    const day = (s) => new Date(s).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return upcoming.map((m) => `${m.past ? (m.past === 'done' ? 'Done: ' : 'Missed: ') : ''}${day(m.start)} ${m.start.slice(11)}-${m.end.slice(11)}  ${m.id}  ${m.title}  with ${m.attendees.join(', ')}${m.repeat !== 'once' ? `  (${m.repeat})` : ''}${m.agenda ? `\n    ${m.agenda.replace(/\n/g, '\n    ')}` : ''}`).join('\n') || `no meetings in the next ${Number(a[0]) || 7} days`;
  },
  meeting: async () => {
    const [op, ...r] = a, fmt = (m) => `${m.id} ${m.title}: ${m.at.replace('T', ' ')}, ${m.minutes} min, ${m.repeat}, with ${m.attendees.join(', ')}`;
    if (op === 'add') return fmt(await call('/meetings', { op, title: r[0], when: r[1], attendees: r[2], repeat: ['once', 'daily', 'weekdays', 'weekly'].includes(r[3]) ? r[3] : undefined, agenda: ['once', 'daily', 'weekdays', 'weekly'].includes(r[3]) ? r[4] : r[3], by: process.env.AGENTS_ID || 'owner' }));
    if (op === 'edit') { if (!['title', 'agenda', 'attendees', 'presenters', 'showtell', 'when', 'minutes', 'repeat'].includes(r[1])) throw new Error('meeting edit <id> title|agenda|attendees|presenters|showtell|when|minutes|repeat <value>'); return fmt(await call('/meetings', { op, id: r[0], [r[1]]: r.slice(2).join(' ') })); }
    if (op === 'cancel') { const m = await call('/meetings', { op, id: r[0], date: r[1] }); return m.cancelled ? `${m.id} cancelled` : `${m.id} skips ${m.skip.at(-1)}`; }
    if (op === 'start') { const m = await call('/meetings', { op, id: r[0] }); return `meeting on: ${m.title}, ${m.start.slice(11)} to ${m.end.slice(11)}, attendees woken`; }
    if (op === 'end') { await call('/meetings', { op }); return 'meeting ended'; }
    if (op === 'next') { const m = await call('/meetings', { op }); return m.turn < m.presenters.length ? `now presenting: ${m.presenters[m.turn]} (${m.turn + 1} of ${m.presenters.length})` : 'all presented: open questions'; }
    if (op === 'now') { const { current: m } = await call('/meetings?days=1'); return m ? `${m.title}, ${m.start.slice(11)} to ${m.end.slice(11)} with ${m.attendees.join(', ')}${m.presenters ? `; ${m.turn < m.presenters.length ? `presenting: ${m.presenters[m.turn]} (${m.turn + 1} of ${m.presenters.length})` : 'open questions'}` : ''}` : 'no meeting on'; }
    if (op === 'list' || !op) return cmds.meetings();
    throw new Error('meeting add|edit|cancel|start|next|end|now|list');
  },
  // meet now <id,id> ["topic"] [--presenters <id,id>]: a 30-minute meeting that starts at once; presenters default to the attendees in order
  meet: async () => {
    // meet merges: squiggles with branches in review present them, most urgent first, at most 5
    if (a[0] === 'merges') { const m = await call('/meetings', { op: 'merges', by: process.env.AGENTS_ID || 'owner' }); return `merge review on: ${m.presenters.join(', ')} present, in that order`; }
    if (a[0] !== 'now' || !a[1]) throw new Error('meet now <id,id> ["topic"] [--presenters <id,id>] | meet merges');
    const pi = a.indexOf('--presenters'), presenters = pi > 0 ? a.splice(pi, 2)[1] : '';
    const m = await call('/meetings', { op: 'now', attendees: a[1], presenters, topic: a.slice(2).join(' '), by: process.env.AGENTS_ID || 'owner' });
    return `meeting on: ${m.title}, ${m.start.slice(11)} to ${m.end.slice(11)} with ${m.attendees.join(', ')}, attendees woken`;
  },
  merge: async () => {
    if (a[0] === 'back') return call('/merges', { op: 'back', id: a[1], note: a[2], by: process.env.AGENTS_ID || 'owner' });
    if (a[0] === 'diff') { const d = await call(`/merges/${a[1]}/diff`); return `${d.log.join('\n')}\n\n${d.stat}\n\n${d.diff}`; }
    if (a[0] === 'upload') {
      if (!a[1]) throw new Error('usage: merge upload <repo> (merges lists them)');
      const r = await call('/merges', { op: 'upload', repo: a[1], by: process.env.AGENTS_ID || 'owner' }); if (!r.ok) throw new Error(`${a[1]} not uploaded: ${r.why}`); return `${a[1]} is on GitHub`;
    }
    const r = await call('/merges', { op: 'merge', id: a[0], by: process.env.AGENTS_ID || 'owner' }); if (!r.merged?.length) return `${r.id} already on ${r.base}, task done`; return `${r.id} merged into ${r.merged?.length > 1 ? r.merged.map((d) => `${d.repo} ${d.base} at ${d.sha}`).join(', ') : `${r.base} at ${r.sha}`}, branch ${r.branch} deleted, task done${r.uploading?.length ? '; uploading to GitHub (merges shows it if that fails)' : ''}`;
  },
  // push <repo> [branch]: the server pushes one branch to the repo's GitHub origin, fast-forward only (push.mjs);
  // git push itself stays fenced. repo: a folder under home (squiggles, ~/app). Default branch: the checked-out one.
  // shot <html file | url> <out.png> [width]: the server renders a full-page PNG into the files folder.
  shot: async () => {
    if (a.length < 2 || a.length > 3) throw new Error('usage: shot <html file | url> <out.png> [width]');
    const src = /^https?:\/\//i.test(a[0]) ? a[0] : path.resolve(a[0]);
    const r = await call('/shot', { src, out: a[1], ...(a[2] && { width: a[2] }) });
    return `${r.path}  ${r.width}x${r.height}`;
  },
  push: async () => {
    if (!a[0] || a.length > 2) throw new Error('usage: push <repo> [branch]');
    const r = await call('/push', { repo: a[0], ...(a[1] && { branch: a[1] }) });
    if (!r.ok) process.exitCode = 1;
    return `${r.repo}:${r.branch}  ${r.ok ? r.result : `not pushed: ${r.result}`}${r.commits?.length ? '\n' + r.commits.map((c) => `  ${c}`).join('\n') : ''}`;
  },
  // call <meeting-url> [until <time>] | call status | call leave: the lead joins a call through ~/claude-in-call
  call: async () => {
    if (a[0] === 'leave') return call('/call', { op: 'leave' });
    if (!a[0] || a[0] === 'status') { const c = await call('/call'); return c.live ? `in a call as ${c.name} since ${new Date(c.started).toLocaleTimeString()}${c.ends ? `, until ${c.ends.slice(11)}` : ''} (pid ${c.pid})\n${c.url}\n\n${(c.log || []).join('\n')}` : `not in a call${c.pid ? `\nlast call log:\n${(c.log || []).join('\n')}` : ''}`; }
    const until = a[1] === 'until' ? a.slice(2).join(' ') : a.slice(1).join(' ');
    const r = await call('/call', { op: 'join', url: a[0], ...(until ? { until } : {}) });
    return `joining as ${r.name} (pid ${r.pid})${r.ends ? `; leaves at ${r.ends.slice(11)} + 5 min` : ''}; call status to follow it, call leave to hang up`;
  },
  // screen diff <task> | url <url> | file <path> | annotate <picture> --ring n,x,y... | off [--as <id>]: pin it on the shared screen beside your 1:1; a .mp4/.mov/.webm file plays as video
  // screen status | allow | windows [app] | capture <windowId|app> [out.png] [--json]: this Mac's windows via ScreenCaptureKit, run by the room server.
  // Only `allow` shows the macOS prompt; captures land in the data folder's runs/screens/ (kept 24 h) unless given a path.
  // screen window <windowId|app> [--as <id>]: capture one window and pin it on the shared screen. The whole display only by name: --display.
  // --live 2m: keep it live, refreshed every 3 s while the page shows it, up to 10m.
  screen: async () => {
    if (['status', 'allow', 'windows', 'capture', 'window'].includes(a[0])) {
      const json = a.includes('--json'), r = a.filter((x) => x !== '--json'), run = async (argv) => JSON.stringify(await call('/screen/reader', { argv })); // only the room server starts the helper
      if (r[0] === 'status' || r[0] === 'allow') { const v = JSON.parse(await run([r[0]])); return json ? v : `screen recording: ${v.status}`; }
      if (r[0] === 'windows') { const v = JSON.parse(await run(['windows', ...(r[1] ? ['--app', r.slice(1).join(' ')] : [])])); return json ? v : v.map((w) => `${w.id}  ${w.app}${w.title ? `  ${w.title}` : ''}  ${w.width}x${w.height}${w.active ? '  (front)' : ''}`).join('\n') || 'no windows'; }
      const { mkdirSync } = await import('node:fs'), { resolve } = await import('node:path'), { dataDir } = await import('../config.mjs'), dir = `${dataDir()}/runs/screens/`;
      const into = () => (mkdirSync(dir, { recursive: true }), `${dir}${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
      if (r[0] === 'window') {
        const i = r.indexOf('--as'), as = i >= 0 ? r.splice(i, 2)[1] : process.env.AGENTS_ID, l = r.indexOf('--live'), live = l >= 0 ? r.splice(l, 2)[1] : '', display = r.includes('--display'), target = display ? '--display' : r.slice(1).join(' ');
        if (!as) throw new Error('screen window needs --as <id> outside a squiggle');
        if (!target) throw new Error('screen window <windowId|app>: name one window (screen windows lists them); the whole display only with --display');
        if (live) { // the server captures while the page watches, a frame each 3 s, until the time is up
          const { liveMs } = await import('../live.mjs'), ms = liveMs(live);
          const p = await call(`/squiggles/${as}/screen`, { kind: 'live', arg: target, ms, by: process.env.AGENTS_ID || 'owner' });
          return json ? p : `live on ${as}'s screen for ${live}: ${p.title}`;
        }
        const v = JSON.parse(await run(['capture', target, into()]));
        const t = display ? 'Whole display' : `${v.app}${v.title ? `: ${v.title}` : ''}`;
        const p = await call(`/squiggles/${as}/screen`, { kind: 'file', arg: v.path, title: t, by: process.env.AGENTS_ID || 'owner' });
        return json ? { ...v, title: p.title } : `on ${as}'s screen: ${p.title} (${v.width}x${v.height})\n${v.path}`;
      }
      if (!r[1]) throw new Error('screen capture <windowId|app> [out.png]');
      const last = r.length > 2 && /\.png$/i.test(r[r.length - 1]) ? r.pop() : '', target = r.slice(1).join(' ');
      const v = JSON.parse(await run(['capture', target, last ? resolve(last) : into()]));
      return json ? v : `${v.path}  (${v.app}${v.title ? `: ${v.title}` : ''}, ${v.width}x${v.height})`;
    }
    const i = a.indexOf('--as'), as = i >= 0 ? a.splice(i, 2)[1] : process.env.AGENTS_ID;
    if (!as) throw new Error('screen needs --as <id> outside a squiggle');
    const rings = []; for (let j; (j = a.indexOf('--ring')) >= 0;) rings.push(a.splice(j, 2)[1]);
    if (a[0] === 'annotate') (await import('../annotate.mjs')).checkRings(rings);
    const arg = a.slice(1).join(' '), r = await call(`/squiggles/${as}/screen`, { kind: a[0], arg: (a[0] === 'file' || a[0] === 'annotate') && !/^[~/]/.test(arg) ? `${process.cwd()}/${arg}` : arg, by: process.env.AGENTS_ID || 'owner', ...(rings.length && { rings }) });
    return r.kind === 'off' ? 'screen closed' : `on ${as}'s screen: ${r.title}${r.path ? `\n${r.path}` : ''}`;
  },
  // restart [now|later|status]: plain restart counts down 10s on the owner's open page; now skips that.
  // restart [now|later|force|status]: refused when no server code or config changed since start; force skips that.
  restart: async () => {
    const who = loadConfig().userName || 'the user';
    if (a[0] === 'status') { const r = await call('/restart'); return r.phase === 'asking' ? `counting down on ${who}'s page: ${Math.max(0, Math.round((r.until - Date.now()) / 1000))}s left` : r.phase === 'later' ? `postponed by ${who} at ${new Date(r.at).toLocaleTimeString()}; runs once they are idle on the page` : r.pending ? `pending: waiting for ${r.working} working turn${r.working === 1 ? '' : 's'}` : 'no restart due'; }
    if (a[0] === 'now' || a[0] === 'later') return call('/restart', { op: a[0], by: process.env.AGENTS_ID || 'owner' });
    if (a[0] && a[0] !== 'force') throw new Error('restart [now|later|force|status]');
    return call('/restart', { by: process.env.AGENTS_ID || 'owner', ...(a[0] === 'force' && { force: true }) });
  },
  upgrade: async () => (await import('./upgrade.mjs')).upgrade(a[0]),
  // peers | peer invite [name] | peer join '<code>' | peer cancel | peer add|remove|send | peer on|off: lead-to-lead link to another room over the tailnet
  peers: async () => {
    const r = await call('/peers'), t = (x) => new Date(x).toLocaleString('en-CA', { hour12: false }).slice(0, 17).replace(',', '');
    const rows = r.peers.map((p) => `${p.name}  ${p.url}${p.lastIn ? `  in ${t(p.lastIn)}` : ''}${p.lastOut ? `  out ${t(p.lastOut)}` : ''}${p.lastError ? `  ${p.lastErrorKind === 'unreachable' ? "can't reach" : 'key refused'} ${t(p.lastErrorAt)}: ${p.lastError}` : ''}`);
    return [`peers ${r.on ? 'on' : 'off'}; this room is ${r.self.name}${r.self.url ? ` at ${r.self.url}` : ' (not shared)'}`, ...(r.pending ? [`invite open as ${r.pending.name} until ${t(r.pending.expires)}`] : []), ...rows].join('\n') + (rows.length ? '' : '\nno peers');
  },
  // machines | machine code | machine join '<code>' [name] | machine cancel | machine remove <name> | machine leave: other Macs that run squiggles for this room
  machines: async () => {
    const r = await call('/machines'), t = (x) => new Date(x).toLocaleString('en-CA', { hour12: false }).slice(0, 17).replace(',', '');
    return [`this Mac is ${r.self.name}${r.hub ? `; answers to hub ${r.hub.name} (${r.hub.url})` : ''}`, ...(r.pending ? [`code open until ${t(r.pending.expires)}`] : []),
      ...(r.machines.length ? r.machines.map((m) => `${m.name}  joined ${t(m.joined)}${m.lastSeen ? `  seen ${t(m.lastSeen)}` : ''}`) : ['no machines joined'])].join('\n');
  },
  machine: async () => {
    const [op, x, y] = a;
    if (op === 'code') { const c = await call('/machines', { op }); return `Machine code, works once until ${new Date(c.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. On the other Mac run: machine join '${c.code}'`; }
    if (op === 'join') { const h = await call('/machines', { op, code: x, name: y }); return `joined hub ${h.name} (${h.url})`; }
    if (op === 'cancel' || op === 'leave') return call('/machines', { op });
    if (op === 'remove') return call('/machines', { op, name: x });
    throw new Error("machine code | machine join '<code>' [name] | machine cancel | machine remove <name> | machine leave");
  },
  peer: async () => {
    const [op, name, ...r] = a;
    if (op === 'invite') { const c = await call('/peers', { op, name }); return `Pairing code, works once until ${new Date(c.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Give it to the other room's 'peer join':\n${c.code}`; }
    if (op === 'join') { const p = await call('/peers', { op, code: name }); return `linked ${p.name} (${p.url})`; }
    if (op === 'cancel' || op === 'on' || op === 'off') return call('/peers', { op });
    if (op === 'add') { const p = await call('/peers', { op, name, url: r[0], key: r[1] }); return `${p.name} added (${p.url}). Its key is in ${p.keyFile} (only you can read it): give it to the other room's 'peer add', then delete the file. 'peer invite' is easier.`; }
    if (op === 'remove' || op === 'send') return call('/peers', { op, name, text: r.join(' ') });
    throw new Error("peer invite [name] | peer join '<code>' | peer cancel | peer add <name> <url> [key] | peer remove <name> | peer send <name> \"<text>\" | peer on|off");
  },
  // quit [now]: end every squiggle and the server; the login item stays off until Squiggles.app opens it. Only when the user says.
  quit: () => call('/quit', { now: a[0] === 'now', by: process.env.AGENTS_ID || 'owner' }),
  // files [query] | file add <path> [for <id>] | file rm <name>: files/ plus the read-only folders, newest first; only files/ takes adds and deletes.
  files: async () => (await call(`/files?q=${encodeURIComponent(a.join(' '))}`)).files.map((f) => `${new Date(f.mtime).toISOString().slice(0, 10)}  ${f.src === 'files' ? f.name : `${f.src}/${f.name}`}${f.by ? `  by ${f.by}` : ''}${f.task ? `  ${f.task}` : ''}\n    ${f.path}`).join('\n') || 'no files',
  file: async () => {
    const [op, ...r] = a;
    if (op === 'add') {
      if (!r[0] || (r[1] && (r[1] !== 'for' || !r[2]))) throw new Error('file add <path> [for <id>]');
      const { readFileSync } = await import('node:fs'), { resolve, basename } = await import('node:path');
      const f = await call('/files', { op, name: basename(r[0]), data: readFileSync(resolve(r[0])).toString('base64'), for: r[2], by: process.env.AGENTS_ID || 'owner' });
      return `${f.path}${f.task ? `  (${f.task} for ${r[2]})` : ''}`;
    }
    if (op === 'rm') return `${(await call('/files', { op, name: r[0] })).removed} removed`;
    throw new Error('file add <path> [for <id>] | file rm <name>');
  },
  // humans | human add "<name>" [avatar] | human edit <id> name|avatar <value> | human remove <id>
  humans: async () => (await call('/humans')).humans.map((h) => `${h.id}  ${h.name}${h.avatar ? `  ${h.avatar.length > 40 ? 'image' : h.avatar}` : ''}`).join('\n'),
  human: async () => {
    const [op, ...r] = a, show = (h) => `${h.id}  ${h.name}${h.avatar ? `  ${h.avatar.length > 40 ? 'image' : h.avatar}` : ''}`;
    if (op === 'add') return show(await call('/humans', { op, name: r[0], avatar: r[1] }));
    if (op === 'edit') { if (!['name', 'avatar'].includes(r[1])) throw new Error('human edit <id> name|avatar <value>'); return show(await call('/humans', { op, id: r[0], [r[1]]: r.slice(2).join(' ') })); }
    if (op === 'remove') { const h = await call('/humans', { op, id: r[0] }); return `${h.name} removed`; }
    throw new Error('human add|edit|remove');
  },
  // share on|off|status: the room on the tailnet (tailscale serve). share cloudflare on|off|status: a public quick tunnel.
  share: async () => {
    if (a[0] === 'cloudflare') {
      const op = a[1] || 'status'; if (!['on', 'off', 'status'].includes(op)) throw new Error('share cloudflare on|off|status');
      const cf = (op === 'status' ? await call('/share') : await call('/share', { via: 'cloudflare', on: op === 'on' })).cloudflare || {};
      if (cf.off) return 'Cloudflare sharing is off: set "cloudflare": true in config.json';
      return cf.on ? `shared on the internet: ${cf.url}` : cf.error ? `not shared on the internet: ${cf.error}` : 'not shared on the internet';
    }
    const op = a[0] || 'status'; if (!['on', 'off', 'status'].includes(op)) throw new Error('share on|off|status|cloudflare on|off|status');
    const st = op === 'status' ? await call('/share') : await call('/share', { on: op === 'on' });
    return st.on ? `shared on the tailnet: ${st.url}` : 'not shared on the tailnet';
  },
  // inbox: the user's dropped notes, unread (waiting for the lead) and read
  inbox: async () => {
    const { unread, read } = await call('/inbox'), t = (f) => new Date(f.mtime).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return [`unread: ${unread.length ? '' : 'none'}`, ...unread.map((f) => `  ${f.name}  ${t(f)}`), `read: ${read.length ? '' : 'none'}`, ...read.slice(0, 20).map((f) => `  ${f.name}  ${t(f)}`)].join('\n');
  },
  limit: async () => {
    const l = await call('/limit'), t = (x) => new Date(x).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return l.until ? `session limit hit, stated reset ${t(l.until)} (display only: wakes carry on)` : 'no session limit reported';
  },
  remove: () => call(`/squiggles/${a[0]}/remove`, {}),
  // emojis [query]: names from the pack, for react and the page's picker search.
  emojis: async () => { const q = (a[0] || '').toLowerCase(), l = ((await call('/react')).pack || []).filter((n) => n.includes(q)); return l.map((n) => `:${n}:`).join(' ') || 'no match'; },
  // room radio <on|off|fip|fipjazz|...> | room volume <0-1> | room voices on|off | room typing on|off | room reactions on|off | room chatter quiet|normal|lively | room theme flat|clean | room characters <generator> | room view chat [#team|#lead|#<goal>|@<id>] | room view room|lead|meeting|team|calendar|goals|tasks|merge|review|files|settings | room view files <name> (preview) | room view apps | room view blocked|rethink | room keys | room view keys|jump | room fold|unfold active|hold|next|done|areas | room view 1on1 <id> | room view calendar week|month | room view settings [room|characters|squiggles|people|sharing|defaults|security] | room chat <id> ["<draft>"] | room lock
  // room passcode set <code>|clear|status|local on|off: optional lock-screen passcode. Once set, changing it asks for the current one.
  room: async () => {
    if (a[0] === 'autowake') {
      if (a.length === 1) return `autowake ${(await call('/room')).autowake === 'on' ? 'on' : 'off'}`;
      if (a.length !== 2 || !['on', 'off'].includes(a[1])) throw new Error('room autowake [on|off]');
      return call('/room', { action: 'autowake', value: a[1] });
    }
    if (a[0] === 'passcode') {
      const op = a[1] || 'status', b = op === 'set' ? { op, code: a[2] } : op === 'local' ? { op, on: a[2] === 'on' } : { op };
      if (op === 'set' && !a[2]) throw new Error('room passcode set <code>');
      if (op === 'local' && !['on', 'off'].includes(a[2])) throw new Error('room passcode local on|off');
      if (['set', 'clear', 'local'].includes(op)) b.old = await codeIfSet('the current passcode');
      const r = op === 'status' ? await call('/passcode') : await call('/passcode', b);
      const own = op === 'status' ? `\npeople with their own: ${r.codes?.join(', ') || 'none'} (set them in the browser: Settings, Security)` : '';
      return r.set ? `passcode on${r.localSkips ? ', this Mac skips it' : ''}${own}` : `passcode off${r.sharingOff ? ', sharing off too' : ''}`;
    }
    // room keys: the shortcut list, from the same table as the page's ? overlay. room view keys opens that overlay, room view apps the app menu, room view jump the ⌘K jump.
    if (a[0] === 'keys') {
      const { KEYS } = createRequire(import.meta.url)('../ui/keys.js'), w = Math.max(...KEYS.flatMap(([, r]) => r.map(([k]) => k.length)));
      return KEYS.map(([g, rows]) => `${g}\n${rows.map(([k, d]) => `  ${k.padEnd(w)}  ${d}`).join('\n')}`).join('\n\n');
    }
    // Both start off in every browser; a missing value must not turn them on.
    if (['voices', 'typing'].includes(a[0]) && !['on', 'off'].includes(a[1])) throw new Error(`room ${a[0]} on|off`);
    if (a[0] === 'radio' && !/^(on|off|fip[a-z]*)$/.test(a[1] || '')) throw new Error('room radio on|off|fip|fipgroove|fipjazz|fipelectro|fipreggae|fiprock|fipnouveautes|fippop');
    if (a[0] === 'reactions' && !['on', 'off'].includes(a[1])) throw new Error('room reactions on|off');
    if (a[0] === 'theme' && !['flat', 'clean'].includes(a[1])) throw new Error('room theme flat|clean');
    // Goals columns: fold or unfold on every open page; each browser remembers it.
    if ((a[0] === 'fold' || a[0] === 'unfold') && !['active', 'hold', 'todo', 'next', 'done', 'areas'].includes(a[1])) throw new Error(`room ${a[0]} active|hold|next|done|areas`);
    return call('/room', { action: a[0], value: a[1], ...(a[0] === 'chat' ? (a[2] ? { text: a.slice(2).join(' ') } : {}) : a[2] ? { id: a[2] } : {}) });
  },
  // slots [<provider> <n>|off|default]: at most n turns at once on a provider; the rest wait in line. Lead or the user only.
  // burn [on|off]: every frequent Claude squiggle wakes back to back; off restores the schedule. The page or the lead.
  burn: async () => {
    if (!a[0]) return (await call('/room')).burn === 'on' ? 'burn on' : 'burn off';
    if (!['on', 'off'].includes(a[0])) throw new Error('burn on|off');
    await call('/room', { action: 'burn', value: a[0] }); return `burn ${a[0]}`;
  },
  // uploads [on|off]: after a merge the server sends that repo's main to GitHub. Off by default. The page or the lead.
  uploads: async () => {
    if (!a[0]) return [`uploads ${(await call('/room')).uploads === 'on' ? 'on' : 'off'}`, await uploadLines()].filter(Boolean).join('\n');
    if (!['on', 'off'].includes(a[0])) throw new Error('uploads on|off');
    await call('/room', { action: 'uploads', value: a[0] }); return `uploads ${a[0]}`;
  },
  slots: async () => {
    if (!a[0]) { const d = await call('/slots'); return d.keys.map((k) => { const lim = Object.hasOwn(d.limits, k) ? d.limits[k] : d.defaults[k], w = d.waiting.filter((x) => x.key === k);
      return `${k}  ${lim ? `${d.busy[k] || 0} of ${lim}` : `${d.busy[k] || 0}, no cap`}${Object.hasOwn(d.limits, k) ? '' : ' (default)'}${w.length ? `  waiting: ${w.map((x) => x.id).join(', ')}` : ''}`; }).join('\n'); }
    if (a[1] == null) throw new Error('slots <claude|codex> <n>|off|default');
    return call('/slots', { [a[0]]: a[1] });
  },
  // providers [look]: the AI CLIs on this Mac, which are ready and the models they offer; look asks them again.
  providers: async () => {
    if (a[0] && a[0] !== 'look') throw new Error('providers [look]');
    const d = a[0] ? await call('/providers', {}) : await call('/providers');
    return [d.starting, ...d.list.map((p) => `${p.label}  ${p.why || (p.runs ? 'ready' : 'signed in, but squiggles can\'t run on it yet')}${p.why === 'signed out' ? ` (run: ${p.login})` : ''}${p.setup ? `, once: ${p.setup}` : ''}${p.models.length ? `\n  ${p.stale ? 'last seen: ' : ''}${p.models.slice(0, 30).map((m) => m.id + (m.isDefault ? ' (default)' : '')).join(', ')}${p.models.length > 30 ? ` and ${p.models.length - 30} more` : ''}` : ''}`)].filter(Boolean).join('\n') || 'not looked yet: providers look';
  },
  // defaults [model|effort|every <value>]: what a new squiggle starts with. 'default' clears model or effort.
  defaults: () => {
    if (!a[0]) return call('/defaults');
    if (a[1] == null) throw new Error('defaults model|effort|every <value> (default clears model or effort)');
    return call('/defaults', { [a[0]]: a[1] === 'default' ? '' : a[1] });
  },
  rename: () => call(`/squiggles/${a[0]}/update`, { name: a[1], ...(a[2] ? { role: a[2] } : {}) }),
  create: () => { if (a.slice(0, 6).length < 6 || a.slice(0, 6).some((x) => !String(x).trim()) || !/^\d+$/.test(a[4])) throw new Error('usage: create <id> <name> <role> <cwd> <every> <charter> (every in minutes, 0 for none)'); return call('/squiggles', { id: a[0], name: a[1], role: a[2], cwd: a[3], every: a[4], charter: a[5] }); },
  // look <id> [<generator>[:<options>]|<character>|auto|shuffle]: the squiggle's character; auto follows the room default
  // (room characters <generator>); shuffle rerolls the seed. Options: a bare value or k=v,k=v, checked against ui/cast.js.
  look: async () => {
    if (a[1] === 'shuffle') return call(`/squiggles/${a[0]}/update`, { lookSeed: Math.floor(Math.random() * 1e9) });
    if (!a[1] || a[1] === 'auto') return call(`/squiggles/${a[0]}/update`, { look: '' });
    const vm = await import('node:vm'), { readFileSync, readdirSync } = await import('node:fs'), ctx = vm.createContext({}), gdir = new URL('../ui/gen/', import.meta.url);
    const files = readdirSync(gdir).filter((f) => f.endsWith('.js')).sort((x, y) => y.endsWith('-parts.js') - x.endsWith('-parts.js') || x.localeCompare(y));
    for (const u of [new URL('../ui/cast.js', import.meta.url), ...files.map((f) => new URL(f, gdir))]) vm.runInContext(readFileSync(u, 'utf8'), ctx);
    const { gen, opts } = ctx.parseLook(a[1]), G = ctx.GENS[gen], want = a[1].split(':')[0].toLowerCase();
    const given = a[1].includes(':') ? a[1].slice(a[1].indexOf(':') + 1).split(',').filter(Boolean).length : 0;
    if (G && gen === want && Object.keys(opts).length < given) return `unknown option. ${gen} takes a bare ${Object.keys(G.options)[0]} or k=v with k one of: ${Object.keys(G.options).join(', ')}. Values: ${Object.entries(G.options).map(([k, v]) => `${k}: ${v.join(' ')}`).join('; ')}`;
    if (!G || (gen !== want && !opts.character) || Object.keys(opts).length < given) return `unknown look. generators: ${Object.keys(ctx.GENS).join(', ')}; cast characters: ${ctx.LOOKS.join(', ')}`;
    const first = Object.keys(G.options)[0], ks = Object.keys(opts);
    const o = ks.length === 1 && ks[0] === first ? opts[first] : ks.map((k) => `${k}=${opts[k]}`).join(',');
    return call(`/squiggles/${a[0]}/update`, { look: gen + (o ? ':' + o : '') });
  },
  // calendar [from] [to] [calendar] [--notes] [--json] | calendar list | status | allow: this Mac's calendars via EventKit, read-only, local (no server).
  // Dates YYYY-MM-DD, today or tomorrow; to is inclusive. Only `allow` shows the macOS prompt.
  // --notes adds location and notes, which the invite's sender wrote: fenced and line-prefixed as untrusted data.
  calendar: async () => {
    const run = macHelper('calendar-reader', 'CalendarReader', 'the calendar reader');
    const json = a.includes('--json'), notes = a.includes('--notes'), r = a.filter((x) => x !== '--json' && x !== '--notes'), day = (x) => x === 'today' || x === 'tomorrow' || /^\d{4}-\d{2}-\d{2}$/.test(x);
    const iso = (x) => { if (x !== 'today' && x !== 'tomorrow') return x; const d = new Date(); if (x === 'tomorrow') d.setDate(d.getDate() + 1); return d.toLocaleDateString('sv'); };
    const sub = ['status', 'allow', 'list'].includes(r[0]) ? r[0] : 'events', dates = r.filter(day).map(iso), cal = sub === 'events' && r.find((x) => !day(x));
    const argv = sub === 'list' ? ['calendars'] : sub !== 'events' ? [sub] : ['events', ...(dates[0] ? ['--from', dates[0]] : []), ...(dates[1] ? ['--to', dates[1]] : []), ...(cal ? ['--calendar', cal] : []), ...(notes ? ['--notes'] : [])];
    const v = JSON.parse(await run(argv));
    if (json || sub === 'status' || sub === 'allow') return sub === 'status' || sub === 'allow' ? (json ? v : `calendar access: ${v.status}`) : v;
    if (sub === 'list') { const { oneLine } = await import('../calendar.mjs'); return v.map((c) => oneLine(`${c.title}  (${c.source}, ${c.type})`)).join('\n') || 'no calendars'; }
    return (await import('../calendar.mjs')).eventsText(v);
  },
  set: () => {
    const v = a[2] === 'true' ? true : a[2] === 'false' ? false : /^\d+$/.test(a[2]) ? Number(a[2]) : a[2];
    return call(`/squiggles/${a[0]}/update`, { [a[1]]: v });
  },
};

if (!cmds[cmd]) {
  // One command per line, so branches adding commands touch different lines.
  console.log('usage: agents.mjs ' + [
    'list',
    'team',
    'stuck',
    'usage [days]',
    'wake <id> [why|dream]',
    'tell <id> <text> [--image <path>] [--pin x,y]... [--about <item: pick, ask, watch or task id>]',
    'stop <id>',
    'clear <id>',
    'remove <id>',
    'emojis [query]',
    'room radio|volume|voices|typing|chatter|theme|characters|view|chat <value>',
    'room autowake [on|off]',
    'room reactions on|off',
    'react <chat> <emoji> [words from the message]',
    'room passcode set <code>|clear|status|local on|off',
    'room view chat [#team|#<goal>|@<id>]',
    'room view 1on1 <id>',
    'room view calendar week|month',
    'room view settings [room|characters|squiggles|people|sharing|defaults|security]',
    'room view blocked|rethink',
    'room keys',
    'room view keys|jump',
    'room view apps',
    'room fold|unfold active|hold|next|done|areas',
    'room lock',
    'room reload',
    'call <meeting-url> [until <time>]',
    'call status',
    'call leave',
    'restart [now|later|force|status]',
    'load [days]',
    'cost [days]',
    'notes <query>',
    'quit [now]',
    'machines',
    'machine code',
    'machine join "<code>" [name]',
    'machine cancel',
    'machine remove <name>',
    'machine leave',
    'peers',
    'peer invite [name]',
    'peer join "<code>"',
    'peer cancel',
    'peer add <name> <url> [key]',
    'peer remove <name>',
    'peer send <name> "<text>"',
    'peer on|off',
    'upgrade [check]',
    'limit',
    'inbox',
    'needs',
    'screen diff <task>|url <url>|file <path>|off [--as <id>]',
    'screen annotate <picture> --ring n,x,y [--ring ...]',
    'screen status|allow',
    'screen windows [app]',
    'screen capture <windowId|app> [out.png]',
    'screen window <windowId|app>|--display [--live 2m] [--as <id>]',
    'share on|off|status',
    'share cloudflare on|off|status',
    'defaults [model|effort|every <value>]',
    'slots [<provider> <n>|off|default]',
    'providers [look]',
    'burn [on|off]',
    'uploads [on|off]',
    'asks [all]',
    'ask run "<cmd>" "<why>" --tried "<what you tried>" --asked "<teammate>: <what they said>"',
    'needs lead',
    'ask pass <id>',
    'ask back <id> "<who>: <what to do>"',
    'ask show <id>',
    'ask deny <id> ["note"]',
    'waits [all|<id>]',
    'wait add "<what>" --file <path>|--pid <pid> [--host <user@host>] [--every 2m] [--for 4h] [--task <id>]',
    'wait add "<what>" --task <id> --until todo|doing|waiting|blocked|review|done [--for 3d]',
    'wait drop <id>',
    'watches [all|<id>]',
    'watch add "<read-only command>" [--every 30m] [--timeout 10m] [--added] [--ignore <regex>] [--cwd <dir>] [--task <id>]',
    'watch drop <id>',
    'picks [all]',
    'pick ask "<question>" "<option>" "<option>" [--why "<context>"] [--images a,b] [--task <id>]',
    'pick <id> <option>',
    'pick later <id> [when: 3h default, or 30m|2h|1d|tonight|tomorrow|HH:MM|now]',
    'pick drop <id>',
    'files [query]',
    'file add <path> [for <id>]',
    'file rm <name>',
    'calendar [from] [to] [calendar] [--notes] [--json]',
    'calendar list|status|allow',
    'humans',
    'human add "<name>" [avatar]',
    'human edit <id> name|avatar <value>',
    'human remove <id>',
    'tail <id> [n]',
    'journal <id>',
    'private <id> on|off',
    'channels [join|leave|star|unstar|mute|unmute|open|close <channel>] [--all] [--human <id>]',
    'channels browse [goals|channels|archived] [words] [--human <id>]',
    'read <#team|#lead|#goal|@id> [n]',
    'post <#team|#lead|#goal|@id> "<text>" [--lead] [--image <path>]',
    'charter <id> [new text]',
    'rename <id> <name> [role]',
    'create <id> <name> <role> <cwd> <every> <charter>',
    'set <id> <field> <value>',
    'set <id> wakes "9:00, 13:00"|"weekdays 9:00-11:00"|off',
    'look <id> [<generator>[:<options>]|character|auto|shuffle]',
    'goals',
    'goal add|move|confirm|owner|note|repos|merge|kind|edit|drop ...',
    'goal due <id> <YYYY-MM-DD>|clear',
    'tasks [goal|owner]',
    'task add "<title>" <goal> <owner> [--alert serious|normal]',
    'task add|move|confirm|edit|needs|drop ...',
    'task needs <id> add "<owner>: <text>"|done|undo|drop <n>|tag <n> <owner>|clear',
    'task after <id> add "<owner>: <text>"|done|undo|drop <n>|tag <n> <owner>|clear',
    'task needs|after <id> edit <n> "<new line>"',
    'task needs|after <id> add "Owner: <text>" --tried "<what you tried>" --asked "<teammate>: <what they said>"',
    'task needs|after <id> pass <n>|back <n> "<squiggle>: <what to do>"',
    'task needs|after <id> more <n> "<full steps>"|--file <path>',
    'task move <id> review [repo:]<branch> ["<test result>"] --ask "<plain words>"',
    'meetings [days] [from YYYY-MM-DD]',
    'meeting add "<title>" "<when>" <id,id> [once|daily|weekdays|weekly] ["<agenda>"]',
    'meeting edit <id> <field> <value>',
    'meeting cancel <id> [date]',
    'meeting start <id>',
    'meeting next',
    'meeting end',
    'meeting now',
    'meet now <id,id> ["topic"] [--presenters <id,id>]',
    'meet merges',
    'merges [refresh]',
    'push <repo> [branch]',
    'shot <html file | url> <out.png> [width]   (full page, scripts off, no local or tailnet hosts)',
    'worktrees [check]',
    'task worktree <id> [repo]',
    'task base <id> <branch>|auto',
    'suggest "<one line>" [evidence]',
    'suggest --big "<the change and what it buys>" [evidence]',
    'suggestions [all|big]',
    'suggestion accept <id> <goal> <owner>',
    'suggestion decline <id> "<why>"',
    'suggestion back <id> "<why, or the catch>"',
    'merge <task>',
    'merge diff <task>',
    'merge back <task> "<note>"',
    'merge upload <repo>',
  ].join(' | '));
  process.exit(1);
}
try {
  const r = await cmds[cmd]();
  console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1));
} catch (e) {
  console.error(String(e.message || e));
  process.exit(1);
}
