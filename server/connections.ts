import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { StudioConnection } from '../src/workspace/types';
import { initialConnections } from '../src/workspace/samples';
import { assertSchema } from '../src/workspace/schema';
export const dataDirectory = resolve(process.env.STUDIO_DATA_DIR || 'work/studio');
export async function loadConnections(): Promise<StudioConnection[]> {
  try {
    const saved: StudioConnection[] = JSON.parse(
      await readFile(join(dataDirectory, 'connections.json'), 'utf8'),
    );
    return [
      ...saved,
      ...structuredClone(initialConnections.filter((c) => !saved.some((s) => s.id === c.id))),
    ];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    return structuredClone(initialConnections);
  }
}
export function validateConnection(c: StudioConnection) {
  const keys = [
    'id',
    'name',
    'category',
    'transport',
    'endpoint',
    'method',
    'tool',
    'authEnv',
    'inputSchema',
    'outputSchema',
    'sampleOutput',
    'enabled',
    'allowWrites',
    'database',
    'sql',
  ];
  if (
    !c ||
    typeof c !== 'object' ||
    keys.some((k) => !Object.hasOwn(c, k)) ||
    Object.keys(c).some((k) => !keys.includes(k))
  )
    throw new Error('Connection fields are incomplete or unknown');
  if (
    !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(c.id) ||
    ['__proto__', 'prototype', 'constructor', 'input', 'output'].includes(c.id)
  )
    throw new Error('Invalid connection ID');
  if (
    !['api', 'mcp', 'database', 'erp', 'cloud'].includes(c.category) ||
    !['http', 'mcp', 'sqlite'].includes(c.transport)
  )
    throw new Error('Unknown connection transport or category');
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(c.method))
    throw new Error('Unsupported HTTP method');
  if (typeof c.enabled !== 'boolean' || typeof c.allowWrites !== 'boolean')
    throw new Error('Connection permissions must be Boolean');
  for (const k of ['name', 'endpoint', 'tool', 'authEnv', 'database', 'sql'] as const)
    if (typeof c[k] !== 'string') throw new Error(`${k} must be text`);
  if (c.authEnv && !/^[A-Z_][A-Z0-9_]*$/.test(c.authEnv))
    throw new Error('Use an environment variable name for authentication, not a token');
  if (c.endpoint) {
    const u = new URL(c.endpoint);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.hash)
      throw new Error('Use an HTTP(S) endpoint without embedded credentials or fragments');
  }
  if (c.transport === 'sqlite' && (!/^[a-zA-Z0-9_-]+\.sqlite$/.test(c.database) || !c.sql.trim()))
    throw new Error('SQLite requires a local .sqlite name and a prepared query');
  if (c.transport === 'mcp' && !c.tool.trim()) throw new Error('MCP tool name is required');
  if (c.inputSchema?.type !== 'object' || c.outputSchema?.type !== 'object')
    throw new Error('Connection contracts must describe JSON objects');
  assertSchema(c.outputSchema, c.sampleOutput, 'Connection demo output');
}
let queue = Promise.resolve();
export function saveConnection(c: StudioConnection): Promise<void> {
  validateConnection(c);
  const next = queue.then(async () => {
    const all = await loadConnections(),
      index = all.findIndex((x) => x.id === c.id);
    if (index >= 0) all[index] = c;
    else all.push(c);
    await mkdir(dataDirectory, { recursive: true });
    const path = join(dataDirectory, 'connections.json');
    await writeFile(path + '.tmp', JSON.stringify(all, null, 2), {
      mode: 0o600,
    });
    await rename(path + '.tmp', path);
  });
  queue = next.catch(() => {});
  return next;
}
export function connectionProblem(c: StudioConnection | undefined): string | undefined {
  if (!c) return 'Connection does not exist';
  if (!c.enabled) return `${c.name} is disabled`;
  if (c.transport !== 'sqlite' && !c.endpoint) return `${c.name} needs an endpoint`;
  if (c.authEnv && !process.env[c.authEnv])
    return `${c.name} needs ${c.authEnv} in the server environment`;
  if (
    !c.allowWrites &&
    (c.transport === 'mcp' ||
      (c.transport === 'http' && c.method !== 'GET') ||
      (c.transport === 'sqlite' && !/^\s*SELECT\b/i.test(c.sql)))
  )
    return `${c.name} requires external-action permission`;
}
export async function limitedText(response: Response, limit = 1_000_000): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Response exceeds the 1 MB limit');
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(parts).toString('utf8');
}
async function rpcResult(response: Response, id: number) {
  if (!response.ok) throw new Error(`MCP returned HTTP ${response.status}`);
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const value = JSON.parse(await limitedText(response));
    if (value.id !== id) throw new Error('MCP response ID mismatch');
    return value;
  }
  const reader = response.body!.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1_000_000) throw new Error('MCP response too large');
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = frame
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        const item = JSON.parse(data);
        if (item.id === id && ('result' in item || 'error' in item)) return item;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error('MCP stream ended without a tool response');
}
async function callMcp(
  c: StudioConnection,
  payload: Record<string, unknown>,
  headers: Record<string, string>,
  signal: AbortSignal,
  fetcher: typeof fetch,
) {
  headers = { ...headers, Accept: 'application/json, text/event-stream' };
  const post = (body: unknown) =>
    fetcher(c.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
      redirect: 'error',
    });
  const init = await post({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'semantic-studio', version: '0.2.0' },
    },
  });
  const session = init.headers.get('MCP-Session-Id');
  const initialized = await rpcResult(init, 1);
  if (initialized.error) throw new Error(`MCP initialization error ${initialized.error.code}`);
  const version = initialized.result?.protocolVersion;
  if (!['2025-11-25', '2025-06-18', '2025-03-26'].includes(version))
    throw new Error('Unsupported MCP protocol version');
  headers['MCP-Protocol-Version'] = version;
  if (session) headers['MCP-Session-Id'] = session;
  try {
    const notification = await post({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    await notification.body?.cancel();
    if (!notification.ok)
      throw new Error(`MCP initialization acknowledgement failed: ${notification.status}`);
    const r = await rpcResult(
      await post({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: c.tool, arguments: payload },
      }),
      2,
    );
    if (r.error) throw new Error(`MCP tool error ${r.error.code}`);
    if (r.result?.isError) throw new Error('MCP tool reported a failure');
    if (r.result?.structuredContent) return r.result.structuredContent;
    const content = r.result?.content;
    if (content?.length === 1 && content[0].type === 'text') {
      try {
        const parsed = JSON.parse(content[0].text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {}
    }
    return { content: content ?? [] };
  } finally {
    if (session)
      await fetcher(c.endpoint, {
        method: 'DELETE',
        headers,
        signal: AbortSignal.timeout(2000),
        redirect: 'error',
      })
        .then((r) => r.body?.cancel())
        .catch(() => {});
  }
}
export async function invokeConnection(
  c: StudioConnection,
  payload: Record<string, unknown>,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
) {
  validateConnection(c);
  const problem = connectionProblem(c);
  if (problem) throw new Error(problem);
  assertSchema(c.inputSchema, payload, `${c.id} input`);
  signal.throwIfAborted();
  let result: any;
  if (c.transport === 'sqlite') {
    await mkdir(dataDirectory, { recursive: true });
    const path = join(dataDirectory, c.database);
    // This prototype owns its local memory files. Credentials never select an arbitrary filesystem path.
    const initialize = new DatabaseSync(path);
    try {
      initialize.exec(
        'CREATE TABLE IF NOT EXISTS memory (id INTEGER PRIMARY KEY, content TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)',
      );
    } finally {
      initialize.close();
    }
    const db = new DatabaseSync(path, { readOnly: !c.allowWrites });
    try {
      const params = payload.params ?? [];
      if (
        !Array.isArray(params) ||
        params.some((x) => x !== null && !['string', 'number'].includes(typeof x))
      )
        throw new Error('SQLite params must be an array of strings, numbers, or null');
      result = { rows: db.prepare(c.sql).all(...params) };
    } finally {
      db.close();
    }
  } else {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (c.authEnv) headers.Authorization = `Bearer ${process.env[c.authEnv]}`;
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    if (c.transport === 'mcp') result = await callMcp(c, payload, headers, bounded, fetcher);
    else {
      const url = new URL(c.endpoint);
      if (c.method === 'GET')
        for (const [k, v] of Object.entries(payload))
          url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
      const response = await fetcher(url, {
        method: c.method,
        headers,
        ...(c.method !== 'GET' ? { body: JSON.stringify(payload) } : {}),
        signal: bounded,
        redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`${c.name} returned HTTP ${response.status}`);
      }
      const body = await limitedText(response);
      result = body ? JSON.parse(body) : {};
      if (Array.isArray(result)) result = { data: result };
    }
  }
  assertSchema(c.outputSchema, result, `${c.id} output`);
  return result as Record<string, unknown>;
}
