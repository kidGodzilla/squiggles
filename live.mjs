// Live frames: `screen window <app> --live 2m` keeps a window on the shared screen. The page asks for the newest frame
// every 3 s while it's visible; a capture runs only then (at most one per 2.5 s), and the version moves only when the picture changed,
// so an idle window costs one capture per poll and no download. Stops itself at `until`.
import crypto from 'node:crypto';

export const LIVE_MAX = 10 * 60e3, LIVE_GAP = 2500;

// '2m', '90s', '1m30s' or bare seconds -> ms, up to 10 minutes.
export function liveMs(s) {
  const m = /^(?:(\d+)m)?(?:(\d+)s?)?$/.exec(String(s || '').trim());
  const ms = m && (m[1] || m[2]) ? ((+m[1] || 0) * 60 + (+m[2] || 0)) * 1000 : 0;
  if (!ms) throw new Error('--live takes a duration like 2m or 90s');
  if (ms > LIVE_MAX) throw new Error('--live is at most 10m');
  return ms;
}

// capture() -> Buffer (a png). tick() returns { v, until, done, error }; png() the newest frame.
export function liveFeed({ ms, capture, now = Date.now }) {
  const until = now() + ms, sha = (b) => crypto.createHash('sha1').update(b).digest('hex');
  let v = 0, hash = '', png = null, at = -Infinity, busy = null, error = '';
  const tick = async () => {
    if (now() < until && !busy && now() - at >= LIVE_GAP) {
      busy = (async () => {
        try { const b = await capture(); const h = sha(b); error = ''; if (h !== hash) { hash = h; png = b; v++; } }
        catch (e) { error = e.message; }
        finally { at = now(); busy = null; }
      })();
    }
    if (busy) await busy;
    return { v, until, done: now() >= until, ...(error && { error }) };
  };
  return { until, tick, png: () => png };
}
