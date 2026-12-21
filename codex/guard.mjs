// Codex squiggles: the fence.mjs checks as a PreToolUse hook on codex app-server (its workspace-write sandbox reads
// everywhere and has network). Codex sends {tool_name, tool_input, cwd}; exit 2 blocks and shows stderr to the model.
// Fails closed on bad input. apply_patch carries its patch in tool_input.command: read as text, each file it touches checked.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check as cursorCheck } from '../cursor/guard.mjs';
import { hookMain, mentionReason, ownedFileReason, pathReason, peerReason, privateCheck } from '../fence.mjs';

const PATCH = /^(apply_patch|Edit|Write)$/;
export function check(ev) {
  const cwd = path.resolve(ev.cwd || process.cwd(), ev.tool_input?.workdir || '.');
  if (!PATCH.test(ev.tool_name || '')) return cursorCheck({ ...ev, cwd });
  const text = String(ev.tool_input?.command ?? '');
  for (const m of text.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)) { const p = (m[1] || m[2]).trim(), r = ownedFileReason(p) || pathReason(p, cwd) || peerReason('', { path: p }, { cwd }); if (r) return r; }
  return mentionReason(text) || privateCheck(ev.tool_name, ev.tool_input, cwd) || cursorCheck({ ...ev, cwd, tool_input: { ...ev.tool_input, command: undefined } });
}
// Args for codex: the hook inline (-c) as a session flag. App-server runs it only once trusted: codex keeps the trust in
// ~/.codex/config.toml under hooks.state.<HOOK_KEY>.trusted_hash, which bin/codex-trust-guard.mjs writes.
export const HOOK_CMD = JSON.stringify(fileURLToPath(new URL('./guard.sh', import.meta.url)));
export const HOOK_KEY = '/<session-flags>/config.toml:pre_tool_use:0:0';
export const hookConfig = () => `hooks.PreToolUse=[{matcher=".*",hooks=[{type="command",command=${JSON.stringify(HOOK_CMD)}}]}]`;
// The Codex app turns on its own browser, computer use, plugins and MCP servers in ~/.codex/config.toml, which Codex
// squiggles share. Switch them off for our launches only; the owner's app keeps them.
export const TOOLS_OFF = ['plugins', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser'];
export function toolsOff(home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')) {
  let text = ''; try { text = fs.readFileSync(path.join(home, 'config.toml'), 'utf8'); } catch {}
  const names = [...new Set([...text.matchAll(/^\s*\[\s*mcp_servers\.([A-Za-z0-9_-]+)\s*[\].]/gm)].map((m) => m[1]))];
  return [...TOOLS_OFF.flatMap((f) => ['--disable', f]), ...names.flatMap((n) => ['-c', `mcp_servers.${n}.enabled=false`])];
}
// From app-server's hooks/list: is our hook there, enabled and trusted?
export const hookTrusted = (list) => (list?.data || []).some((e) => (e.hooks || []).some((h) => h.key === HOOK_KEY && h.command === HOOK_CMD && h.enabled && h.trustStatus === 'trusted'));
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  hookMain(check);
}
