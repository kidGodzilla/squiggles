// macHelper(name, appName, label): a Swift helper built into its own .app and started by `open`. LaunchServices makes
// the app the responsible process, so one macOS Allow covers your terminal and the server's squiggles alike (a bare binary's grant
// went to whichever app launched it). Rebuilt when bin/<name>.swift, .plist or the signing identity changes. Returns async run(argv) -> JSON text; `allow`
// shows the app. Shared by the CLI and the server (live frames), so nothing here blocks the event loop.
// o.info: extra Info.plist strings, baked in (and rebuilt when they change), since the signed bundle is what the helper trusts.
// o.env(argv): NAME=VALUE strings for this launch, through `open --env` (the screen reader's one-use token).
// Grants survive rebuilds: an ad-hoc signature's designated requirement is its cdhash, so every rebuild lost Screen Recording.
// signIdentity() picks a team certificate (the requirement becomes bundle id + team), and the bundle's Info.plist carries a hash
// of source, plist and identity, so a checkout that only touches mtimes rebuilds nothing.
// A rebuild is compiled and signed in a temp folder and swapped in whole: a refused signing key leaves the last good app alone
// and the next launch tries again.
import { execFileSync, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BIN = path.join(path.dirname(new URL(import.meta.url).pathname), 'bin');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// From `security find-identity -v -p codesigning` text: $SQUIGGLES_SIGN_IDENTITY, else Developer ID Application (five-year cert),
// else Apple Development, else ad-hoc '-'.
export function pickIdentity(list, env = process.env) {
  if (env.SQUIGGLES_SIGN_IDENTITY) return env.SQUIGGLES_SIGN_IDENTITY;
  const ids = [...String(list).matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/gm)];
  return (ids.find((m) => m[2].startsWith('Developer ID Application:')) || ids.find((m) => m[2].startsWith('Apple Development:')))?.[1] || '-';
}
let identity;
export function signIdentity() {
  if (identity === undefined) { let list = ''; try { list = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8', timeout: 10000 }); } catch {} identity = pickIdentity(list); }
  return identity;
}

function sign(id, app, label) {
  try { execFileSync('codesign', ['--force', '--timestamp=none', '--sign', id, app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) {
    const why = String(e.stderr || e.message).trim().split('\n').pop().replace(`${app}: `, '');
    throw Object.assign(new Error(`macOS didn't sign ${label} with ${id === '-' ? 'an ad-hoc signature' : id} (${why}). Unlock this Mac and its login keychain, allow codesign if macOS asks, then try again. Or set SQUIGGLES_SIGN_IDENTITY=- to sign without a certificate; macOS then asks for its permissions again after each rebuild.`), { code: 'SIGN_REFUSED' });
  }
}

export function macHelper(name, appName, label, dir = BIN, o = {}) {
  const src = path.join(dir, `${name}.swift`), plist = path.join(dir, `${name}.plist`), app = path.join(dir, `${appName}.app`), exe = `${app}/Contents/MacOS/${name}`;
  const extra = Object.entries(o.info || {}).map(([k, v]) => `<key>${k}</key><string>${String(v).replace(/[<>&]/g, '')}</string>`).join('');
  const base = fs.readFileSync(plist, 'utf8').replace('</dict>', `<key>CFBundleExecutable</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/>${extra}\n</dict>`);
  const id = o.identity ?? signIdentity(), key = crypto.createHash('sha256').update(fs.readFileSync(src)).update('\0' + base + '\0' + id).digest('hex');
  const info = base.replace('\n</dict>', `<key>SquigglesBuildKey</key><string>${key}</string>\n</dict>`);
  const was = (() => { try { return fs.readFileSync(app + '/Contents/Info.plist', 'utf8'); } catch { return ''; } })();
  // A bundle from before build keys keeps the old mtime rule until its first real rebuild, so this change itself drops no grant.
  const stale = !fs.existsSync(exe) || (was.includes('SquigglesBuildKey') ? was !== info : was !== base || fs.statSync(exe).mtimeMs < Math.max(fs.statSync(src).mtimeMs, fs.statSync(plist).mtimeMs));
  if (stale) {
    const tmp = fs.mkdtempSync(path.join(dir, '.build-')), next = path.join(tmp, `${appName}.app`);
    try {
      fs.mkdirSync(next + '/Contents/MacOS', { recursive: true });
      fs.writeFileSync(next + '/Contents/Info.plist', info);
      execFileSync('swiftc', ['-O', src, '-o', `${next}/Contents/MacOS/${name}`], { stdio: 'inherit' });
      sign(id, next, label);
      fs.rmSync(app, { recursive: true, force: true });
      fs.renameSync(next, app);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', app]); // else the first open after a rebuild fails
  }
  return async (argv) => {
    const t = fs.mkdtempSync(os.tmpdir() + `/${name}-`), out = t + '/out', e = t + '/err', allow = argv[0] === 'allow', wait = allow ? 330000 : 60000;
    try {
      let failed, done = false; // -W passes on the helper's exit code
      const env = (o.env?.(argv) || []).flatMap((x) => ['--env', x]);
      execFile('open', ['-W', '-n', ...(allow ? [] : ['-g']), ...env, '-a', app, '--stdout', out, '--stderr', e, '--args', ...argv], { timeout: wait }, (x) => { failed = x; done = true; });
      // open -W can fail ("Unable to block on application") when the helper exits fast, so trust the files, not open
      const errText = () => { try { return fs.readFileSync(e, 'utf8').trim(); } catch { return ''; } };
      const answer = () => { try { const v = fs.readFileSync(out, 'utf8'); JSON.parse(v); return v; } catch { return ''; } };
      for (let until = Date.now() + wait; !answer() && !errText() && Date.now() < until; await sleep(100)) if (done) until = Math.min(until, (done = Date.now()) + 10000); // 10 s after open returns
      const err = errText();
      if (err) { let m = err; try { m = JSON.parse(err).error; } catch {} throw new Error(m); }
      const v = answer(); if (v) return v;
      throw failed || new Error(`${label} gave no answer`);
    } finally { fs.rmSync(t, { recursive: true, force: true }); }
  };
}
