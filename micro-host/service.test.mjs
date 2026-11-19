import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openHost } from './service.mjs';
const token = 'publisher-test-token-for-local-fixtures';
const html = readFileSync(new URL('./examples/weekend-poll.html', import.meta.url), 'utf8');

test('publish, collaborate, restart, close and expire isolated apps', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-publish-'));
  const path = join(dir, 'apps.sqlite');
  let now = Date.now();
  let host, base;
  async function start() {
    host = openHost({ path, token, now: () => now, capacity: 2 });
    host.server.listen(0, '127.0.0.1');
    await once(host.server, 'listening');
    base = 'http://127.0.0.1:' + host.server.address().port;
  }
  async function stop() {
    if (host?.server.listening) {
      const closed = once(host.server, 'close');
      host.server.close();
      host.server.closeAllConnections();
      await closed;
    }
  }
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await start();
  const request = (path, method = 'GET', body, publisher = false) =>
    fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(publisher ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
  const finishTokens = new Map();
  async function publish(options) {
    const response = await request('/apps', 'POST', { html, ...options }, true);
    assert.equal(response.status, 201);
    const result = await response.json();
    finishTokens.set(result.path, result.finishToken);
    return result.path;
  }
  assert.equal((await request('/apps', 'POST', { html })).status, 401);
  assert.equal((await request('/apps', 'POST', { html, ttlSeconds: 0 }, true)).status, 400);
  const poll = await publish({}),
    second = await publish({ ttlSeconds: 5, html: 'a'.repeat(150000) });
  assert.notEqual(poll, second);
  assert.equal((await request('/apps', 'POST', { html }, true)).status, 409);
  assert.match(await (await request(poll)).text(), /sandbox="allow-scripts allow-downloads"/);
  const page = await request(poll + '/page');
  assert.match(page.headers.get('content-security-policy'), /sandbox allow-scripts allow-downloads;/);
  assert.match(await page.text(), /window.studioDB =/);
  const vote = { revision: 0, state: { votes: [1, 0, 0] } };
  const responses = await Promise.all([
    request(poll + '/state', 'PUT', vote),
    request(poll + '/state', 'PUT', vote),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(await (await request(second + '/state')).json(), { revision: 0, state: {} });
  await stop();
  await start();
  assert.deepEqual(await (await request(poll + '/state')).json(), {
    revision: 1,
    state: vote.state,
  });
  assert.equal((await request(poll, 'DELETE')).status, 401);
  const finish = (path, secret) =>
    fetch(base + path, { method: 'DELETE', headers: { authorization: 'Bearer ' + secret } });
  assert.equal((await finish(poll, finishTokens.get(second))).status, 401);
  now += 5000;
  assert.equal((await request(second + '/page')).status, 404);
  assert.equal((await request(second + '/state', 'PUT', vote)).status, 404);
  const before = statSync(path).size;
  host.sweep();
  assert.ok(statSync(path).size < before, 'purging returns database pages to disk');
  await publish({});
  assert.equal((await finish(poll, finishTokens.get(poll))).status, 200);
  assert.equal((await request(poll + '/state')).status, 404);
  assert.equal((await request(poll, 'DELETE', undefined, true)).status, 200);
});
