// The screen reader runs only for the room server. Each launch carries a one-use token minted here (memory only); the helper
// spends it at POST /api/screen/token on the port baked into its signed Info.plist before it lists or captures anything.
import crypto from 'node:crypto';
import { macHelper } from './mac-helper.mjs';

const TTL = 70000; // minted right before `open`; the helper spends it at launch

export function screenReader({ port, dir, helper = macHelper, now = Date.now }) {
  const tokens = new Map(); // token -> expiry
  const mint = () => { const t = crypto.randomBytes(32).toString('hex'), n = now(); for (const [k, e] of tokens) if (e <= n) tokens.delete(k); tokens.set(t, n + TTL); return t; };
  const spend = (t) => { const e = tokens.get(String(t || '')); tokens.delete(String(t || '')); return !!e && e > now(); };
  let run;
  const reader = (argv) => (run ||= helper('screen-reader', 'ScreenReader', 'the screen reader', dir, { info: { RoomPort: String(port) }, env: (a) => (a[0] === 'status' ? [] : [`SCREEN_READER_TOKEN=${mint()}`]) }))(argv);
  return { run: reader, spend, mint };
}

const VERBS = ['status', 'allow', 'windows', 'capture'];
// What the CLI may ask for: status | allow | windows [--app <name>] | capture <windowId|app|--display> <absolute .png path>.
export function readerArgs(argv) {
  const a = Array.isArray(argv) ? argv.map(String) : [];
  if (!VERBS.includes(a[0])) throw new Error('screen status | allow | windows [app] | capture <windowId|app> [out.png]');
  if (a[0] === 'windows' && !(a.length === 1 || (a.length === 3 && a[1] === '--app'))) throw new Error('screen windows [app]');
  if (a[0] === 'capture' && !(a.length === 3 && a[1] && a[2].startsWith('/') && /\.png$/i.test(a[2]))) throw new Error('screen capture <windowId|app> <absolute out.png>');
  if ((a[0] === 'status' || a[0] === 'allow') && a.length !== 1) throw new Error(`screen ${a[0]} takes nothing more`);
  return a;
}
