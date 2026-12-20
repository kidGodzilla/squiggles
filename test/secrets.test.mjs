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

test('commands, headers and plain words that carry a secret', () => {
  for (const t of [`sshpass -p ${PW} ssh me@db.example.com`, `sshpass -p${PW} ssh db`, `sshpass -v -p '${PW}' scp a b`, `password ${PW}`, `The password is ${PW}.`, `curl -u me:${PW} https://example.com`, `curl -sSu "me:${PW}" https://example.com`,
    `curl -s https://example.com --user me:${PW}`, `redis-cli -a ${PW} ping`, `redis-cli -h cache -p 6379 -a "${PW}" ping`, `X-Api-Key: ${PW}`, `curl -H 'X-Auth-Token: ${PW}' https://example.com`, `token: ${PW}`, `{"token":"${PW}"}`,
    `{"accessToken": "${PW}"}`, `https://example.com/?a=1&token=${PW}&b=2`, `aws configure set AWS_SECRET_ACCESS_KEY ${PW}`]) { hides(t); hides(JSON.stringify({ c: t })); }
  hides(`AGE-SECRET-KEY-1${'QX7'.repeat(19)}`, 'QX7QX7');
  hides("sshpass -p 'two made words' ssh db", 'made words');
  hides("curl -u 'me:two made words' https://example.com", 'made words');
  hides(`REDISCLI_AUTH=${PW} redis-cli ping`);
  // Quoted words holding ; or | before the flag, a quote inside a quoted password, a password in the environment mid-line.
  for (const t of [`curl -H "Content-Type: application/json; charset=utf-8" -u me:${PW} https://example.com`, `curl "https://example.com/?a=1|2" -u me:${PW}`, `curl -H 'a; b' --user "me:${PW}" https://example.com`,
    `curl -u 'me:a"${PW}' https://example.com`, `curl -u "me:it's${PW}" https://example.com`, `cd db && SSHPASS=${PW} sshpass -e ssh db`, `cd db && MYSQL_PWD=${PW} mysql shop`, `redis-cli -h "a;b" -a ${PW} ping`]) { hides(t); hides(JSON.stringify({ c: t })); }
  // A long quoted header (a bearer token, a cookie) before the flag.
  const long = `curl -H "Authorization: Bearer ${'x'.repeat(700)}" -u me:${PW} https://example.com`; hides(long); hides(JSON.stringify({ command: long }));
  assert.equal(maskText(`https://example.com/?token=${PW}&b=2`), `https://example.com/?token=${MASK}&b=2`);
  assert.equal(maskText(`The password is ${PW}.`), `The password is ${MASK}.`);
});

test('sentences and commands that only mention one stay readable', () => {
  for (const t of ['Reset your password before Friday', 'DIR=$(cd "$HOME" && pwd -P)/runs/deploys/r2', 'cd a; pwd ../clone-2b4c6d', 'The password is wrong', 'password must be 12-characters or more', 'password 2026-12-21T10:00:00Z', 'the password secrets2.mjs:42 checks', 'token: expired', 'token: string', 'a token: the page sends it once',
    'Each token costs 0.5 cents', 'token: req.headers.x1', 'const token = await getToken2(req)', 'API_KEY is missing', 'set GITHUB_TOKEN before starting', 'sshpass -e ssh -p 2222 db.example.com', 'sshpass -p "$PASS" ssh db', 'curl -u "$USER:$PASS" https://example.com',
    'curl https://example.com:8443/menu', 'docker run -u 1000:1000 app', 'redis-cli -h cache -p 6379 ping', 'X-Api-Key: <your key>', 'the X-Api-Key header', 'max_tokens: 120000', 'AGE-SECRET-KEY-1 is how one starts',
    `curl -H "a; b" https://example.com`, `echo "it's"; curl https://example.com -u "$USER:$PASS"`, `SSHPASS="$PASS" sshpass -e ssh db`]) assert.equal(maskText(t), t);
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
  for (const unit of ['a', 'password ', 'mongosh -x ', 'a:b', '://', 'KEY_', 'curl -x ', 'curl -u a ', 'redis-cli -x ', 'sshpass -v ', 'A_KEY ', 'token:', 'x-key-', 'password is ', 'curl "a;" ', "curl ' ", 'curl "', 'curl "a" -u \'b:"']) maskText(unit.repeat(Math.ceil(20000 / unit.length)));
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});
