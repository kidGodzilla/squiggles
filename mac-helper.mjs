// macHelper(name, appName, label): a Swift helper built into its own .app and started by `open`. LaunchServices makes
// the app the responsible process, so one macOS Allow covers your terminal and the server's squiggles alike (a bare binary's grant
// went to whichever app launched it). Rebuilt when bin/<name>.swift or .plist is newer. Returns async run(argv) -> JSON text; `allow`
// shows the app. Shared by the CLI and the server (live frames), so nothing here blocks the event loop.
import { execFileSync, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BIN = path.join(path.dirname(new URL(import.meta.url).pathname), 'bin');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function macHelper(name, appName, label, dir = BIN) {
  const src = path.join(dir, `${name}.swift`), plist = path.join(dir, `${name}.plist`), app = path.join(dir, `${appName}.app`), exe = `${app}/Contents/MacOS/${name}`;
  if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < Math.max(fs.statSync(src).mtimeMs, fs.statSync(plist).mtimeMs)) {
    fs.mkdirSync(app + '/Contents/MacOS', { recursive: true });
    fs.writeFileSync(app + '/Contents/Info.plist', fs.readFileSync(plist, 'utf8').replace('</dict>', `<key>CFBundleExecutable</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/>\n</dict>`));
    execFileSync('swiftc', ['-O', src, '-o', exe], { stdio: 'inherit' });
    execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'inherit' });
    execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', app]); // else the first open after a rebuild fails
  }
  return async (argv) => {
    const t = fs.mkdtempSync(os.tmpdir() + `/${name}-`), o = t + '/out', e = t + '/err', allow = argv[0] === 'allow', wait = allow ? 330000 : 60000;
    try {
      let failed, done = false; // -W passes on the helper's exit code
      execFile('open', ['-W', '-n', ...(allow ? [] : ['-g']), '-a', app, '--stdout', o, '--stderr', e, '--args', ...argv], { timeout: wait }, (x) => { failed = x; done = true; });
      // open -W can fail ("Unable to block on application") when the helper exits fast, so trust the files, not open
      const errText = () => { try { return fs.readFileSync(e, 'utf8').trim(); } catch { return ''; } };
      const answer = () => { try { const v = fs.readFileSync(o, 'utf8'); JSON.parse(v); return v; } catch { return ''; } };
      for (let until = Date.now() + wait; !answer() && !errText() && Date.now() < until; await sleep(100)) if (done) until = Math.min(until, (done = Date.now()) + 10000); // 10 s after open returns
      const err = errText();
      if (err) { let m = err; try { m = JSON.parse(err).error; } catch {} throw new Error(m); }
      const v = answer(); if (v) return v;
      throw failed || new Error(`${label} gave no answer`);
    } finally { fs.rmSync(t, { recursive: true, force: true }); }
  };
}
