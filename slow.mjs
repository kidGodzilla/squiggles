// Sync work over 200ms, drained by the stall logger in server.mjs: a stall with no request in flight names what blocked.
import { ChildProcess } from 'node:child_process';
import { Worker } from 'node:worker_threads';
export const slowSync = [];
// What a stall was made of, every call counted however short: timed sync work, and the time spent starting async children.
const none = () => ({ syncMs: 0, syncN: 0, spawnMs: 0, spawnN: 0 });
let held = none();
export const takeHeld = () => { const h = held; held = none(); return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, Math.round(v)])); };
export function countSpawns() {
  const real = ChildProcess.prototype.spawn; if (real.counted) return;
  ChildProcess.prototype.spawn = Object.assign(function (...a) { const t = performance.now(); try { return real.apply(this, a); } finally { held.spawnMs += performance.now() - t; held.spawnN++; } }, { counted: true });
}
// A second thread's own clock. Late when ours is: the Mac starved or paused the whole process. On time: our loop was blocked.
export function otherClock(every = 100) {
  const cell = new BigInt64Array(new SharedArrayBuffer(16)); cell[0] = BigInt(Date.now());
  const w = new Worker(`const { workerData: { cell, every } } = require('node:worker_threads');
    setInterval(() => { const now = BigInt(Date.now()), late = now - Atomics.exchange(cell, 0, now) - BigInt(every); if (late > Atomics.load(cell, 1)) Atomics.store(cell, 1, late); }, every);`, { eval: true, workerData: { cell, every } });
  w.unref(); w.on('error', () => {});
  // The most it has been late since the last call, its present silence included. Both sides swap the beat, so a silence is
  // claimed once: a thread waking just after us would else report a pause again, and it would show up in the next stall too.
  return () => { const now = Date.now(), silent = now - Number(Atomics.exchange(cell, 0, BigInt(now))) - every; return Math.max(0, Number(Atomics.exchange(cell, 1, 0n)), silent); };
}
export const timed = (what, fn) => { const t = performance.now(); try { return fn(); } finally { const ms = Math.round(performance.now() - t); held.syncMs += ms; held.syncN++; if (ms > 200) slowSync.push(`${typeof what === 'function' ? what() : what} ${ms}ms`); } };
// execFileSync, timed and labelled `git <repo> <subcommand>`.
// -C and -c take a value: neither it nor the flag is the subcommand.
export const timedSync = (sync) => (cmd, args = [], o) => timed(() => { const i = args.indexOf('-C'); return [cmd, i >= 0 ? args[i + 1].split('/').pop() : '', args.find((a, j) => !a.startsWith('-') && !['-C', '-c'].includes(args[j - 1]))].filter(Boolean).join(' '); }, () => sync(cmd, args, o));
