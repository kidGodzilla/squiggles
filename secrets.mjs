// Passwords and keys in command output. A printed database address would otherwise sit in a squiggle's activity, which every
// signed-in person can read. Masked before an event is saved or streamed, and again when old lines are read back.
export const MASK = '[hidden]';
const DB = 'mongodb(?:\\+srv)?|postgres(?:ql)?(?:\\+\\w+)?|mysql2?(?:\\+\\w+)?|mariadb|rediss?|valkeys?|amqps?|mssql|sqlserver|clickhouse|couchdb|cockroachdb|nats|ldaps?|smtps?|s?ftp';
const SEP = ':(?:\\\\{0,2}/){2}'; // :// and JSON's :\/\/
// A port, not a password: localhost:27017/db
const PORT = /^\d{1,5}(?:[\\/,?#)\]};:.]|$)/;
// A command's words up to a flag, on one line or continued with a backslash (the second form is that inside JSON).
// Quoted words are taken whole, so a ; or | inside one doesn't end the command. A quote with no partner is one character.
const WRAP = '\\\\\\r?\\n|\\\\{3}n';
const ARGS = `(?:[^\\n|;&"']|"[^"\\n]{0,4000}"|'[^'\\n]{0,4000}'|"(?![^"\\n]{0,4000}")|'(?![^'\\n]{0,4000}')|\\\\\\r?\\n|&(?!&)){0,600}?(?:[ \\t]|${WRAP})`;
// A value given to a flag, whole when it's quoted. A $VARIABLE or <placeholder> isn't one.
const VALUE = `((?<=")[^"\\\\\\n$<][^"\\\\\\n]*|(?<=')[^'\\\\\\n$<][^'\\\\\\n]*|(?<!["'])[^\\s"'\`\\\\$<][^\\s"'\`\\\\]*)()`;
const GAP = `(?:[ \\t]|${WRAP}){0,9}\\\\?["']?`;
// Where a sentence could stand ("password reset", "token: expired"), only what looks made up: letters and digits, or one very long run.
// Not a date, a file name or "12-character".
const ordinary = (s) => !(s.length >= 8 && /\d/.test(s) && /[a-z]/i.test(s) || /^[\w+/=-]{24,}$/.test(s))
  || /^(?:[~/]|\d{4}-\d\d-\d\dT|\d+-?(?:char|digit|letter|byte|bit)|(?:process|req|opts?|this|config|env|body|user|data|form)\.|[\w./-]+\.[a-z]{1,5}(?::\d+)*$|[\w.]+\()/i.test(s);
// [pattern with groups (before)(secret)(after), skip?]. No pattern opens with an unbounded run: that is quadratic on long lines.
// A third entry is a cheap look first: without it in the text the rule can't match.
const URL_HINT = ['://', ':\\/', ':\\\\/'], FIELDS = /pass|pwd|secret|token|credential|key|signature/i;
const RULES = [
  // A database address: the password runs to the last @ before a space or quote, so one holding / or @ is covered whole.
  [new RegExp(`(\\b(?:${DB})${SEP}[^\\s:/@"\`]{0,256}:)([^\\s"\`]{1,2048})(@)`, 'gi'), null, URL_HINT],
  [new RegExp(`(\\b[a-z][a-z0-9+.-]{0,30}${SEP}[^\\s:/@'"\`]{0,256}:)([^\\s/'"\`]{1,2048})(@)`, 'gi'), null, URL_HINT],
  // Cut off before its @ by a length cap.
  [new RegExp(`(\\b(?:${DB})${SEP}[^\\s:/@"\`]{0,256}:)([^\\s"\`@]{1,2048})()$`, 'gi'), (s) => PORT.test(s), URL_HINT],
  [new RegExp(`(\\b[a-z][a-z0-9+.-]{0,30}${SEP}[^\\s:/@'"\`]{1,256}:)([^\\s/'"\`@]{1,2048})()$`, 'gi'), (s) => PORT.test(s), URL_HINT],
  // user:password@host.name with no scheme. Left alone: short ones, mailto:name@host.name and the like, npm:pkg@1.2.3.
  [/((?<![\w.+-])(?!(?:mailto|e-?mail|from|to|cc|bcc|reply-to|sender|author|user|username|login|account|contact|sips?|acct|xmpp|npm|git):)[\w.+-]{1,64}:)([^\s"'`@/\\]{8,256})(@(?=(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3}\b))/gi, null, ['@']],
  // URL-encoded
  [/(%3A%2F%2F[^\s%"'`]{0,256}%3A)((?:(?!%40)[^\s"'`&]){1,2048})(%40)/gi, null, /%3A%2F/i],
  [/(-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----)([\s\S]+?)(-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g, null, ['PRIVATE KEY']],
  [/()((?<![\w-])eyJ[\w-]{10,4096}\.[\w-]{10,4096}\.[\w-]+)()/g, null, ['eyJ']],
  [/()(\bAKIA[0-9A-Z]{16}\b|\bsk-[\w-]{24,}|\b[sr]k_(?:live|test)_\w{10,}|\bwhsec_\w{10,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_\w{20,}|\bxox[abeprs]-[A-Za-z0-9-]{20,}|\bnpm_[A-Za-z0-9]{30,}|\bAIza[\w-]{35}|\bSG\.[\w-]{20,200}\.[\w-]{20,}|\btskey-[\w-]{16,}|\bglpat-[\w-]{20,}|\bAGE-SECRET-KEY-1[A-Za-z0-9]{6,})()/g],
  // An environment dump: DB_PASSWORD=..., or the hosting tool's "DB_PASSWORD:   ...", to the end of the line.
  [/(^[ \t]{0,40}(?:export[ \t]+|-e[ \t]+)?(?=[A-Z0-9_]{0,120}(?:PASS|PWD|SECRET|TOKEN|CREDENTIAL|KEY))[A-Z][A-Z0-9_]{0,120}[ \t]{0,40}[:=][ \t]{0,40})([^\s].*)()$/gm, (s) => /^["']?\$/.test(s) || /^\//.test(s), FIELDS],
  [/((?:pass(?:word|wd|phrase)|secret|api[_-]?key|access[_-]?key|private[_-]?key|token|client[_-]?secret)\\?["']?[ \t]{0,9}[:=][ \t]{0,9}\\?["'])([^"'\n\\]{4,})()/gi, null, FIELDS],
  [/((?:pass(?:word|wd|phrase)|\bpwd|secret|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?token|accountkey|sharedaccesskey|signature)=)([^\s"'`;&,(){}<>$/][^\s"'`;&,(){}<>]{3,})()/gi, (s) => /^(?:process|req|opts?|this|config|env)\./.test(s), FIELDS],
  // { pwd: 'x' }, not a folder: "PWD": "/Users/x".
  [/(\bpwd\\?["']?[ \t]{0,9}[:=][ \t]{0,9}\\?["'])([^"'\n\\]{4,})()/gi, (s) => /^[~/]/.test(s), /pwd/i],
  // password: x with no quotes. Code stays readable: a type, a call, req.body.password.
  [/((?:password|passwd|passphrase|\bpwd)\\?["']?:[ \t]{1,9})([^\s"'`\\][^\s"'`\\]{3,}?)([,;})\]]*)(?![^\s"'`\\])/gi, (s) => /^(?:(?:string|boolean|number|unknown|any|required|optional|missing|wrong|incorrect|invalid|hidden|masked|await|this|it)$|(?:process|req|opts?|this|config|env|body|user|data|form)\.|[\w.]+\([^()]*\)?$|[\[(<~/])/i.test(s), FIELDS],
  // password x, token: x, ?token=x, api_key: x, AWS_SECRET_ACCESS_KEY x: no quotes and no certain sign, so only a value that looks made up.
  // pwd -P and pwd ../x are the shell's.
  [/(\b(?:password|passwd|passphrase|pwd(?![ \t]{1,9}[-.]))[ \t]{1,9}(?:is[ \t]{1,9})?["']?)([^\s"'`\\([{<$][^\s"'`\\]{6,}?)([.,;:!?)\]}]*)(?![^\s"'`\\])/gi, ordinary, FIELDS],
  [/((?:token|api[_-]?key|access[_-]?key|secret)\\?["']?(?::[ \t]{0,9}|=))([^\s"'`\\([{<$&][^\s"'`\\&]{6,}?)([.,;:!?)\]}]*)(?![^\s"'`\\&])/gi, ordinary, FIELDS],
  [/(\b(?=[A-Z0-9_]{0,120}(?:PASS|PWD|SECRET|TOKEN|CREDENTIAL|KEY))[A-Z][A-Z0-9]{0,60}_[A-Z0-9_]{1,120}[ \t]{1,9}["']?)([^\s"'`\\([{<$][^\s"'`\\]{6,}?)([.,;:!?)\]}]*)(?![^\s"'`\\])/g, ordinary, FIELDS],
  // X-Api-Key: x, X-Auth-Token: x: a header, so any value.
  [/(\bX-(?:[a-z]{1,20}-){0,4}(?:key|token|secret|password)\\?["']?:[ \t]{0,9}\\?["']?)([^\s"'`\\$<{][^\s"'`\\]{3,})()/gi, null, /\bx-/i],
  // sshpass -p x: only its own flags before it, since ssh's -p after it is a port.
  [new RegExp(`(\\bsshpass(?:[ \\t]{1,9}-(?:v|P[ \\t]{0,9}[^\\s-][^\\s]{0,80})){0,4}[ \\t]{1,9}-p${GAP})${VALUE}`, 'g'), null, ['sshpass']],
  [new RegExp(`(\\bredis-cli\\b${ARGS}-a${GAP})${VALUE}`, 'g'), null, ['redis-cli']],
  [/(\b(?:REDISCLI_AUTH|SSHPASS|MYSQL_PWD)=\\?["']?)([^\s"'`\\$<][^\s"'`\\]*)()/g, null, ['REDISCLI_AUTH', 'SSHPASS', 'MYSQL_PWD']],
  // curl -u me:x, -sSu me:x, --user me:x. In quotes first, where it can hold spaces and the other kind of quote.
  [new RegExp(`(\\bcurl\\b${ARGS}(?:-[a-zA-Z]{0,8}u|--(?:proxy-)?user[= ])(?:[ \\t]|${WRAP}){0,9}\\\\?["'][^\\s:"'\`]{0,128}:)((?<='[^\\s:"'\`]{0,128}:)(?:[^'\`\\\\\\n$<]|\\\\")(?:[^'\`\\\\\\n]|\\\\")*|(?<="[^\\s:"'\`]{0,128}:)[^"\`\\\\\\n$<][^"\`\\\\\\n]*)()`, 'g'), null, ['curl']],
  [new RegExp(`(\\bcurl\\b${ARGS}(?:-[a-zA-Z]{0,8}u|--(?:proxy-)?user[= ])${GAP}[^\\s:"'\`]{0,128}:)([^\\s"'\`\\\\$<][^\\s"'\`\\\\]*)()`, 'g'), null, ['curl']],
  // mongosh ... -p x, also split over lines with a backslash (docker's -p 27017:27017 is a port)
  [new RegExp(`(\\bmongo(?:sh|dump|restore|export|import|stat|top|files)?\\b${ARGS}-p(?:[ \\t]|${WRAP}){0,9}\\\\?["']?)([^\\s"'\`\\\\-][^\\s"'\`\\\\]{2,})()`, 'gi'), (s) => /^[\d.]+:\d+/.test(s), /mongo/i],
  // mysql -px: no space, or it's the database name. Capital -P is the port.
  [new RegExp(`(\\b(?:mysql|mariadb)(?:-?(?:dump|admin|import|show|check))?\\b${ARGS}-p\\\\?["']?)([^\\s"'\`\\\\][^\\s"'\`\\\\]{2,})()`, 'g'), (s) => /^[\d.]+:\d+/.test(s), ['mysql', 'mariadb']],
  [/(--(?:password|passwd|pass|token|secret|api-key)[= ]["']?)([^\s"'`$<-][^\s"'`]{3,})()/gi, null, ['--']],
  [/(\b(?:Bearer|Basic)[ \t]{1,9})((?=[a-z.~+/=_-]{0,200}\d)[\w.~+/=-]{16,})()/gi, null, /bearer|basic/i],
  [/(\b(?:Set-)?Cookie\\?["']?[ \t]{0,9}:[ \t]{0,9}\\?["']?[\w.-]{1,64}=)([^\s;'"`$<{]{6,})()/gi, null, /cookie/i],
];
const PLACEHOLDER = /^(?:<.*>|\$.*|\{\{.*|x+|\*+|•+|\[hidden\].*|changeme|password|secret|example|redacted|none|null|undefined|true|false|your[-_ ].*)$/i;
// Cheap look first: most text holds none of these.
const HINT = /:\\{0,2}\/|%3A%2F|PRIVATE KEY|eyJ|AKIA|sk-|[sr]k_|whsec_|gh[pousr]_|github_pat_|xox|npm_|AIza|SG\.|tskey-|glpat-|pass|pwd|secret|token|key|credential|bearer|basic|cookie|signature|mongo|mysql|mariadb|curl|redis-?cli|@/i;
export function maskText(s) {
  if (typeof s !== 'string' || !HINT.test(s)) return s;
  for (const [re, skip, look] of RULES) if (!look || (Array.isArray(look) ? look.some((x) => s.includes(x)) : look.test(s))) s = s.replace(re, (all, a, b, c) => (PLACEHOLDER.test(b) || skip?.(b) ? all : a + MASK + c));
  return s;
}
// Cap after masking, so a cut can't split a password from the @ that gives it away. Reads a little past the cap, not a whole huge output.
export const maskCut = (s, n) => maskText(String(s ?? '').slice(0, n + 4000)).slice(0, n);
// Every string in an event, at any depth. Pictures (data:) are left alone; the same object comes back when nothing changed.
export function maskEvent(v) {
  if (typeof v === 'string') return /^data:(?:image|video|audio)\//.test(v) ? v : maskText(v);
  if (!v || typeof v !== 'object') return v;
  let out = v;
  for (const k of Object.keys(v)) { const m = maskEvent(v[k]); if (m !== v[k]) { if (out === v) out = Array.isArray(v) ? [...v] : { ...v }; out[k] = m; } }
  return out;
}
