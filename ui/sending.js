// A message shows the moment it's sent, with words saying where it is, and goes when the server's own copy arrives.
// On a busy Mac the send can wait seconds behind other requests; the page used to show nothing until the copy came back.
// No DOM here: show paints a line, gone removes it. A send is never cancelled: it may already have landed.
// The server hides passwords, so its copy may read [hidden] where the sent words had one: the rest must match, in order.
function sameWords(sent, got) {
  if (sent === got) return true;
  const parts = String(got ?? '').split('[hidden]'), s = String(sent ?? ''); if (parts.length < 2) return false;
  const last = parts.pop(), first = parts.shift(); if (!s.startsWith(first)) return false;
  let at = first.length;
  for (const p of parts) { const i = s.indexOf(p, at); if (i < 0) return false; at = i + p.length; }
  return s.endsWith(last) && s.length - last.length >= at;
}
function sendTracker({ post, show, gone, slow = 5000 }) {
  const lines = [];
  const say = (p, state) => { p.state = state; show(p); };
  const go = async (p) => {
    say(p, 'sending');
    clearTimeout(p.t); p.t = setTimeout(() => say(p, 'slow'), slow);
    let r, failed = false;
    try { r = await post(p); } catch { failed = true; }
    clearTimeout(p.t);
    if (lines.includes(p)) say(p, failed || r?.error ? 'failed' : 'sent');
  };
  return {
    go,
    // extra rides on the line (Chat keeps its channel, time and recipients there).
    add: (id, text, images, extra) => { const p = { ...extra, id, text, images }; lines.push(p); go(p); return p; },
    of: (id) => lines.filter((p) => p.id === id),
    // The server's copy: a failed line goes too, because a lost reply doesn't mean a lost message.
    echoed: (id, text) => {
      const i = lines.findIndex((p) => p.id === id && sameWords(p.text, text)); if (i < 0) return;
      const [p] = lines.splice(i, 1); clearTimeout(p.t); gone(p);
    },
    // The server answered without keeping it (Chat's "Send to Lead?"): the line goes, no Sent.
    drop: (p) => { const i = lines.indexOf(p); if (i < 0) return; lines.splice(i, 1); clearTimeout(p.t); gone(p); },
  };
}
const SEND_WORDS = { sending: 'Sending', slow: 'Still sending: the room is busy', sent: 'Sent', failed: 'Not sent' };
