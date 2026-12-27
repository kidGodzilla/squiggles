import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

// Normalize provider replies without retaining the original records.
const minutes = { fiveHour: 300, weekly: 10080 };

function reading(percent, reset) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  const resetsAt = Number.isFinite(reset) && reset > 0 && reset <= 8.64e15 ? reset : null;
  return { used: percent / 100, resetsAt };
}

export function codexUsage(response) {
  const rate = response?.rateLimits;
  const buckets = [rate?.primary, rate?.secondary];
  function find(name, index) {
    const b = buckets.find((item, i) => item &&
      (item.windowDurationMins ?? (i === index ? minutes[name] : null)) === minutes[name]);
    return reading(b?.usedPercent, Number.isFinite(b?.resetsAt) ? b.resetsAt * 1000 : null);
  }
  return { fiveHour: find('fiveHour', 0), weekly: find('weekly', 1) };
}

export function museUsage(response) {
  const { window, weekly } = response?.allowance || {};
  const normalize = (b) => reading(b?.usedPercent ?? b?.used_percent, b?.resetsAtMs ?? b?.resets_at_ms);
  return { fiveHour: normalize(window), weekly: normalize(weekly) };
}

export function googleUsage(response) {
  const result = { fiveHour: null, weekly: null };
  const groups = response?.command?.data?.groups;
  if (!Array.isArray(groups)) return result;
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const b of group.buckets) {
      const key = b?.window === '5h' ? 'fiveHour' : b?.window === 'weekly' ? 'weekly' : null;
      if (!key || !Number.isFinite(b.remaining_fraction)) continue;
      const reset = typeof b.reset_time === 'string' ? Date.parse(b.reset_time) : null;
      const next = reading((1 - b.remaining_fraction) * 100, reset);
      // Use the tightest bucket and that same bucket's reset.
      const previous = result[key];
      if (next && (!previous || next.used > previous.used ||
          (next.used === previous.used && !previous.resetsAt && next.resetsAt))) result[key] = next;
    }
  }
  return result;
}

const timeout = 8000;
const maxBuffer = 512 * 1024;
const exec = promisify(execFile);
const signedOut = (text) => /not (?:logged|signed) in|sign[- ]in required|login required|(?:not |un)authenticated/i.test(text);
const failure = (text) => ({ status: signedOut(text) ? 'signed out' : 'unavailable' });

async function cliReading(bin, parse) {
  try {
    const { stdout } = await exec(bin, ['usage', '--json'], { timeout, maxBuffer, killSignal: 'SIGKILL' });
    const result = parse(JSON.parse(stdout));
    return result.fiveHour || result.weekly ? result : signedOut(stdout) ? failure(stdout) : result;
  } catch (error) {
    return failure(`${error.stdout || ''}\n${error.stderr || ''}`);
  }
}

function readCodex(bin) {
  return new Promise((resolve) => {
    const proc = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let finished = false;
    const timer = setTimeout(() => finish(failure()), timeout);
    function finish(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      proc.kill('SIGKILL');
      resolve(result);
    }
    const send = (msg) => proc.stdin.write(JSON.stringify(msg) + '\n');
    proc.on('error', () => finish(failure()));
    proc.on('close', () => finish(failure()));
    proc.stdin.on('error', () => finish(failure()));
    proc.stdout.setEncoding('utf8');
    let buffer = '', bytes = 0;
    proc.stdout.on('data', (chunk) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > maxBuffer) return finish(failure());
      buffer += chunk;
      let newline;
      while (!finished && (newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        let reply;
        try { reply = JSON.parse(line); } catch { continue; }
        if (!reply || reply.method) continue;
        if (reply.id === 1 && !reply.error && reply.result) {
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (reply.id === 1 || reply.id === 2) {
          finish(reply.error || reply.id === 1 ? failure(reply.error?.message) : codexUsage(reply.result));
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agents-usage', version: '1' } } });
  });
}

export async function collectProviderUsage({ codex, muse, google }, now = Date.now) {
  const results = await Promise.all([readCodex(codex), cliReading(muse, museUsage), cliReading(google, googleUsage)]);
  const at = now();
  const window = (name, reading) => {
    if (!reading) return `${name} no reading`;
    const reset = reading.resetsAt > at
      ? 'resets ' + new Date(reading.resetsAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
      : 'reset unknown';
    return `${name} ${Math.round(reading.used * 100)}% used, ${reset}`;
  };
  return results.map((reading, i) => {
    const name = ['Codex', 'Muse', 'Google'][i];
    const detail = reading.status || [window('5-hour', reading.fiveHour), window('Weekly', reading.weekly)].join(' · ');
    return { name, ...reading, text: `${name}: ${detail}` };
  });
}
