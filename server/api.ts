import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import {
  loadConnections,
  saveConnection,
  connectionProblem,
  invokeConnection,
} from './connections';
import { planWorkflow, providerStatus } from './provider';
import { runWorkflow } from './runner';
import { buildProject, readBuildAsset } from './build-project';
import { workflowIssues, workflowSchema, assertSchema } from '../src/workspace/schema';
async function body(req: IncomingMessage) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk.toString();
    if (Buffer.byteLength(raw) > 1_000_000) throw new Error('Request exceeds the 1 MB limit');
  }
  return JSON.parse(raw || '{}');
}
export function allowedRequest(req: IncomingMessage) {
  const host = req.headers.host ?? '';
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) return false;
  if (req.headers.origin && req.headers.origin !== `http://${host}`) return false;
  if (
    !['GET', 'HEAD'].includes(req.method ?? '') &&
    (req.headers['x-studio-client'] !== 'workspace' ||
      !req.headers['content-type']?.includes('application/json'))
  )
    return false;
  return true;
}
const controllers = new Set<AbortController>();
const gates = new Map<string, () => void>();
function waitForStep(runId: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const clear = () => {
      gates.delete(runId);
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      clear();
      reject(signal.reason ?? new Error('Run stopped'));
    };
    if (signal.aborted) return abort();
    gates.set(runId, () => {
      clear();
      resolve();
    });
    signal.addEventListener('abort', abort, { once: true });
  });
}
export async function api(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (!req.url?.startsWith('/api/studio/')) return next();
  const json = (status: number, value: unknown) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(value));
  };
  if (!allowedRequest(req))
    return json(403, {
      error: 'This local API accepts same-origin workspace requests only',
    });
  const controller = new AbortController();
  controllers.add(controller);
  res.on('close', () => controller.abort());
  try {
    const path = req.url.split('?')[0];
    const asset = /^\/api\/studio\/builds\/([a-f0-9-]{36})\/(index\.html|app\.js|app\.css)$/.exec(
      path,
    );
    if (asset && req.method === 'GET') {
      const bytes = await readBuildAsset(asset[1], asset[2]);
      res.writeHead(200, {
        'Content-Type': asset[2].endsWith('.html')
          ? 'text/html; charset=utf-8'
          : asset[2].endsWith('.css')
            ? 'text/css'
            : 'text/javascript',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(bytes);
      return;
    }
    if (path === '/api/studio/status' && req.method === 'GET')
      return json(200, {
        provider: providerStatus(),
        connections: (await loadConnections()).map((c) => ({
          ...c,
          problem: connectionProblem(c) ?? null,
        })),
        limits: {
          maxConcurrency: 4,
          maxAgentTurns: 6,
          maxToolCalls: 12,
          runTimeoutSeconds: 300,
        },
      });
    if (path === '/api/studio/schema' && req.method === 'GET') return json(200, workflowSchema);
    if (req.method !== 'POST') return json(405, { error: 'Method not supported' });
    const data = await body(req);
    if (path === '/api/studio/continue') {
      const resume = gates.get(data.runId);
      if (!resume) throw new Error('This run is not waiting for a step');
      resume();
      return json(200, { resumed: true });
    }
    if (path === '/api/studio/build') {
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      await buildProject(
        data.workflow,
        (event) => {
          if (!res.destroyed) res.write(JSON.stringify(event) + '\n');
        },
        controller.signal,
      );
      res.end();
      return;
    }
    if (path === '/api/studio/connections') {
      await saveConnection(data);
      return json(200, { saved: true });
    }
    if (path === '/api/studio/connection/run') {
      if (!['demo', 'live'].includes(data.mode)) throw new Error('Choose demo or live mode');
      const c = (await loadConnections()).find((c) => c.id === data.id);
      if (!c) throw new Error('Unknown connection');
      assertSchema(c.inputSchema, data.input, `${c.id} input`);
      return json(200, {
        mode: data.mode,
        output:
          data.mode === 'demo'
            ? c.sampleOutput
            : await invokeConnection(c, data.input, controller.signal),
      });
    }
    if (path === '/api/studio/plan') {
      const issues = workflowIssues(data.current);
      if (issues.length) throw new Error(issues.slice(0, 5).join('; '));
      if (typeof data.prompt !== 'string') throw new Error('Prompt must be text');
      return json(
        200,
        await planWorkflow(
          data.prompt,
          data.current,
          data.scope,
          await loadConnections(),
          controller.signal,
        ),
      );
    }
    if (path === '/api/studio/run') {
      const issues = workflowIssues(data.workflow);
      if (issues.length) throw new Error(issues.slice(0, 5).join('; '));
      if (!['demo', 'live'].includes(data.mode)) throw new Error('Choose demo or live mode');
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      await runWorkflow(
        data.workflow,
        data.input,
        data.mode,
        await loadConnections(),
        (e) => {
          if (!res.destroyed) res.write(JSON.stringify(e) + '\n');
        },
        controller.signal,
        data.guided === true ? { waitForStep } : {},
      );
      res.end();
      return;
    }
    return json(404, { error: 'Unknown studio endpoint' });
  } catch (e) {
    if (!res.headersSent) json(400, { error: (e as Error).message });
    else res.end();
  } finally {
    controllers.delete(controller);
  }
}
export function studioApi(): Plugin {
  return {
    name: 'semantic-studio-local-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void api(req, res, next);
      });
      server.httpServer?.on('close', () => controllers.forEach((c) => c.abort()));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        void api(req, res, next);
      });
    },
  };
}
