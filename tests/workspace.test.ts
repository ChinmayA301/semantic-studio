import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workflowIssues, resolveBindings } from '../src/workspace/schema';
import {
  supportWorkflow,
  agentWorkflow,
  memoryWorkflow,
  initialConnections,
  objectSchema,
} from '../src/workspace/samples';
import type { Workflow, RunEvent } from '../src/workspace/types';
const directory = mkdtempSync(join(tmpdir(), 'studio-tests-'));
process.env.STUDIO_DATA_DIR = directory;
const { runWorkflow } = await import('../server/runner');
const { invokeConnection, connectionProblem, validateConnection, saveConnection, loadConnections } =
  await import('../server/connections');
const { runAgent, planWorkflow, responseJson } = await import('../server/provider');
const { allowedRequest } = await import('../server/api');
process.on('exit', () => rmSync(directory, { recursive: true, force: true }));
const signal = () => new AbortController().signal;
const response = (v: unknown) => ({
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(v) }] }],
});
async function demo(w: Workflow, input = w.sampleInput) {
  const events: RunEvent[] = [];
  const result = await runWorkflow(
    w,
    input,
    'demo',
    initialConnections,
    (e) => events.push(e),
    signal(),
  );
  return { events, result };
}
test('sample workflows validate, run, and expose real event data with explicit fixture mode', async () => {
  for (const w of [supportWorkflow, agentWorkflow, memoryWorkflow]) {
    assert.deepEqual(workflowIssues(w), []);
    const { events, result } = await demo(w);
    assert.equal(result.status, 'completed');
    assert.equal(events.at(-1)?.type, 'run.completed');
    assert.ok(events.every((e, i) => e.sequence === i + 1));
  }
  const { events, result } = await demo(supportWorkflow);
  assert.equal(result.output.route, 'standard_review');
  assert.equal(events.filter((e) => e.type === 'agent.fixture').length, 2);
  assert.ok(events.find((e) => e.type === 'connection.output')?.message.includes('simulated'));
});
test('constraints fail before dependent external operations; modified inputs change deterministic routing', async () => {
  const bad = await demo(supportWorkflow, { ...supportWorkflow.sampleInput, amount: -1 });
  assert.equal(bad.result.status, 'failed');
  assert.ok(!bad.events.some((e) => e.stepId === 'record'));
  const changed = await demo(supportWorkflow, { ...supportWorkflow.sampleInput, amount: 900 });
  assert.equal(changed.result.output.route, 'specialist_review');
});
test('workflow validation rejects cycles, missing sources, unknown output fields, and invalid expressions', () => {
  const cycle = structuredClone(supportWorkflow);
  cycle.steps[0].dependsOn = ['record'];
  assert.ok(workflowIssues(cycle).some((x) => x.includes('cycle')));
  const missing = structuredClone(supportWorkflow);
  missing.steps[0].inputs.request = { from: 'missing.value' };
  assert.ok(workflowIssues(missing).some((x) => x.includes('unknown')));
  missing.steps[0].inputs.request = { from: 'input.nonexistent' };
  assert.ok(workflowIssues(missing).some((x) => x.includes('unknown output')));
  const invalid = structuredClone(supportWorkflow);
  invalid.steps[2].config.expressions = { route: 'process.exit()' };
  assert.ok(workflowIssues(invalid).length);
});
test('binding resolution keeps nested values and rejects missing data and prototype traversal', () => {
  assert.deepEqual(
    resolveBindings(
      { a: { from: 'step.payload.name' }, b: { value: 42 } },
      {},
      { step: { payload: { name: 'Ada' } } },
    ),
    { a: 'Ada', b: 42 },
  );
  assert.throws(() => resolveBindings({ a: { from: 'input.missing' } }, {}, {}), /Missing data/);
  assert.throws(() => resolveBindings({ a: { from: 'input.__proto__' } }, {}, {}), /Missing data/);
});
test('live runs preflight disabled connections before performing actions', async () => {
  const events: RunEvent[] = [];
  let calls = 0;
  const result = await runWorkflow(
    supportWorkflow,
    supportWorkflow.sampleInput,
    'live',
    initialConnections,
    (e) => events.push(e),
    signal(),
    {
      respond: async () => {
        calls++;
        return response({});
      },
    },
  );
  assert.equal(result.status, 'failed');
  assert.equal(calls, 0);
  assert.match(events.at(-1)!.message, /disabled/);
});
test('bounded concurrency starts independent work together and waits for both dependencies', async () => {
  const w: Workflow = {
    ...structuredClone(memoryWorkflow),
    id: 'parallel_test',
    maxConcurrency: 2,
    steps: ['first', 'second'].map((id) => ({
      id,
      name: id,
      kind: 'model',
      intent: 'test',
      dependsOn: [],
      inputs: { name: { value: id } },
      outputSchema: objectSchema({ result: { type: 'string' } }),
      config: { instruction: 'return result', maxTurns: 1 },
    })),
    outputs: { a: { from: 'first.result' }, b: { from: 'second.result' } },
  };
  let active = 0,
    max = 0;
  const events: RunEvent[] = [];
  const result = await runWorkflow(w, {}, 'live', [], (e) => events.push(e), signal(), {
    respond: async () => {
      active++;
      max = Math.max(max, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return response({ result: 'ok' });
    },
  });
  assert.equal(max, 2);
  assert.equal(result.status, 'completed');
  assert.equal(events.filter((e) => e.type === 'step.output').length, 2);
});
test('agent tool loops use the allowlist, validate arguments, preserve outputs, and expose usage', async () => {
  const c = { ...initialConnections[2], authEnv: '' },
    step = {
      ...agentWorkflow.steps[1],
      config: { ...agentWorkflow.steps[1].config, tools: [c.id], maxTurns: 3 },
    };
  let turns = 0,
    calls = 0;
  const events: string[] = [];
  const output = await runAgent(
    step,
    { question: 'test' },
    [c],
    signal(),
    async (conn, args) => {
      calls++;
      assert.equal(conn.id, c.id);
      assert.deepEqual(args, { params: [] });
      return { rows: [] };
    },
    (t) => events.push(t),
    async (body) => {
      turns++;
      if (turns === 1)
        return {
          output: [
            { type: 'function_call', name: c.id, call_id: 'call_1', arguments: '{"params":[]}' },
          ],
          usage: { input_tokens: 3 },
        };
      assert.ok(
        (body.input as any[]).some(
          (i) => i.type === 'function_call_output' && i.call_id === 'call_1',
        ),
      );
      return response({ findings: 'Done', sources: [] });
    },
  );
  assert.equal(output.findings, 'Done');
  assert.equal(calls, 1);
  assert.ok(events.includes('tool.output'));
  await assert.rejects(
    () =>
      runAgent(
        step,
        {},
        [c],
        signal(),
        async () => ({}),
        () => {},
        async () => ({ output: [{ type: 'function_call', name: 'unapproved', arguments: '{}' }] }),
      ),
    /unauthorized/,
  );
});
test('agent rejects invalid output and does not execute tools after its final permitted turn', async () => {
  const step = {
    ...agentWorkflow.steps[1],
    config: { ...agentWorkflow.steps[1].config, maxTurns: 1, tools: ['agent_memory'] },
  };
  await assert.rejects(
    () =>
      runAgent(
        step,
        {},
        initialConnections,
        signal(),
        async () => ({}),
        () => {},
        async () => response({ wrong: true }),
      ),
    /agent output/,
  );
  let calls = 0;
  await assert.rejects(
    () =>
      runAgent(
        step,
        {},
        initialConnections,
        signal(),
        async () => {
          calls++;
          return {};
        },
        () => {},
        async () => ({
          output: [{ type: 'function_call', name: 'agent_memory', arguments: '{}' }],
        }),
      ),
    /turn limit/,
  );
  assert.equal(calls, 0);
});
test('prompt proposals validate structure and enforce selected-block scope', async () => {
  const next = structuredClone(supportWorkflow);
  next.steps[0].config.instruction = 'New instruction';
  const p = await planWorkflow(
    'Change instruction',
    supportWorkflow,
    'triage',
    initialConnections,
    signal(),
    async () => response({ workflow: next, summary: 'Updated triage' }),
  );
  assert.equal(p.workflow.version, 2);
  next.steps[1].intent = 'Unrelated edit';
  await assert.rejects(
    () =>
      planWorkflow(
        'Change instruction',
        supportWorkflow,
        'triage',
        initialConnections,
        signal(),
        async () => response({ workflow: next, summary: 'bad' }),
      ),
    /outside/,
  );
  await assert.rejects(
    () =>
      planWorkflow(
        'Do something',
        supportWorkflow,
        undefined,
        initialConnections,
        signal(),
        async () => response({ workflow: {}, summary: 'invalid' }),
      ),
    /invalid/,
  );
  assert.throws(
    () => responseJson({ output: [{ type: 'message', content: [{ type: 'refusal' }] }] }),
    /declined/,
  );
});
test('HTTP connector validates contracts, keeps bearer tokens server-side, and forbids redirects', async () => {
  process.env.STUDIO_TEST_TOKEN = 'test-only';
  const c = {
    ...initialConnections[0],
    enabled: true,
    allowWrites: true,
    endpoint: 'https://example.test/orders',
    authEnv: 'STUDIO_TEST_TOKEN',
  };
  let calls = 0;
  const fetcher = async (url: any, opts: any) => {
    calls++;
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer test-only');
    assert.equal(JSON.parse(opts.body).order_id, 'A');
    return new Response('{"record_id":"R1","status":"queued"}', {
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const output = await invokeConnection(
    c,
    { order_id: 'A', route: 'review', summary: 'test' },
    signal(),
    fetcher as any,
  );
  assert.equal(output.record_id, 'R1');
  assert.equal(calls, 1);
  await assert.rejects(
    () => invokeConnection({ ...c, allowWrites: false }, {}, signal(), fetcher as any),
    /permission/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    () => invokeConnection(c, { order_id: 42 }, signal(), fetcher as any),
    /input/,
  );
  assert.equal(calls, 1);
  delete process.env.STUDIO_TEST_TOKEN;
});
test('MCP connector negotiates sessions and handles JSON and SSE tool responses', async () => {
  for (const stream of [false, true]) {
    const c = {
      ...initialConnections[1],
      enabled: true,
      allowWrites: true,
      authEnv: '',
      endpoint: 'https://example.test/mcp',
    };
    const calls: string[] = [];
    const fetcher = async (_: any, options: any) => {
      if (options.method === 'DELETE') {
        calls.push('DELETE');
        return new Response(null, { status: 204 });
      }
      const b = JSON.parse(options.body);
      calls.push(b.method);
      if (b.method === 'initialize')
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: { protocolVersion: '2025-11-25', capabilities: { tools: {} } },
          }),
          { headers: { 'Content-Type': 'application/json', 'MCP-Session-Id': 'session1' } },
        );
      assert.equal(options.headers['MCP-Session-Id'], 'session1');
      assert.equal(options.headers['MCP-Protocol-Version'], '2025-11-25');
      if (b.method === 'notifications/initialized') return new Response(null, { status: 202 });
      assert.equal(b.params.name, 'search');
      const r = JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        result: { structuredContent: { results: [] } },
      });
      return new Response(stream ? `data: ${r}\n\n` : r, {
        headers: { 'Content-Type': stream ? 'text/event-stream' : 'application/json' },
      });
    };
    assert.deepEqual(await invokeConnection(c, { query: 'refund' }, signal(), fetcher as any), {
      results: [],
    });
    assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/call', 'DELETE']);
  }
});
test('SQLite persists parameterized memory and read-only connections cannot write', async () => {
  const write = { ...initialConnections[3], enabled: true, allowWrites: true };
  const read = initialConnections[2];
  const text = "Agent's observation'); DROP TABLE memory; --";
  await invokeConnection(write, { params: [text] }, signal());
  const result = await invokeConnection(read, { params: [] }, signal());
  assert.equal((result.rows as any[])[0].content, text);
  await assert.rejects(
    () => invokeConnection({ ...read, sql: 'DELETE FROM memory' }, { params: [] }, signal()),
    /permission/,
  );
  assert.throws(() => validateConnection({ ...read, database: '../../elsewhere.sqlite' }), /local/);
});
test('connection edits persist without saving secret values; API rejects cross-origin and rebinding requests', async () => {
  await saveConnection(initialConnections[2]);
  assert.ok((await loadConnections()).some((c) => c.id === 'agent_memory'));
  assert.equal(connectionProblem(initialConnections[0]), 'ERP · create review is disabled');
  assert.equal(
    allowedRequest({
      method: 'POST',
      headers: {
        host: 'localhost:5173',
        origin: 'https://evil.test',
        'content-type': 'application/json',
        'x-studio-client': 'workspace',
      },
    } as any),
    false,
  );
  assert.equal(
    allowedRequest({ method: 'GET', headers: { host: 'evil.test:5173' } } as any),
    false,
  );
  assert.equal(
    allowedRequest({
      method: 'POST',
      headers: {
        host: '127.0.0.1:5173',
        origin: 'http://127.0.0.1:5173',
        'content-type': 'application/json',
        'x-studio-client': 'workspace',
      },
    } as any),
    true,
  );
});
test('cancelled runs stop before invoking tools and report cancellation', async () => {
  const c = new AbortController();
  c.abort();
  const events: RunEvent[] = [];
  const result = await runWorkflow(
    memoryWorkflow,
    {},
    'live',
    initialConnections,
    (e) => events.push(e),
    c.signal,
  );
  assert.equal(result.status, 'cancelled');
  assert.equal(events.at(-1)?.type, 'run.cancelled');
});
