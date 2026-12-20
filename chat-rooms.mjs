// Channels people make.
// chat-channels.json: { <slug>: { name, purpose, private, by, members, at, archived } }; ids are 'ch:<slug>'.
// Posts and system rows live in chat/<slug>.jsonl, since they belong to no one squiggle's history.
import fs from 'node:fs';
import path from 'node:path';

const RESERVED = new Set(['team', 'lead', 'new', 'browse']);

// What the user types, as the channel's name: lowercase with hyphens, up to 40.
export function slugify(s) {
  return String(s || '').toLowerCase().replace(/^#/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '');
}

// Why a name can't be used, or ''. taken(slug) covers goal ids and existing channels.
export function nameRefusal(slug, taken = () => false) {
  if (!slug) return 'Give it a name';
  if (RESERVED.has(slug) || taken(slug)) return `#${slug} is taken`;
  return '';
}

export function createChatRooms(root) {
  const FILE = path.join(root, 'chat-channels.json'), DIR = path.join(root, 'chat');
  const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
  const write = (all) => { const tmp = `${FILE}.tmp`; fs.writeFileSync(tmp, JSON.stringify(all, null, 2) + '\n'); fs.renameSync(tmp, FILE); };
  const logOf = (slug) => path.join(DIR, `${slug}.jsonl`);
  const append = (slug, row) => { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(logOf(slug), JSON.stringify(row) + '\n'); return row; };
  const slugOf = (ch) => String(ch || '').replace(/^ch:/, '');
  const get = (ch) => { const slug = slugOf(ch), c = read()[slug]; return c ? { slug, ...c } : null; };
  const must = (ch) => { const c = get(ch); if (!c) throw new Error(`no channel #${slugOf(ch)}`); return c; };
  const save = (c) => { const all = read(), { slug, ...rest } = c; all[slug] = rest; write(all); return c; };
  const canSee = (c, who) => !c.private || c.members.includes(who);
  const canEdit = (c, who) => who === 'owner' || who === c.by;
  const list = (who) => Object.entries(read()).map(([slug, c]) => ({ slug, ...c })).filter((c) => canSee(c, who));
  const names = (ids, nameOf) => { const n = ids.map(nameOf); return n.length < 3 ? n.join(' and ') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`; };

  // by: the person or squiggle making it; members: who else is in from the start.
  function create({ name, purpose = '', private: priv = false, by, members = [], taken = () => false, nameOf = (x) => x, now = Date.now() }) {
    const slug = slugify(name), no = nameRefusal(slug, (s) => taken(s) || !!read()[s]);
    if (no) throw new Error(no);
    if (!by) throw new Error('who is making it?');
    const others = [...new Set(members.filter((m) => m && m !== by))];
    const c = save({ slug, name: slug, purpose: String(purpose).trim().slice(0, 200), private: !!priv, by, members: [by, ...others], at: now, archived: false });
    append(slug, { ts: now, k: 'sys', text: `${nameOf(by)} created #${slug}` });
    if (others.length) append(slug, { ts: now, k: 'sys', text: `${nameOf(by)} added ${names(others, nameOf)}` });
    return { ...c, added: others };
  }
  // Anyone in a public channel can add; a private one's members can. Added straight away, no accept step.
  function add(ch, ids, by, { nameOf = (x) => x, now = Date.now() } = {}) {
    const c = must(ch);
    if (c.archived) throw new Error(`#${c.slug} is archived`);
    if (c.private && !c.members.includes(by) && by !== 'owner') throw new Error(`only people in #${c.slug} can add to it`);
    const fresh = [...new Set(ids)].filter((x) => x && !c.members.includes(x));
    if (!fresh.length) return { ...c, added: [] };
    save({ ...c, members: [...c.members, ...fresh] });
    append(c.slug, { ts: now, k: 'sys', text: `${nameOf(by)} added ${names(fresh, nameOf)}` });
    return { ...get(ch), added: fresh };
  }
  function remove(ch, id, by, { nameOf = (x) => x, now = Date.now() } = {}) {
    const c = must(ch);
    if (!canEdit(c, by)) throw new Error(`only ${nameOf(c.by)} and the owner can remove people from #${c.slug}`);
    if (!c.members.includes(id)) throw new Error(`${nameOf(id)} isn't in #${c.slug}`);
    save({ ...c, members: c.members.filter((x) => x !== id) });
    append(c.slug, { ts: now, k: 'sys', text: `${nameOf(by)} removed ${nameOf(id)}` });
    return get(ch);
  }
  // Throws when a post in a private channel names someone who isn't in it.
  function mayName(ch, ids, { nameOf = (x) => x } = {}) {
    const c = must(ch), out = c.private ? ids.filter((x) => !c.members.includes(x)) : [];
    if (out.length) throw new Error(`Not sent: ${names(out, nameOf)} ${out.length > 1 ? "aren't" : "isn't"} in #${c.name}, which is private. Add them first, or take the @ off.`);
  }
  // Joining a public channel makes you a member; leaving stops it (the creator stays its owner).
  function join(ch, who) {
    const c = must(ch);
    if (!canSee(c, who)) throw new Error(`no channel #${c.slug}`);
    if (c.archived) throw new Error(`#${c.slug} is archived`);
    return c.members.includes(who) ? c : save({ ...c, members: [...c.members, who] });
  }
  function leave(ch, who) { const c = get(ch); return c && c.members.includes(who) ? save({ ...c, members: c.members.filter((x) => x !== who) }) : c; }
  function edit(ch, by, field, value, { nameOf = (x) => x, taken = () => false, now = Date.now() } = {}) {
    const c = must(ch);
    if (!canEdit(c, by)) throw new Error(`only ${nameOf(c.by)} and the owner can change #${c.slug}`);
    if (field === 'purpose') { save({ ...c, purpose: String(value || '').trim().slice(0, 200) }); append(c.slug, { ts: now, k: 'sys', text: `${nameOf(by)} set the purpose: ${String(value || '').trim() || '(none)'}` }); return get(ch); }
    if (field === 'archive') { save({ ...c, archived: true }); append(c.slug, { ts: now, k: 'sys', text: `${nameOf(by)} archived #${c.slug}` }); return get(ch); }
    if (field === 'name') {
      // A rename keeps the slug (links and logs stay put) and changes what the sidebar shows.
      const shown = slugify(value), no = nameRefusal(shown, (s) => s !== c.name && (taken(s) || Object.entries(read()).some(([k, x]) => k !== c.slug && (k === s || x.name === s))));
      if (no) throw new Error(no);
      save({ ...c, name: shown }); append(c.slug, { ts: now, k: 'sys', text: `${nameOf(by)} renamed #${c.name} to #${shown}` }); return get(ch);
    }
    throw new Error(`can't change ${field}`);
  }
  function post(ch, from, text, { imgs, now = Date.now() } = {}) {
    const c = must(ch);
    if (c.archived) throw new Error(`#${c.name} is archived: it's read-only`);
    return append(c.slug, { ts: now, k: 'post', from, text, ...(imgs?.length && { imgs }) });
  }
  function rows(ch, n = 200) {
    let t = ''; try { t = fs.readFileSync(logOf(slugOf(ch)), 'utf8'); } catch { return []; }
    return t.split('\n').filter(Boolean).slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }
  return { get, list, canSee, create, add, remove, mayName, join, leave, edit, post, rows };
}
