import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { interfaceSpec, calendarFile, bindFollowUp } from '../src/workspace/interface';
import { workflowIssues } from '../src/workspace/schema';
import { initialConnections, supportWorkflow } from '../src/workspace/samples';
import { runWorkflow } from '../server/runner';
import type { Workflow, RunEvent } from '../src/workspace/types';
const proposal = JSON.parse(
  readFileSync(new URL('../demos/everyday-assistant.proposal.json', import.meta.url), 'utf8'),
);
const meeting: Workflow = proposal.workflow,
  actions: Workflow = proposal.relatedWorkflows[0];
async function run(w: Workflow, input = w.sampleInput) {
  const events: RunEvent[] = [];
  const result = await runWorkflow(
    w,
    input,
    'demo',
    initialConnections,
    (e) => events.push(e),
    new AbortController().signal,
  );
  return { result, events };
}
test('linked everyday apps validate and carry meeting output into action inputs', async () => {
  for (const w of [meeting, actions]) assert.deepEqual(workflowIssues(w), []);
  const first = await run(meeting);
  assert.equal(first.result.status, 'completed');
  const next = bindFollowUp(meeting.ui!.followUp!.bindings, first.result.output);
  assert.equal(next.meeting_id, 'DEMO-MTG-15');
  const second = await run(actions, { ...actions.sampleInput, ...next });
  assert.equal(second.result.status, 'completed');
  assert.equal((second.result.output.tasks as unknown[]).length, 3);
  assert.match(String(second.result.output.sync_status), /Simulated/);
});
test('invalid meeting duration prevents calendar writes even with demo fixtures', async () => {
  const { result, events } = await run(meeting, {
    ...meeting.sampleInput,
    duration_minutes: 90,
  });
  assert.equal(result.status, 'failed');
  assert.ok(!events.some((e) => e.stepId === 'schedule'));
  assert.ok(events.some((e) => e.type === 'step.failed' && e.stepId === 'duration'));
});
test('interface bindings reject unknown, duplicate, incompatible, or missing required fields', () => {
  for (const mutate of [
    (w: Workflow) => (w.ui!.fields[0].key = 'missing'),
    (w: Workflow) => w.ui!.fields.push(w.ui!.fields[0]),
    (w: Workflow) => (w.ui!.fields[0].widget = 'number'),
    (w: Workflow) => (w.ui!.fields = []),
  ]) {
    const w = structuredClone(meeting);
    mutate(w);
    assert.ok(workflowIssues(w).length);
  }
  assert.equal(interfaceSpec(supportWorkflow).fields.length, 3);
  assert.throws(() => bindFollowUp({ id: 'meeting.__proto__' }, { meeting: {} }), /missing/);
  assert.throws(() => bindFollowUp({ id: 'absent.id' }, {}), /missing/);
});
test('calendar export escapes text, folds UTF-8 lines, emits UTC, and rejects invalid intervals', () => {
  const text = calendarFile(
    {
      id: 'demo',
      title: 'Review, launch; ✓'.repeat(12),
      agenda: 'First\nSecond',
      start: '2026-09-15T15:00:00Z',
      end: '2026-09-15T15:30:00Z',
    },
    new Date('2026-09-12T12:00:00Z'),
  );
  assert.match(text, /DTSTART:20260915T150000Z/);
  assert.match(text, /DESCRIPTION:First\\nSecond/);
  assert.ok(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 73));
  assert.ok(!text.includes('ATTENDEE'));
  assert.throws(() => calendarFile({ start: 'invalid', end: 'invalid' }), /valid/);
  assert.throws(() => calendarFile({ start: '2026-09-15', end: '2026-09-14' }), /after/);
});
