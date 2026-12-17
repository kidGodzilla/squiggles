// A person's message to a busy Claude squiggle is read at once. The CLI reads stdin only between steps, so a
// long command kept the message waiting for minutes. The server asks the CLI to move what runs to the background (`background_tasks`),
// the squiggle answers, and the CLI wakes the same session with the result.
// State on the runtime, never saved: open (Bash and Agent calls without a result yet), fg (those the CLI can move: it names them
// about 3 s after they start, and a request before that moves nothing), want (move the next one as soon as it's named),
// asking (our request is out, so a move now is ours and not a timeout's), moved (still running behind the answer).
const MAIN = (ev) => !ev.parent_tool_use_id;
const ended = (ev) => ev.subtype === 'task_notification' || (ev.subtype === 'task_updated' && /^(completed|failed|killed|stopped)$/.test(ev.patch?.status || ''));

export const MOVE_NOTE = '\n\n(Sent while you were mid-turn: answer this first, in a few words. A command that was running now goes on in the background and its result comes back to you on its own: don\'t rerun it, read its output or wait for it. Then carry on with something else, or end with WAITING: <that command>. No DONE until you have its result.)';
export const fresh = () => ({ open: {}, fg: {}, moved: {}, want: false, asking: '' });

// Follow one CLI event. Returns true when a command a message waits behind can be moved now. `step` is what the page shows for it.
export function follow(m, ev, step, now = Date.now()) {
  if (ev.type === 'assistant' && MAIN(ev)) {
    for (const c of ev.message?.content || []) if (c.type === 'tool_use' && /^(Bash|Agent|Task)$/.test(c.name) && !c.input?.run_in_background) m.open[c.id] = true;
  } else if (ev.type === 'user' && MAIN(ev) && Array.isArray(ev.message?.content)) {
    const done = ev.message.content.filter((c) => c.type === 'tool_result').map((c) => c.tool_use_id);
    for (const id of done) { delete m.open[id]; for (const t in m.fg) if (m.fg[t].call === id) delete m.fg[t]; }
    if (done.length && !Object.keys(m.open).length) m.want = false; // the message goes in with these results
  } else if (ev.type === 'result') { m.want = false; m.open = {}; m.fg = {}; }
  else if (ev.type === 'control_response' && m.asking && ev.response?.request_id === m.asking) m.asking = '';
  else if (ev.type === 'system' && ev.task_id) {
    const id = ev.task_id;
    if (ev.subtype === 'task_started' && ev.is_backgrounded === false && !ev.parent_task_id && !ev.owned_by_subagent) {
      m.fg[id] = { call: ev.tool_use_id, what: ev.description || 'a command', at: now };
      if (m.want) { m.want = false; return true; }
    } else if (ended(ev)) { delete m.fg[id]; delete m.moved[id]; }
    else if (ev.subtype === 'task_updated' && ev.patch?.is_backgrounded && m.fg[id]) {
      if (m.asking) m.moved[id] = { what: step?.what || m.fg[id].what, at: step?.at || m.fg[id].at };
      delete m.fg[id];
    }
  }
  return false;
}
// A person's message is about to go in: true when something can be moved now, else the next command is moved once it's named.
export const asked = (m) => Object.keys(m.fg).length ? true : !(m.want = true);
export const moveRequest = (m, id) => ({ type: 'control_request', request_id: (m.asking = id), request: { subtype: 'background_tasks' } });
export const stillMoved = (m) => Object.values(m?.moved || {})[0] || null;
// The turn that answered isn't over while the moved command runs, unless the squiggle says it is.
export const holds = (m, { isError, subtype, status } = {}) => !isError && (!subtype || subtype === 'success') && !!stillMoved(m) && (!status || status === 'idle' || status === 'waiting');
