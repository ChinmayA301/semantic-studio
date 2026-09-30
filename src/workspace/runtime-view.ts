import type { RunEvent, Workflow } from './types';
import { resolveBindings } from './schema';
export function partialOutputs(workflow: Workflow, events: RunEvent[]) {
  const started = events.find((e) => e.type === 'run.started');
  if (!started) return {};
  const state = Object.fromEntries(
    events.filter((e) => e.type === 'step.output' && e.stepId).map((e) => [e.stepId!, e.data]),
  );
  const outputs: Record<string, unknown> = {};
  for (const [key, binding] of Object.entries(workflow.outputs)) {
    try {
      Object.assign(outputs, resolveBindings({ [key]: binding }, started.data.input, state));
    } catch {
      /* Upstream data has not arrived. */
    }
  }
  return outputs;
}
export function stepStatus(id: string, events: RunEvent[]) {
  const own = events.filter((e) => e.stepId === id);
  if (own.some((e) => e.type === 'step.output')) return 'Done';
  if (events.some((e) => e.type === 'run.cancelled')) return 'Stopped';
  if (own.some((e) => e.type === 'step.failed')) return 'Failed';
  if (own.some((e) => e.type === 'step.skipped')) return 'Skipped';
  if (events.some((e) => ['run.failed', 'run.cancelled'].includes(e.type))) return 'Stopped';
  if (own.some((e) => e.type === 'step.started')) return 'Working';
  if (own.some((e) => e.type === 'step.waiting')) return 'Ready';
  return 'Waiting';
}
