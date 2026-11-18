// The user's drop box: files in <data>/inbox go to the lead, then move to inbox/read/. Text is pasted in;
// PDFs, spreadsheets and other binaries go by path, so the lead opens them with Read instead of getting raw bytes.
// Files stay put until the lead can take them (idle, no session limit), so a restart or a limit loses nothing.
import fs from 'node:fs';
import path from 'node:path';

const BIN = /\.(pdf|xlsx?|docx?|pptx?|key|numbers|pages|zip|gz|tgz|png|jpe?g|gif|webp|heic|mov|mp4|m4a|mp3|wav)$/i;
// Binary: a known binary type, a NUL byte, or bytes that aren't UTF-8.
export function isBinary(name, buf) {
  if (BIN.test(name)) return true;
  const head = buf.subarray(0, 8192);
  if (head.includes(0)) return true;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf.length > 8192 ? head.subarray(0, 8188) : head); return false; } catch { return true; }
}
const kindOf = (n) => { const e = path.extname(n).slice(1).toLowerCase(); return e ? `${e.toUpperCase()} file` : 'binary file'; };
const kb = (b) => b < 1e6 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1e6).toFixed(1)} MB`;

export function createInbox(dir) {
  const READ = path.join(dir, 'read');
  fs.mkdirSync(READ, { recursive: true });
  const files = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => { const st = fs.statSync(path.join(d, e.name)); return { name: e.name, size: st.size, mtime: st.mtimeMs }; }); } catch { return []; } };
  const list = () => ({ unread: files(dir).sort((a, b) => a.mtime - b.mtime), read: files(READ).sort((a, b) => b.mtime - a.mtime) });
  // Unread files untouched for settleMs (so a half-written file waits), read and moved to read/. A name already in read/ gets a time suffix.
  function take(settleMs = 2000, max = 20000) {
    const out = [];
    for (const f of list().unread) {
      if (Date.now() - f.mtime < settleMs) continue;
      const src = path.join(dir, f.name);
      let dest = path.join(READ, f.name);
      if (fs.existsSync(dest)) dest = path.join(READ, `${path.basename(f.name, path.extname(f.name))}-${new Date().toISOString().replace(/[:.]/g, '-')}${path.extname(f.name)}`);
      const buf = fs.readFileSync(src), bin = isBinary(f.name, buf);
      let text = bin ? '' : buf.toString('utf8'); if (text.length > max) text = text.slice(0, max) + '\n[cut: file continues]';
      fs.renameSync(src, dest);
      if (bin) text = `(${kindOf(f.name)}, ${kb(f.size)}, not pasted: open ${dest})`;
      out.push({ name: f.name, text, ...(bin && { path: dest }) });
    }
    return out;
  }
  return { list, take };
}
