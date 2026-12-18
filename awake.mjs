// Keep the Mac awake while squiggles work. With the lid closed a Mac can sleep every few minutes at night,
// and Claude Code's hook timer counts that sleep, so a tool can run with no guard verdict.
// One caffeinate -is (system sleep on AC, idle sleep on battery) is held while any turn or watch runs,
// and let go when all are idle. -w ties it to the server, so a crash can't keep the Mac awake for good.
// Any sleep that still happens while held is logged to runs/awake.jsonl.
import fs from 'node:fs';
import { spawn as nodeSpawn, execFileSync } from 'node:child_process';

export function lastSleep(read = () => execFileSync('sysctl', ['-n', 'kern.sleeptime'], { encoding: 'utf8' })) {
  try { const m = /sec = (\d+)/.exec(read()); return m ? Number(m[1]) * 1000 : 0; } catch { return 0; }
}

export function createAwake({ log, spawn = nodeSpawn, pid = process.pid, now = () => Date.now(), sleptAt = lastSleep } = {}) {
  let child = null, since = 0, seen = 0;
  const write = (row) => { if (log) try { fs.appendFileSync(log, JSON.stringify({ at: new Date(now()).toISOString(), ...row }) + '\n'); } catch {} };
  // A sleep that began after the hold started got past it.
  const check = () => {
    if (!child) return;
    const s = sleptAt();
    if (s > since && s !== seen) { seen = s; write({ k: 'slept-while-held', slept: new Date(s).toISOString() }); }
  };
  function set(on) {
    if (on && !child) {
      const c = child = spawn('caffeinate', ['-is', '-w', String(pid)], { stdio: 'ignore' });
      c.on?.('exit', () => { if (child === c) child = null; });
      since = now(); seen = sleptAt(); write({ k: 'hold' });
    } else if (!on && child) {
      check(); child.kill(); child = null; write({ k: 'release', mins: Math.round((now() - since) / 60000) });
    } else check();
  }
  return { set, held: () => !!child, stop: () => { if (child) { child.kill(); child = null; } } };
}
