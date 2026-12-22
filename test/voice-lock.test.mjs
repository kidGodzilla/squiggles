// The pinned voice lockfile stays past the audited versions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const lock = JSON.parse(fs.readFileSync(new URL('../voice/package-lock.json', import.meta.url)));
const at = (v) => v.split('.').map(Number);
const atLeast = (v, min) => { const a = at(v), b = at(min); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return true; };

for (const [name, min] of [['tar', '8.0.2'], ['semver', '7.8.6'], ['sharp', '0.35.5']]) {
  test(`voice lockfile pins ${name} at ${min} or later`, () => {
    const hits = Object.entries(lock.packages).filter(([p]) => p === 'node_modules/' + name || p.endsWith('/node_modules/' + name));
    assert.ok(hits.length, `${name} not in the lockfile`);
    for (const [p, { version }] of hits) assert.ok(atLeast(version, min), `${p} is ${version}`);
  });
}
