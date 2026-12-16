// Passwords and keys in command output are hidden; ordinary text and code stay readable. Every value here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MASK, maskText, maskCut, maskEvent } from '../secrets.mjs';

const PW = 'Made-up9pw';
const hides = (text, secret = PW) => { const m = maskText(text); assert.ok(!m.includes(secret), m); assert.ok(m.includes(MASK), m); return m; };

test('a database address keeps its host and loses its password', () => {
  assert.equal(maskText(`mongodb://app:${PW}@db.example.com:27017/x`), `mongodb://app:${MASK}@db.example.com:27017/x`);
  hides(`postgres://app:a/b@${PW}@db.example.com/x`);
  hides(JSON.stringify({ url: `redis://:${PW}@cache:6379` }));
  hides(`https%3A%2F%2Fapp%3A${PW}%40db.example.com`);
  hides(`app:${PW}@db.example.com`);
});

test('environment dumps, fields, flags and headers', () => {
  for (const t of [`DB_PASSWORD=${PW}`, `export API_TOKEN="${PW}"`, `DB_PASSWORD:    ${PW}`, `{"password":"${PW}"}`, `password: ${PW}`, `{ pwd: '${PW}' }`,
    `tool --password ${PW}`, `mongosh db.example.com -u app -p ${PW}`, `mongosh db.example.com \\\n  -p ${PW}`, `mysql -u app -p${PW} shop`, `Authorization: Bearer ${PW}0123456789`, `Cookie: sid=${PW}`]) hides(t);
  hides(`ghp_${'a1'.repeat(18)}`, 'a1a1a1');
  hides('-----BEGIN PRIVATE KEY-----\nbWFkZSB1cA\n-----END PRIVATE KEY-----', 'bWFkZSB1cA');
});

test('ordinary text and code are left alone', () => {
  for (const t of ['http://localhost:4317/chat', 'mongodb://localhost:27017/x', 'docker run -p 27017:27017 mongo', 'password: string', 'const password = req.body.password;', 'PASSWORD=$DB_PASSWORD',
    '"PWD": "/work/app"', 'npm:left-pad@1.2.3', 'mailto:someone@example.com', 'The token count is 5000', 'password=changeme', 'commit 00ffd7746f2b1c3d4e5f60718293a4b5c6d7e8f9']) assert.equal(maskText(t), t);
});

test('a cap cannot cut a password loose from the @ that gives it away', () => {
  const t = `${'x'.repeat(80)} postgres://app:${PW}@db.example.com/x`;
  for (let n = 90; n < t.length; n++) assert.ok(!maskCut(t, n).includes(PW.slice(0, 4)), `cut at ${n}`);
});

test('events are masked at any depth; untouched ones and pictures come back as they were', () => {
  const ev = { k: 'tool', items: [{ c: `DB_PASSWORD=${PW}` }], n: 1 }, m = maskEvent(ev);
  assert.equal(m.items[0].c, `DB_PASSWORD=${MASK}`); assert.equal(ev.items[0].c, `DB_PASSWORD=${PW}`);
  const plain = { k: 'say', text: 'hello', img: `data:image/png;base64,DB_PASSWORD=${PW}` };
  assert.equal(maskEvent(plain), plain);
});

test('long lines stay fast', () => {
  const t0 = Date.now();
  for (const unit of ['a', 'password ', 'mongosh -x ', 'a:b', '://', 'KEY_']) maskText(unit.repeat(Math.ceil(20000 / unit.length)));
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});
