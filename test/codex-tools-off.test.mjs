// The Codex app enables browser, computer use, plugins and MCP servers in the shared ~/.codex. Codex squiggles
// must launch with all of them off.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as guard from '../codex/guard.mjs';

const home = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'));
  fs.writeFileSync(path.join(d, 'config.toml'), '[plugins."browser@openai-bundled"]\nenabled = true\n\n[mcp_servers.node_repl]\ncommand = "/x"\n\n[mcp_servers.node_repl.env]\nA = "1"\n\n [ mcp_servers.other-one ]\ncommand = "/y"\n');
  return d;
};

test('toolsOff disables the app features and every configured MCP server', () => {
  const d = home();
  try {
    const a = guard.toolsOff(d), off = a.filter((_, i) => a[i - 1] === '--disable'), cs = a.filter((_, i) => a[i - 1] === '-c');
    for (const f of ['plugins', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser']) assert.ok(off.includes(f), f);
    assert.deepEqual(cs, ['mcp_servers.node_repl.enabled=false', 'mcp_servers.other-one.enabled=false']);
    assert.deepEqual(guard.toolsOff(path.join(d, 'none')).filter((x) => x === '-c'), []);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the Codex app-server launches with the tools off, after the fence hook', () => {
  const src = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(src, /\['app-server', '-c', codexHook\.hookConfig\(\), \.\.\.codexHook\.toolsOff\(\),/);
});
