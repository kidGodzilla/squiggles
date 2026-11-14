// screen annotate: numbered rings drawn on a copy of a picture by bin/annotate.swift, shown on the shared screen.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_RINGS = 9;
const BIN = new URL('./bin/', import.meta.url).pathname;

// "n,x,y" or "x,y" (numbered in order); x,y as fractions or percents of width and height from the top left.
export function parseRing(s, i) {
  const p = String(s).split(',').map((v) => v.trim());
  if (p.length === 2) p.unshift(String(i + 1));
  const num = (v) => /%$/.test(v) ? Number(v.slice(0, -1)) / 100 : Number(v);
  const [n, x, y] = [p[0], num(p[1] ?? ''), num(p[2] ?? '')];
  if (p.length !== 3 || !/^\w{1,3}$/.test(n) || !(x >= 0 && x <= 1) || !(y >= 0 && y <= 1)) throw new Error(`a ring is n,x,y or x,y with x and y from 0 to 1 (or 0% to 100%), got ${s}`);
  return { n, x, y };
}
export function checkRings(rings) {
  if (!Array.isArray(rings) || !rings.length) throw new Error('annotate needs at least one --ring n,x,y');
  if (rings.length > MAX_RINGS) throw new Error(`at most ${MAX_RINGS} rings`);
  return rings.map((r, i) => parseRing(typeof r === 'string' ? r : `${r.n ?? i + 1},${r.x},${r.y}`, i));
}

// Built on first use, and again when the Swift source is newer. A plain binary: drawing needs no macOS permission.
function tool() {
  const src = BIN + 'annotate.swift', exe = BIN + 'annotate';
  if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < fs.statSync(src).mtimeMs) execFileSync('swiftc', ['-O', src, '-o', exe], { stdio: 'ignore', timeout: 300000 });
  return exe;
}

// Draws rings on src into dir/annotated-<time>.png; resolves the output path.
export function annotate(src, rings, dir) {
  const list = checkRings(rings), exe = tool();
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `annotated-${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
  return new Promise((ok, no) => execFile(exe, [src, out, ...list.map((r) => `${r.n},${r.x},${r.y}`)], { timeout: 30000 }, (e, _o, err) => {
    if (!e) return ok(out);
    let m = String(err || e.message).trim(); try { m = JSON.parse(m).error; } catch {}
    no(new Error(m));
  }));
}

// Pictures in runs/screens (window captures, annotated copies) older than maxAge are deleted. Returns how many went.
export function pruneScreens(dir, maxAge = 864e5, now = Date.now()) {
  let n = 0, names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    if (!/\.(png|jpe?g|gif|webp)$/i.test(name)) continue;
    const f = path.join(dir, name); let st; try { st = fs.lstatSync(f); } catch { continue; }
    if (!st.isFile() || now - st.mtimeMs < maxAge) continue;
    try { fs.rmSync(f); n++; } catch {}
  }
  return n;
}
