// Recover interrupted provider messages without crossing conversation audiences.
const MIN = 60000;
export const RETRY_TEXT = 'Your last turn stopped before it could answer. Handle the messages above, oldest first: do the work, then report.';
export const authFailed = (msg) => /refresh token|access token|token_revoked|invalidated oauth|log ?out and sign in|not logged in|401 unauthorized/i.test(msg || '');
export const retryable = (subtype) => subtype === 'provider_limit' || subtype === 'provider_auth';
// 30 minutes, an hour, then every 2 hours.
export const retryDelay = (n) => Math.min(30 * 2 ** n, 120) * MIN;

// r.asking: what this turn was sent. r.missed: what failed turns were sent and nobody answered.
export function turnStarts(r, content, { retry = false } = {}) {
  r.asking = retry ? [] : [content];
  if (!r.missed?.length) return content;
  return `Messages that got no answer because your turns failed, oldest first:\n\n${r.missed.join('\n\n---\n\n')}\n\n---\n\n${content}`;
}
export function turnFails(r, now = Date.now()) {
  r.missed = [...(r.missed || []), ...(r.asking || []).map((x) => x.slice(0, 6000))].slice(-20);
  const n = r.retry ? r.retry.n + 1 : 0;
  r.retry = { n, at: now + retryDelay(n) }; delete r.asking;
}
export function turnWorks(r) { delete r.retry; delete r.missed; delete r.asking; }
export const retryDue = (r, now = Date.now()) => !!r.retry && r.status !== 'working' && now >= r.retry.at;

const pending = new WeakMap();
export function retryState(runtime, audience = []) {
  const readers = [...new Set(audience)].sort();
  const key = JSON.stringify(readers);
  let states = pending.get(runtime);
  if (!states) pending.set(runtime, states = new Map());
  if (!states.has(key)) states.set(key, { readers });
  return states.get(key);
}
export function nextRetry(runtime, now = Date.now()) {
  if (runtime.proc || runtime.status === 'working') return null;
  return [...(pending.get(runtime)?.values() || [])].find((state) => retryDue(state, now)) || null;
}
