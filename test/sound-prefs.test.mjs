// Voices and radio are off by default. Saves stored the old "on" defaults as if chosen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const src = fs.readFileSync(new URL('../ui/room.js', import.meta.url), 'utf8');
// The page's own lines, with this as its saved browser storage.
const open = (agentsPrefs) => {
  const localStorage = agentsPrefs === undefined ? {} : { agentsPrefs: typeof agentsPrefs === 'string' ? agentsPrefs : JSON.stringify(agentsPrefs) };
  const code = src.slice(src.search(/^const (startPrefs|prefs) = /m), src.indexOf('// Theme'));
  return { ...new Function('localStorage', `${code}; return { prefs, savePrefs };`)(localStorage), saved: () => JSON.parse(localStorage.agentsPrefs) };
};
const old = { voice: true, music: true, station: 'fip', musicVol: 0.3, chatter: 'normal', theme: 'flat' };

test('a new browser starts with voices and radio off', () => {
  for (const s of [undefined, '{}', 'not json']) { const { prefs } = open(s); assert.equal(prefs.voice, false); assert.equal(prefs.music, false); }
});
test('a browser that saved something else had the old defaults stored: off, the rest kept', () => {
  const { prefs } = open({ ...old, theme: 'clean', musicVol: 0.5, chatter: 'quiet' });
  assert.equal(prefs.voice, false); assert.equal(prefs.music, false);
  assert.deepEqual([prefs.theme, prefs.musicVol, prefs.chatter], ['clean', 0.5, 'quiet']);
});
test('a station picked by hand keeps the radio on, unless it was turned off', () => {
  assert.equal(open({ ...old, station: 'fipjazz' }).prefs.music, true);
  assert.equal(open({ ...old, station: 'fipjazz', music: false }).prefs.music, false);
});
test('turned on from now on stays on, the first station too', () => {
  const a = open(old); a.prefs.voice = true; a.prefs.music = true; a.savePrefs();
  const { prefs } = open(a.saved()); assert.equal(prefs.voice, true); assert.equal(prefs.music, true); assert.equal(prefs.station, 'fip');
});
test('the CLI refuses a missing or unknown value instead of turning sound on', () => {
  for (const args of [['voices'], ['voices', 'maybe'], ['radio'], ['radio', 'banana']]) {
    assert.throws(() => execFileSync(process.execPath, ['bin/agents.mjs', 'room', ...args], { cwd: new URL('..', import.meta.url), env: { ...process.env, AGENTS_URL: 'http://127.0.0.1:1', PORT: '1' }, stdio: 'pipe' }), (e) => /room (voices|radio) on\|off/.test(`${e.stderr}${e.stdout}`), args.join(' '));
  }
});
test('typing sounds are off until turned on, and stay on once chosen', () => {
  for (const s of [undefined, old, { ...old, soundOff: 1 }]) assert.equal(open(s).prefs.typing, false);
  const a = open(old); a.prefs.typing = true; a.savePrefs(); assert.equal(open(a.saved()).prefs.typing, true);
});
test('a squiggle at work makes sound only with typing sounds on', () => {
  const office = src.indexOf('S.officeIds.includes(id)) break;', src.indexOf("case 'tool':")), at = src.indexOf('\n', office);
  const line = src.slice(at, src.indexOf('showPresent(id)', at));
  const played = (typing, kind) => { const got = []; new Function('prefs', 'ev', 'AUD', line)({ typing }, { kind }, { typing: () => got.push('keys'), click: () => got.push('click') }); return got.join(); };
  for (const kind of ['cmd', 'edit', 'write', 'read']) assert.equal(played(false, kind), '', kind);
  assert.equal(played(true, 'cmd'), 'keys'); assert.equal(played(true, 'read'), 'click');
});
test('the Menu and Settings both have the switch', () => {
  assert.equal(fs.readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8').split('data-snd="typing"').length - 1, 2);
});
test('the CLI refuses a missing or unknown typing value', () => {
  for (const args of [['typing'], ['typing', 'maybe']]) {
    assert.throws(() => execFileSync(process.execPath, ['bin/agents.mjs', 'room', ...args], { cwd: new URL('..', import.meta.url), env: { ...process.env, AGENTS_URL: 'http://127.0.0.1:1', PORT: '1' }, stdio: 'pipe' }), (e) => /room typing on\|off/.test(`${e.stderr}${e.stdout}`), args.join(' '));
  }
});
