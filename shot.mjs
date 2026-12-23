// shot <html file | url> <out.png> [width]: a full-page PNG, rendered by the room server's headless Chrome, because a
// squiggle's own sandbox can't start Chrome. The PNG lands only under the shared files folder. An HTML file comes only from the
// files or research folders and is served over a one-off local http server limited to those folders: a page loaded from http
// can't pull in file:// URLs, so an HTML file can't frame a key file into the picture. Scripts are off and every request to this
// Mac, the LAN or the tailnet fails, and the room never takes a shot Chrome for the owner's browser.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { mimeFor } from './mime.mjs';
import { shotChromes } from './caller.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const inside = (p, root) => p === root || p.startsWith(root + path.sep);
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

// Where the PNG goes: relative to the files folder, or an absolute path inside it; a .png; no symlink at it or above it.
export function outPath(out, files) {
  if (typeof out !== 'string' || !out.trim()) throw new ShotRefused('usage: shot <html file | url> <out.png> [width]');
  const root = real(files) || files, o = out.replace(/^~(?=\/)/, os.homedir());
  // A relative path naming the files folder first ('files/x.png') is relative to its parent (the data folder), not doubled.
  const p = path.resolve(path.normalize(o).split(path.sep)[0] === path.basename(files) ? path.dirname(root) : root, o);
  if (!inside(p, root) || p === root) throw new ShotRefused(`the PNG goes under ${files} only`);
  if (path.extname(p).toLowerCase() !== '.png') throw new ShotRefused('the output must end in .png');
  let up = path.dirname(p); while (!fs.existsSync(up)) up = path.dirname(up);
  if (!inside(real(up) || '', root)) throw new ShotRefused(`the PNG goes under ${files} only`);
  // (render checks the folder again after making it: a link made in between is caught there)
  if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new ShotRefused(`${out} is a link: refused`);
  return p;
}

