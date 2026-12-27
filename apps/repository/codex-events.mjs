#!/usr/bin/env node
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const sessionEvents = new Map([
  ['thread.started', 'Codex session started'],
  ['turn.started', 'Codex turn started'],
  ['turn.completed', 'Codex turn completed'],
  ['turn.failed', 'Codex turn failed'],
  ['error', 'Codex reported an error'],
]);

const itemNames = new Map([
  ['command_execution', 'Command'],
  ['file_change', 'File change'],
  ['mcp_tool_call', 'Tool call'],
  ['web_search', 'Web search'],
  ['plan_update', 'Plan update'],
  ['todo_list', 'Plan update'],
  ['agent_message', 'Agent message'],
  ['reasoning', 'Reasoning step'],
]);

const itemStates = new Map([
  ['item.started', 'started'],
  ['item.updated', 'updated'],
  ['item.completed', 'completed'],
]);

const allowedExtensions = new Set([
  '.css', '.go', '.html', '.java', '.js', '.json', '.jsx', '.md', '.mjs', '.py',
  '.rb', '.rs', '.sql', '.swift', '.toml', '.ts', '.tsx', '.txt', '.yaml', '.yml',
]);

function safePath(candidate, directory) {
  if (typeof candidate !== 'string' || candidate.length > 800 || candidate.includes('\\')) return '';
  const relative = path.relative(directory, path.resolve(directory, candidate));
  if (relative.length > 100 || !allowedExtensions.has(path.extname(relative))) return '';
  const parts = relative.split(path.sep);
  if (parts.some(part => !/^[a-z0-9][a-z0-9_. -]*$/i.test(part)
      || /secret|credential|password|token|private[-_ ]?key|api[-_ ]?key|auth|^env(?:[._-]|$)/i.test(part)
      || /[a-z0-9]{28,}/i.test(part))) return '';
  return relative;
}

function fileChangeDetail(changes, directory) {
  if (!Array.isArray(changes) || !changes.length) return '';
  const paths = [...new Set(changes.slice(0, 8).map(change => safePath(change?.path, directory)).filter(Boolean))];
  const count = `${changes.length} ${changes.length === 1 ? 'file' : 'files'}`;
  return paths.length ? `${count} · ${paths.slice(0, 3).join(', ')}` : count;
}

export function summarizeCodexEvent(event, directory = process.cwd()) {
  const label = sessionEvents.get(event?.type);
  if (label) return { kind: 'bridge', label, detail: '' };
  const phase = itemStates.get(event?.type);
  const item = event?.item;
  const action = itemNames.get(item?.type);
  if (!action || !phase) return null;
  const state = item.status === 'failed' || (phase === 'completed' && Number.isInteger(item.exit_code) && item.exit_code !== 0)
    ? 'failed'
    : phase;
  const detail = item.type === 'file_change' ? fileChangeDetail(item.changes, directory) : '';
  return { kind: 'bridge', label: `Codex · ${action} ${state}`, detail };
}

export function localBridgeURL(address = 'http://127.0.0.1:4175') {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new Error('Bridge URL must be an HTTP URL on 127.0.0.1 or [::1].');
  }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname)
      || url.username || url.password || url.search || url.hash
      || !['/', '/api/bridge'].includes(url.pathname)) {
    throw new Error('Bridge URL must be an HTTP URL on 127.0.0.1 or [::1].');
  }
  return new URL('/api/bridge', url);
}

export async function relayCodexEvents({
  input, token, address, directory = process.cwd(), onSummary = () => {},
}) {
  if (!token) throw new Error('Set SS_BRIDGE_TOKEN to the token used by the Studio server.');
  const url = localBridgeURL(address);
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const summary = summarizeCodexEvent(event, directory);
    if (!summary) continue;
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-studio-bridge-token': token },
        body: JSON.stringify({ ...summary, source: 'codex' }),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
    } catch {
      throw new Error('Could not reach the local Studio server.');
    }
    void response.body?.cancel().catch(() => {});
    if (!response.ok) throw new Error(`The local Studio server rejected an event (HTTP ${response.status}).`);
    onSummary(summary);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === '--url')) {
    throw new Error('Usage: codex exec --json "task" | node codex-events.mjs [--url http://127.0.0.1:4175]');
  }
  await relayCodexEvents({
    input: process.stdin,
    token: process.env.SS_BRIDGE_TOKEN,
    address: args[1],
    onSummary: summary => console.log(summary.detail ? `${summary.label} · ${summary.detail}` : summary.label),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
