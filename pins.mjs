// Pins mark spots on the picture on a squiggle's shared screen; each pin is { n, x, y }, x and y fractions of the
// picture. The message carries one plain line and the picture itself, so every provider sees what was pointed at.
export const MAX_PINS = 9;
export function pinsLine(pins, title = 'the shared screen') {
  if (pins == null) return '';
  if (!Array.isArray(pins)) throw new Error('pins is a list of { n, x, y }');
  if (!pins.length) return '';
  if (pins.length > MAX_PINS) throw new Error(`at most ${MAX_PINS} pins`);
  const ok = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  const l = pins.map((p, i) => {
    if (!p || !ok(p.x) || !ok(p.y)) throw new Error('each pin is { n, x, y } with x and y between 0 and 1');
    const n = Number.isInteger(p.n) && p.n >= 1 && p.n <= MAX_PINS ? p.n : i + 1;
    return `${n} at ${Math.round(p.x * 100)}%,${Math.round(p.y * 100)}%`;
  });
  return `pins on ${String(title).replace(/\s+/g, ' ').slice(0, 120)} (left,top of the attached picture): ${l.join('; ')}`;
}
// CLI: --pin 0.32,0.40 (fractions) or --pin 32%,40%.
export function parsePin(s, n) {
  const m = /^\s*([\d.]+)(%?)\s*,\s*([\d.]+)(%?)\s*$/.exec(String(s || ''));
  if (!m) throw new Error('--pin x,y as fractions (0.32,0.4) or percents (32%,40%)');
  const f = (v, pct) => +(Number(v) / (pct ? 100 : 1)).toFixed(4);
  return { n, x: f(m[1], m[2]), y: f(m[3], m[4]) };
}
