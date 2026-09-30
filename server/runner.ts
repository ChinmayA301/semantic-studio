import { randomUUID } from 'node:crypto';
import type {
  Workflow,
  RunMode,
  RunEvent,
  StudioConnection,
  WorkflowStep,
} from '../src/workspace/types';
import {
  workflowIssues,
  assertSchema,
  dependencies,
  resolveBindings,
} from '../src/workspace/schema';
import { parseExpression, evaluate } from '../src/core/expression';
import { compile } from '../src/compiler/compile';
import { execute } from '../src/runtime/execute';
import { connectionProblem, invokeConnection } from './connections';
import { runAgent, providerStatus, type Respond } from './provider';
export async function runWorkflow(
  workflow: Workflow,
  input: Record<string, unknown>,
  mode: RunMode,
  connections: StudioConnection[],
  emit: (event: RunEvent) => void,
  signal: AbortSignal,
  options: {
    respond?: Respond;
    invoke?: typeof invokeConnection;
    waitForStep?: (runId: string, signal: AbortSignal) => Promise<void>;
  } = {},
) {
  const id = randomUUID(),
    start = performance.now();
  let sequence = 0;
  const event = (type: string, message: string, data?: unknown, stepId?: string) =>
    emit({
      runId: id,
      sequence: ++sequence,
      at: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - start),
      type,
      message,
      data,
      stepId,
      mode,
    });
  const state: Record<string, Record<string, unknown>> = Object.create(null),
    done = new Set<string>(),
    skipped = new Set<string>();
  const controller = new AbortController(),
    runSignal = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(300_000)]);
  const invoke = options.invoke ?? invokeConnection;
  event('run.started', `${mode === 'demo' ? 'Demo' : 'Live'} run started`, {
    workflowId: workflow.id,
    version: workflow.version,
    input,
  });
  try {
    const issues = workflowIssues(workflow);
    if (issues.length) throw new Error(issues.join('; '));
    if (!['demo', 'live'].includes(mode)) throw new Error('Invalid run mode');
    assertSchema(workflow.inputSchema, input, 'Workflow input');
    if (
      mode === 'live' &&
      workflow.steps.some((s) => s.kind === 'model') &&
      !options.respond &&
      !providerStatus().configured
    )
      throw new Error(
        'Live agent execution requires OPENAI_API_KEY and OPENAI_MODEL. Configure a provider or use demo mode.',
      );
    if (mode === 'live')
      for (const s of workflow.steps)
        if (s.kind === 'effect') {
          const problem = connectionProblem(
            connections.find((c) => c.id === s.config.connectionId),
          );
          if (problem) throw new Error(`${s.name}: ${problem}`);
        }
    const perform = async (step: WorkflowStep) => {
      runSignal.throwIfAborted();
      if (dependencies(step).some((d) => skipped.has(d))) {
        skipped.add(step.id);
        done.add(step.id);
        event('step.skipped', 'An upstream branch did not run', undefined, step.id);
        return;
      }
      try {
        const values = resolveBindings(step.inputs, input, state);
        if (step.when) {
          const condition = evaluate(parseExpression(step.when), values);
          if (typeof condition !== 'boolean') throw new Error('Run condition must return Boolean');
          if (!condition) {
            skipped.add(step.id);
            done.add(step.id);
            event('step.skipped', `Condition was false: ${step.when}`, values, step.id);
            return;
          }
        }
        if (options.waitForStep) {
          event(
            'step.waiting',
            `Ready: ${step.name}. Continue when ready.`,
            { input: values },
            step.id,
          );
          await options.waitForStep(id, runSignal);
          runSignal.throwIfAborted();
        }
        event('step.started', step.name, { input: values, bindings: step.inputs }, step.id);
        let output: Record<string, unknown> = {};
        if (step.kind === 'model') {
          if (mode === 'demo') {
            if (!step.config.sampleOutput)
              throw new Error(
                'This agent needs sampleOutput for a demo run, or a configured model for live execution',
              );
            output = structuredClone(step.config.sampleOutput);
            event(
              'agent.fixture',
              'Illustrative fixture used; no model or tool called',
              undefined,
              step.id,
            );
          } else
            output = await runAgent(
              step,
              values,
              connections,
              runSignal,
              (c, args) => invoke(c, args, runSignal),
              (t, m, d) => event(t, m, d, step.id),
              options.respond,
            );
        } else if (step.kind === 'effect') {
          const c = connections.find((c) => c.id === step.config.connectionId);
          if (!c) throw new Error(`Connect ${step.config.connectionId} before running`);
          assertSchema(c.inputSchema, values, `${c.id} input`);
          output =
            mode === 'demo' ? structuredClone(c.sampleOutput) : await invoke(c, values, runSignal);
          event(
            'connection.output',
            mode === 'demo' ? `${c.name}: simulated; no external call` : `${c.name}: live response`,
            { connectionId: c.id, output },
            step.id,
          );
        } else if (step.kind === 'constraint') {
          const passed = evaluate(parseExpression(step.config.predicate!), values);
          if (passed !== true) throw new Error(`Constraint failed: ${step.config.predicate}`);
          output = { passed: true };
        } else if (step.config.program) {
          const trace = execute(compile(step.config.program), values);
          event('semantic.trace', 'Embedded semantic program executed', trace, step.id);
          if (trace.status !== 'completed')
            throw new Error(trace.error || 'Semantic program failed');
          output = trace.output;
        } else
          output = Object.fromEntries(
            Object.entries(step.config.expressions!).map(([key, expression]) => [
              key,
              evaluate(parseExpression(expression), values),
            ]),
          );
        runSignal.throwIfAborted();
        assertSchema(step.outputSchema, output, `${step.id} output`);
        state[step.id] = output;
        done.add(step.id);
        event('step.output', `${step.name} completed`, output, step.id);
      } catch (e) {
        event('step.failed', (e as Error).message, undefined, step.id);
        controller.abort(e);
        throw e;
      }
    };
    while (done.size < workflow.steps.length) {
      runSignal.throwIfAborted();
      const ready = workflow.steps
        .filter((s) => !done.has(s.id) && dependencies(s).every((d) => done.has(d)))
        .slice(0, options.waitForStep ? 1 : workflow.maxConcurrency);
      if (!ready.length) throw new Error('No runnable steps; check dependencies');
      const results = await Promise.allSettled(ready.map(perform));
      const failure = results.find((r) => r.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    }
    runSignal.throwIfAborted();
    const output = resolveBindings(workflow.outputs, input, state);
    event('run.completed', 'Workflow completed', output);
    return { id, status: 'completed', output };
  } catch (e) {
    const cancelled = signal.aborted;
    event(
      cancelled ? 'run.cancelled' : 'run.failed',
      cancelled
        ? 'Run stopped. In-flight external actions may already have completed.'
        : (e as Error).message,
    );
    return { id, status: cancelled ? 'cancelled' : 'failed', output: {} };
  }
}
