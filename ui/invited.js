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
