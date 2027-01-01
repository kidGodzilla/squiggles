// Muse squiggles: the fence.mjs checks as a PreToolUse hook. Muse sends {tool_name, tool_input, cwd}; exit 2 blocks the
// call and shows stderr to the model. Fails closed.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { check as codexCheck } from '../codex/guard.mjs';
import { hookMain } from '../fence.mjs';

// Muse's names for the tools the shared checks know; a tool it adds later keeps its name and every string in it is still read.
const NAMES = { bash: 'Bash', read_file: 'Read', write_file: 'Write', edit_file: 'Edit', grep: 'Grep', glob: 'Glob', list_dir: 'Glob' };
export function check(ev) {
  const input = { ...(ev.tool_input || {}) }, name = ev.tool_name || '', cwd = path.resolve(ev.cwd || process.cwd(), input.workdir || '.');
  if (typeof input.cmd === 'string' && input.command === undefined) input.command = input.cmd;
  if (name === 'apply_patch') input.command = Object.values(input).filter((v) => typeof v === 'string').join('\n'); // the patch, whatever its field
  else if (/^(write|edit)_file$/.test(name)) return codexCheck({ ...ev, cwd, tool_name: `muse_${name}`, tool_input: input });
  return codexCheck({ ...ev, cwd, tool_name: NAMES[name] || name, tool_input: input });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) hookMain(check);
