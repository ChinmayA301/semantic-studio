import assert from 'node:assert/strict';
import test from 'node:test';
import { providerStatus, proposeWithProvider } from './providers.mjs';
import { applyOperations, initial } from './intent.mjs';

const proposal = {
  title: 'Lower escalation threshold',
  summary: 'Retain the missing-filing rule.',
  operations: [{ op: 'set-threshold', value: 0.6, enabled: null }],
  fixture: { id: 'threshold-example', label: 'Threshold example', score: 0.65, missingIsf: false, outreachCount: 2 },
};

function setEnvironment(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

test('all providers send a structured request and return the same typed edit', async t => {
  const json = JSON.stringify(proposal);
  const cases = [
    ['ollama', 'OLLAMA_MODEL', null, '/api/chat', { message: { content: json } }, body => body.format],
    ['openai', 'OPENAI_MODEL', 'OPENAI_API_KEY', '/v1/responses', {
      status: 'completed', output: [{ content: [{ type: 'output_text', text: json }] }],
    }, body => body.text.format.schema],
    ['gemini', 'GEMINI_MODEL', 'GEMINI_API_KEY', '/v1beta/models/example:generateContent', {
      candidates: [{ content: { parts: [{ text: 'hidden thinking', thought: true }, { text: json }] } }],
    }, body => body.generationConfig.responseJsonSchema],
    ['anthropic', 'ANTHROPIC_MODEL', 'ANTHROPIC_API_KEY', '/v1/messages', {
      stop_reason: 'end_turn', content: [{ type: 'text', text: json }],
    }, body => body.output_config.format.schema],
  ];
  for (const [provider, modelVariable, keyVariable, path, payload, schemaFrom] of cases) {
    await t.test(provider, async t => {
      setEnvironment(t, { [modelVariable]: 'example', ...(keyVariable && { [keyVariable]: 'test-fixture-credential' }) });
      t.mock.method(globalThis, 'fetch', async (input, request) => {
        assert.equal(new URL(input).pathname, path);
        assert.equal(request.method, 'POST');
        assert.equal(request.redirect, 'error');
        assert.equal(schemaFrom(JSON.parse(request.body)).type, 'object');
        return Response.json(payload);
      });
      const status = providerStatus().find(item => item.id === provider);
      assert.equal(status.configured, true);
      assert.deepEqual(Object.keys(status).sort(), ['configured', 'id', 'label', 'model']);
      const result = await proposeWithProvider({ provider, intent: 'Lower the threshold to 0.60.', baseline: initial });
      assert.deepEqual(result.operations, [{ op: 'set-threshold', value: 0.6 }]);
      assert.deepEqual(applyOperations(initial, result.operations), { ...initial, threshold: 0.6 });
      assert.deepEqual(result.fixture, proposal.fixture);
      assert.equal(result.source, provider);
    });
  }
});

test('a provider response with an invalid operation cannot become a proposal', async t => {
  setEnvironment(t, { OLLAMA_MODEL: 'example' });
  const bad = { ...proposal, operations: [{ op: 'set-threshold', value: 90 }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: { content: JSON.stringify(bad) } }));
  await assert.rejects(proposeWithProvider({ provider: 'ollama', intent: 'Lower the threshold.' }), /Threshold must be/);
});

test('provider errors never expose raw response content or silently switch models', async t => {
  setEnvironment(t, { OLLAMA_MODEL: 'example' });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('provider secret', { status: 401 }));
  await assert.rejects(
    proposeWithProvider({ provider: 'ollama', intent: 'Lower the threshold.' }),
    error => error.message.includes('HTTP 401') && !error.message.includes('provider secret'),
  );
  assert.equal(fetchMock.mock.callCount(), 1);
});
