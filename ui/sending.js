// A message shows the moment it's sent, with words saying where it is, and goes when the server's own copy arrives.
// On a busy Mac the send can wait seconds behind other requests; the page used to show nothing until the copy came back.
// No DOM here: show paints a line, gone removes it. A send is never cancelled: it may already have landed.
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
    add: (id, text, images) => { const p = { id, text, images }; lines.push(p); go(p); return p; },
    of: (id) => lines.filter((p) => p.id === id),
    // The server's copy: a failed line goes too, because a lost reply doesn't mean a lost message.
    echoed: (id, text) => {
      const i = lines.findIndex((p) => p.id === id && p.text === text); if (i < 0) return;
      const [p] = lines.splice(i, 1); clearTimeout(p.t); gone(p);
    },
  };
}
const SEND_WORDS = { sending: 'Sending', slow: 'Still sending: the room is busy', sent: 'Sent', failed: 'Not sent' };