// What to render: an http(s) URL as is, or an .html file inside one of `roots` (its folder is what the page can load).
export function source(src, roots) {
  if (typeof src !== 'string' || !src.trim()) throw new ShotRefused('usage: shot <html file | url> <out.png> [width]');
  if (/^https?:\/\//i.test(src)) return { url: src };
  if (/^[a-z][\w+.-]*:/i.test(src)) throw new ShotRefused('only http(s) URLs or an HTML file');
  const p = real(path.resolve(src.replace(/^~(?=\/)/, os.homedir())));
  if (!p || !fs.statSync(p).isFile()) throw new ShotRefused(`no file ${src}`);
  if (!/\.html?$/i.test(p)) throw new ShotRefused('the file must be .html');
  const root = roots.map((r) => real(r)).find((r) => r && inside(p, r));
  if (!root) throw new ShotRefused(`the HTML file must be under ${roots.join(' or ')}: copy it there first`);
  return { file: p, root };
}

export const widthOf = (w) => { const n = w === undefined || w === '' ? 1280 : Number(w); if (!Number.isInteger(n) || n < 200 || n > 3000) throw new ShotRefused('width is a whole number from 200 to 3000'); return n; };

// Serves files under `root` only, by real path; the page's own folder and below.
function serve(root) {
  const srv = http.createServer((req, res) => {
    let p; try { p = real(path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))); } catch {}
    if (!p || !inside(p, root) || !fs.statSync(p).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': mimeFor(p) }); fs.createReadStream(p).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

// Hosts a shot must never reach: this Mac, the LAN and the tailnet, which a squiggle's own sandbox can't reach.
const V4 = [[0, 8], [10, 8], [100.64, 10], [127, 8], [169.254, 16], [172.16, 12], [192.168, 16], [198.18, 15], [224, 4], [240, 4]]
  .map(([a, b]) => [String(a).split('.').concat(0, 0, 0).slice(0, 4).map(Number), b]);
const v4Num = (ip) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
export function privateIp(ip) {
  if (net.isIPv4(ip)) return V4.some(([o, bits]) => Math.floor(v4Num(ip) / 2 ** (32 - bits)) === Math.floor(v4Num(o.join('.')) / 2 ** (32 - bits)));
  const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m) return privateIp(m[1]);
  if (/^::ffff:[0-9a-f]+:[0-9a-f]+$/.test(v)) return true; // mapped v4 in hex: refuse rather than decode
  return v === '::' || v === '::1' || /^(f[cd]|fe[89ab])/.test(v) || /^ff/.test(v) || /^64:ff9b:/.test(v);
}
export async function privateHost(host, lookup = (h) => dns.lookup(h, { all: true })) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(h)) return privateIp(h);
  if (h === 'localhost' || /\.(localhost|local|internal|ts\.net|home\.arpa)$/.test(h)) return true;
  try { const a = await lookup(h); return !a.length || a.some((x) => privateIp(x.address)); } catch { return true; }
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let queue = Promise.resolve();
// One at a time: each shot is its own Chrome, stopped (its pid only) when done.
export function shot(opts) { const run = queue.then(() => render(opts)); queue = run.catch(() => {}); return run; }

async function render({ src, out, width, files, roots, chrome = CHROME, timeout = 60e3, isPrivate = privateHost }) {
  const dest = outPath(out, files), from = source(src, roots), w = widthOf(width);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-'));
  let srv, proc, ws;
  const dead = Date.now() + timeout, left = () => { if (Date.now() > dead) throw new Error(`no picture in ${timeout / 1000}s`); };
  try {
    let url = from.url;
    if (from.file) { srv = await serve(path.dirname(from.file)); url = `http://127.0.0.1:${srv.address().port}/${encodeURIComponent(path.basename(from.file))}`; }
    proc = spawn(chrome, ['--headless=new', '--use-mock-keychain', '--remote-debugging-port=0', `--user-data-dir=${tmp}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
      // Scripts off in every process (workers too), and every frame kept on the one gated DevTools target.
      '--blink-settings=scriptEnabled=false', '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process', 'about:blank'], { stdio: 'ignore' });
    proc.on('error', () => {});
    if (proc.pid) shotChromes.add(proc.pid); // never the owner's page (caller.mjs browserCaller)
    let port;
    while (!port) { left(); if (proc.exitCode !== null) throw new Error('Chrome quit on start'); await pause(100); try { port = Number(fs.readFileSync(path.join(tmp, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch {} }
    let tgt; while (!tgt) { left(); tgt = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); if (!tgt) await pause(100); }
    ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = () => no(new Error('no DevTools socket')); });
    let n = 0; const wait = new Map(), events = [];
    const own = srv ? `http://127.0.0.1:${srv.address().port}` : null;
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); }
      else if (d.method === 'Fetch.requestPaused') gate(d.params);
      else if (d.method) events.push(d.method);
    };
    // Every request the page makes waits here: the file server's own origin passes, any other private host fails.
    const gate = async ({ requestId, request }) => {
      let ok = false; try { const u = new URL(request.url); ok = /^(https?|data|blob):$/.test(u.protocol) && (u.origin === own || u.protocol === 'data:' || u.protocol === 'blob:' || !(await isPrivate(u.hostname))); } catch {}
      cdp(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', ok ? { requestId } : { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    };
    const cdp = (method, params = {}) => new Promise((r, no) => { const id = ++n, t = setTimeout(() => { wait.delete(id); no(new Error(`${method}: no reply`)); }, Math.max(1000, dead - Date.now())); wait.set(id, (d) => { clearTimeout(t); d.error ? no(new Error(`${method}: ${d.error.message}`)) : r(d.result); }); ws.send(JSON.stringify({ id, method, params })); });
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await cdp('Page.enable');
    // Scripts off: a WebSocket skips the request gate above, and a picture of an email or a page needs no script.
    await cdp('Emulation.setScriptExecutionDisabled', { value: true });
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 2, mobile: false });
    const nav = await cdp('Page.navigate', { url });
    if (nav.errorText) throw new Error(`could not load ${src}: ${nav.errorText}`);
    while (!events.includes('Page.loadEventFired')) { left(); await pause(100); }
    await pause(500); // late fonts and images
    const m = await cdp('Page.getLayoutMetrics'), h = Math.min(Math.ceil((m.cssContentSize || m.contentSize).height), 16000);
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: Math.max(h, 1), deviceScaleFactor: 2, mobile: false });
    const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!inside(real(path.dirname(dest)) || '', real(files) || files)) throw new ShotRefused(`the PNG goes under ${files} only`);
    const fd = fs.openSync(dest, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW, 0o644);
    try { fs.writeSync(fd, Buffer.from(data, 'base64')); } finally { fs.closeSync(fd); }
    return { path: dest, width: w, height: h };
  } finally {
    try { ws?.close(); } catch {}
    srv?.close();
    if (proc?.pid && proc.exitCode === null) { proc.kill(); await new Promise((r) => { proc.once('exit', r); setTimeout(r, 3000); }); }
    if (proc?.pid) shotChromes.delete(proc.pid);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export class ShotRefused extends Error {}
