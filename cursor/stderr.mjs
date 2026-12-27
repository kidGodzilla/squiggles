import { maskText } from '../secrets.mjs';

/** Drain final output without waiting for descendants to release inherited pipes. */
export function afterCursorExit(proc, done, drainMs = 1500) {
  let timer, finished = false;
  const exit = (code) => {
    timer = setTimeout(() => finish(code, true), drainMs);
  };
  const close = (code) => finish(code, false);
  function finish(code, forced) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    proc.removeListener('exit', exit);
    proc.removeListener('close', close);
    if (forced) {
      proc.stdout?.destroy();
      proc.stderr?.destroy();
    }
    done(code, forced);
  }
  proc.once('exit', exit);
  proc.once('close', close);
}

const maxRecord = 64 * 1024;

export function cursorStderr(onRecord) {
  let pending = '', oversized = false, tail = '';
  function record() {
    const line = oversized ? '[stderr record omitted: too long]' : maskText(pending.trim());
    pending = '';
    oversized = false;
    if (!line) return;
    tail = (tail + '\n' + line).slice(-4000);
    onRecord(line.slice(0, 2000));
  }
  function push(chunk) {
    let from = 0;
    while (from < chunk.length) {
      const newline = chunk.indexOf('\n', from);
      const end = newline < 0 ? chunk.length : newline;
      if (!oversized) {
        if (pending.length + end - from > maxRecord) {
          pending = '';
          oversized = true;
        } else pending += chunk.slice(from, end);
      }
      if (newline < 0) return;
      record();
      from = newline + 1;
    }
  }
  function summary(result, code, forced = false) {
    if (forced) { pending = ''; oversized = false; }
    else record();
    return [result == null ? '' : maskText(String(result)), tail.trim(), `exit ${code}`].filter(Boolean).join(': ');
  }
  return { push, summary };
}
