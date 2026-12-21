// Chat attachments: the page or CLI sends data URLs; each is saved under files/ and
// the squiggle gets its path in the text. Claude also gets images as image blocks and PDFs as document blocks.
// A data URL may carry ;name=<encoded file name> so the saved file keeps a readable name.
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf', 'application/json': 'json' };
const TEXT_EXT = /^(txt|md|csv|json|log|yaml|yml|html|xml|js|mjs|ts|py|sh|swift|css)$/;
const NAME = /^chat-\d{14}-[a-z0-9]{4}(-[a-z0-9-]{1,40})?\.([a-z0-9]{2,5})$/;
export const isImage = (f) => /\.(png|jpg|gif|webp)$/i.test(f);

// write: how a file is stored; messages between two people encrypt theirs.
export function createAttach(dir, { write = fs.writeFileSync } = {}) {
  // name: the hub's file name for the same file (t6139), so its chat shows its own copy; kept only if it's a fresh chat name.
  function save(url, name = '') {
    const m = /^data:([a-z]+\/[a-z0-9.+-]+)((?:;[a-z]+=[^;,]*)*);base64,([A-Za-z0-9+/=]+)$/i.exec(url || '');
    const given = m && /;name=([^;,]*)/.exec(m[2])?.[1], orig = given ? decodeURIComponent(given) : '';
    const ext0 = path.extname(orig).slice(1).toLowerCase(), mime = m?.[1].toLowerCase();
    const ext = m && (TYPES[mime] || (/^text\//.test(mime) || TEXT_EXT.test(ext0) ? (TEXT_EXT.test(ext0) ? ext0 : 'txt') : ''));
    if (!ext) throw new Error('attachments must be images (png, jpeg, gif, webp), PDFs or text files');
    const buf = Buffer.from(m[3], 'base64');
    if (buf.length > 20e6) throw new Error('attachment over 20 MB');
    fs.mkdirSync(dir, { recursive: true });
    const slug = path.basename(orig, path.extname(orig)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const n = NAME.exec(String(name));
    const f = n && n[2] === ext && !fs.existsSync(path.join(dir, name)) ? name : `chat-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${Math.random().toString(36).slice(2, 6)}${slug ? `-${slug}` : ''}.${ext}`;
    write(path.join(dir, f), buf);
    return f;
  }
  // Claude takes up to 5 MB per image and 32 MB per request; bigger files and text go by path only (the text names them).
  function block(f) {
    const ext = path.extname(f).slice(1).toLowerCase(), buf = fs.readFileSync(path.join(dir, f));
    if (isImage(f)) return buf.length > 5e6 ? null : { type: 'image', source: { type: 'base64', media_type: `image/${ext === 'jpg' ? 'jpeg' : ext}`, data: buf.toString('base64') } };
    if (ext === 'pdf') return buf.length > 15e6 ? null : { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } };
    return null;
  }
  return { save, block };
}
