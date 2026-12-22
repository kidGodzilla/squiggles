// Direct messages between two people. One log per pair, shared by both: squiggles/_people/private/<a>+<b>.jsonl,
// with its attachments in a folder beside it. fence.mjs already closes squiggles/<any>/private/ to every squiggle but the lead,
// so the words stay out of chat/ and files/, which every squiggle can read. The folder holds no squiggle.json, so it's never one.
// Lines and attachments are encrypted with the key beside them, because a search from a folder above passes the fence and would
// print them. That stops accidents, not a squiggle set on getting round the fence.
// The pair always includes the caller: nobody can name two other people, so a third person has no way to ask for a thread.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createAttach } from './attach.mjs';

const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };
const mkdir = (d) => fs.mkdirSync(d, { recursive: true, mode: 0o700 });

export function createChatPeople(root) {
  const DIR = path.join(root, 'squiggles', '_people', 'private');
  mkdir(DIR); // there before any squiggle starts: a running one's fence lists only the folders it found
  const KEY = path.join(DIR, 'key'), logs = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.jsonl'));
  // A lost key is never replaced while there are messages: a new one would hide that the old ones can't be read.
  if (!fs.existsSync(KEY) && !logs().length) fs.writeFileSync(KEY, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
  const key = () => { try { return fs.readFileSync(KEY); } catch { throw new Error("the key to people's messages is missing (squiggles/_people/private/key)"); } };
  // `at` ties the bytes to their thread and file name, so none can be moved to another.
  const seal = (buf, at) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(at)), body = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); };
  const open = (b, at) => { const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(at)).setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); };
  const stored = (p, name) => path.join(p, crypto.createHash('sha256').update(name).digest('hex').slice(0, 32)); // a file's own name can say what it is
  const has = (id) => logs().some((f) => f.slice(0, -6).split('+').includes(encodeURIComponent(id)));
  const pair = (a, b) => {
    if (!a || !b) throw new Error('a direct message needs two people');
    if (a === b) throw new Error("you can't message yourself");
    return path.join(DIR, [a, b].map(encodeURIComponent).sort().join('+')); // + can't be in an encoded id
  };
  function post(from, to, text, { images = [], asked = [], now = Date.now() } = {}) {
    const p = pair(from, to);
    let names = [];
    if (images.length) { mkdir(p); const at = createAttach(p, { write: (f, buf) => { const n = path.basename(f); fs.writeFileSync(stored(p, n), seal(buf, `${path.basename(p)}/${n}`), { mode: 0o600 }); } }); names = images.map((u) => at.save(u)); }
    const row = { ts: now, k: 'post', from: { kind: 'human', id: from }, text, ...(names.length && { files: names }), ...(asked.length && { asked }) }; // asked: the @named squiggles, who answer in their own chats
    fs.appendFileSync(`${p}.jsonl`, seal(JSON.stringify(row), path.basename(p)).toString('base64') + '\n', { mode: 0o600 });
    return row;
  }
  // As `me` sees them: an attachment's address names the other person, and the server takes `me` from the session.
  function rows(me, other, n = 200) {
    const p = pair(me, other); let t = ''; try { t = fs.readFileSync(`${p}.jsonl`, 'utf8'); } catch { return []; }
    return t.split('\n').filter(Boolean).slice(-n).map((l) => { try { return JSON.parse(open(Buffer.from(l, 'base64'), path.basename(p))); } catch { return null; } }).filter(Boolean)
      .map(({ files, ...r }) => ({ ...r, ...(files && { imgs: files.map((f) => `/api/chat/file/${encodeURIComponent(other)}/${f}`) }) }));
  }
  // Text of any kind is served as plain text, so an attached page never runs in the room.
  function file(me, other, name) {
    if (!/^chat-[a-z0-9.-]+$/.test(name)) return null;
    try { const p = pair(me, other); return { body: open(fs.readFileSync(stored(p, name)), `${path.basename(p)}/${name}`), type: MIME[path.extname(name).slice(1)] || 'text/plain; charset=utf-8' }; } catch { return null; }
  }
  return { post, rows, file, has };
}
