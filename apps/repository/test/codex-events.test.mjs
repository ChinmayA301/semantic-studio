import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { localBridgeURL, relayCodexEvents, summarizeCodexEvent } from '../codex-events.mjs';

test('Codex companion retains action status and safe relative source paths', () => {
  const event = summarizeCodexEvent({
    type: 'item.completed',
    item: {
      type: 'file_change',
      changes: [
        { path: '/project/src/rules.mjs', contents: 'private shipment data' },
        { path: 'google-api-key.json' },
        { path: 'auth.js' },
        { path: '.env.local' },
        { path: '../outside.txt' },
      ],
    },
  }, '/project');
  assert.deepEqual(event, {
    kind: 'bridge', label: 'Codex · File change completed', detail: '5 files · src/rules.mjs',
  });
  assert.deepEqual(summarizeCodexEvent({
    type: 'item.completed',
    item: { type: 'command_execution', command: 'private command', aggregated_output: 'private output', exit_code: 7 },
  }), { kind: 'bridge', label: 'Codex · Command failed', detail: '' });
  assert.equal(summarizeCodexEvent({ type: 'unknown', text: 'private' }), null);
});

test('Codex companion POSTs only summaries to the authenticated loopback endpoint', async t => {
  const deliveries = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url.href, 'http://127.0.0.1:4175/api/bridge');
    assert.equal(request.headers['x-studio-bridge-token'], 'token-fixture');
    assert.equal(request.redirect, 'error');
    assert.ok(!/private/.test(request.body));
    deliveries.push(JSON.parse(request.body));
    return Response.json({});
  });
  const input = Readable.from([
    'invalid JSON\n',
    '{"type":"turn.started","prompt":"private prompt"}\n',
    '{"type":"item.completed","item":{"type":"agent_message","text":"private reply"}}\n',
  ]);
  await relayCodexEvents({ input, token: 'token-fixture' });
  assert.deepEqual(deliveries, [
    { kind: 'bridge', label: 'Codex turn started', detail: '', source: 'codex' },
    { kind: 'bridge', label: 'Codex · Agent message completed', detail: '', source: 'codex' },
  ]);
});

test('Codex companion rejects non-loopback destinations', () => {
  assert.equal(localBridgeURL('http://[::1]:4175/api/bridge').pathname, '/api/bridge');
  for (const address of ['http://example.com', 'https://127.0.0.1', 'http://127.0.0.1@evil.test', 'http://localhost:4175']) {
    assert.throws(() => localBridgeURL(address), /Bridge URL/);
  }
});
