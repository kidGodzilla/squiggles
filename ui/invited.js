// Signed in with a person's own passcode: any write the server refuses says why, so a control nobody hid still explains itself.
const pageFetch = window.fetch;
window.fetch = async (url, opts) => {
  const r = await pageFetch(url, opts);
  if (r.status === 403 && opts?.method && opts.method !== 'GET' && PASS.person && PASS.person !== 'owner') {
    const error = await r.clone().json().then((b) => b?.error, () => '');
    if (error) toast(error);
  }
  return r;
};

// Review merges the owner's gated work, so someone signed in with their own passcode has no Review: its tile is hidden in room.css; the number keys skip it too.
window.appShut = (v) => document.body.classList.contains('invited') && v === 'merge';
