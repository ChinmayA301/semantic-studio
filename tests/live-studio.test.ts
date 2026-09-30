import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { supportWorkflow, initialConnections } from '../src/workspace/samples';
import { partialOutputs, stepStatus } from '../src/workspace/runtime-view';
import type { RunEvent } from '../src/workspace/types';
import type { BuildEvent } from '../src/workspace/build-types';
const directory = await mkdtemp(join(tmpdir(), 'studio-build-test-'));
process.env.STUDIO_DATA_DIR = directory;
const { buildProject, readBuildAsset, buildsDirectory } = await import('../server/build-project');
const { runWorkflow } = await import('../server/runner');
test.after(() => rm(directory, { recursive: true, force: true }));
test('build produces served React assets and per-step source with compiled JavaScript', async () => {
  const events: BuildEvent[] = [];
  const built = await buildProject(
    supportWorkflow,
    (e) => events.push(e),
    new AbortController().signal,
  );
  assert.ok(built);
  const html = await readBuildAsset(built.id, 'index.html');
  assert.match(html.toString(), /app.js/);
  const js = await readBuildAsset(built.id, 'app.js');
  assert.match(js.toString(), /Watch it work/);
  assert.ok((await readBuildAsset(built.id, 'app.css')).length > 100);
  assert.equal(events.at(-1)?.type, 'build.completed');
  for (const step of supportWorkflow.steps) {
    assert.ok(events.some((e) => e.file?.path === `src/steps/${step.id}.ts`));
    assert.ok(events.some((e) => e.file?.path === `compiled/${step.id}.js`));
  }
  await assert.rejects(readBuildAsset(built.id, '../../package.json'));
  await assert.rejects(readBuildAsset('../'.repeat(12), 'app.js'));
});
test('invalid or cancelled builds never publish a preview and remove temporary source', async () => {
  const before = await readdir(buildsDirectory),
    events: BuildEvent[] = [];
  const invalid = structuredClone(supportWorkflow);
  invalid.steps[0].id = '../escape';
  assert.equal(
    await buildProject(invalid, (e) => events.push(e), new AbortController().signal),
    null,
  );
  const controller = new AbortController();
  controller.abort();
  assert.equal(await buildProject(supportWorkflow, (e) => events.push(e), controller.signal), null);
  assert.ok(!events.some((e) => e.type === 'build.completed'));
  assert.deepEqual(await readdir(buildsDirectory), before);
});
test('guided execution waits before each step and exposes only arrived data', async () => {
  const events: RunEvent[] = [];
  let release: () => void = () => {},
    notify: () => void = () => {};
  let waiting = new Promise<void>((resolve) => (notify = resolve));
  const task = runWorkflow(
    supportWorkflow,
    supportWorkflow.sampleInput,
    'demo',
    initialConnections,
    (e) => events.push(e),
    new AbortController().signal,
    {
      waitForStep: () =>
        new Promise<void>((resolve) => {
          release = resolve;
          notify();
        }),
    },
  );
  await waiting;
  assert.equal(events.filter((e) => e.type === 'step.started').length, 0);
  assert.equal(stepStatus(events.at(-1)!.stepId!, events), 'Ready');
  assert.deepEqual(partialOutputs(supportWorkflow, events), {
    order_id: supportWorkflow.sampleInput.order_id,
  });
  for (let i = 0; i < supportWorkflow.steps.length; i++) {
    waiting = new Promise<void>((resolve) => (notify = resolve));
    release();
    if (i < supportWorkflow.steps.length - 1) {
      await waiting;
      assert.equal(events.filter((e) => e.type === 'step.output').length, i + 1);
    }
  }
  const result = await task;
  assert.equal(result.status, 'completed');
  assert.deepEqual(partialOutputs(supportWorkflow, events), result.output);
  assert.ok(supportWorkflow.steps.every((s) => stepStatus(s.id, events) === 'Done'));
});
test('stopping a guided run cancels the pending gate without executing the step', async () => {
  const events: RunEvent[] = [];
  const controller = new AbortController();
  let ready: () => void = () => {};
  const waiting = new Promise<void>((resolve) => (ready = resolve));
  const task = runWorkflow(
    supportWorkflow,
    supportWorkflow.sampleInput,
    'demo',
    initialConnections,
    (e) => events.push(e),
    controller.signal,
    {
      waitForStep: (_, signal) =>
        new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
          ready();
        }),
    },
  );
  await waiting;
  controller.abort();
  const result = await task;
  assert.equal(result.status, 'cancelled');
  assert.ok(!events.some((e) => e.type === 'step.started'));
  assert.equal(stepStatus(supportWorkflow.steps[0].id, events), 'Stopped');
});
