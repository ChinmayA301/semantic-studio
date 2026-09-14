import type { Trace, Values } from '../core/types';
import type { IR } from './ir';
import { evaluate } from '../core/expression';
import { assertValues, mockClassify, normalizeInput } from '../core/value';
export function execute(
  ir: IR,
  input: Values,
  clock: () => number = () => performance.now(),
): Trace {
  const trace: Trace = {
    programId: ir.programId,
    programVersion: ir.programVersion,
    irHash: ir.hash,
    input: structuredClone(input),
    output: {},
    outputOrigins: {},
    status: 'completed',
    events: [],
  };
  const state: Record<string, Values> = {},
    forced = new Set<string>();
  try {
    input = normalizeInput(input, ir.inputs);
    trace.input = structuredClone(input);
    assertValues(input, ir.inputs, 'input');
  } catch (e) {
    trace.status = 'failed';
    trace.error = (e as Error).message;
    return trace;
  }
  let stopped = false;
  for (const step of ir.steps) {
    const start = clock(),
      v: Values = {},
      provenance: Record<string, string> = {};
    let unavailable = false;
    for (const read of step.reads) {
      const s = read.source;
      const value = s.kind === 'input' ? input[s.key] : state[s.block]?.[s.port];
      if (value === undefined) unavailable = true;
      else v[read.input] = value;
      provenance[read.input] = s.kind === 'input' ? `input.${s.key}` : `${s.block}.${s.port}`;
    }
    const event: Trace['events'][number] = {
      blockId: step.id,
      blockVersion: step.version,
      kind: step.kind,
      status: 'executed',
      input: v,
      output: {},
      reason: '',
      latencyMs: 0,
      mode: step.kind === 'model' ? 'mock-model' : 'deterministic',
      checks: [],
      provenance,
      testStatus: 'not evaluated in this run',
    };
    try {
      if (stopped || unavailable || (step.onlyOnFailure && !forced.has(step.id))) {
        event.status = 'skipped';
        event.reason = stopped
          ? 'Earlier failure stopped execution'
          : unavailable
            ? 'Upstream output unavailable'
            : 'Failure route was not activated';
      } else if (step.guard && !forced.has(step.id) && !evaluate(step.guard, v)) {
        event.status = 'skipped';
        event.reason = `Condition not selected: ${step.guardSource}`;
      } else {
        assertValues(v, step.inputSchema, step.id);
        for (const c of step.checks) {
          const passed = !!evaluate(c.predicate, v);
          event.checks.push({ constraintId: c.id, passed, message: c.message });
          trace.events.push({
            blockId: c.id,
            blockVersion: c.version,
            kind: 'constraint',
            status: passed ? 'executed' : 'failed',
            input: v,
            output: { passed },
            reason: `${c.source} → ${passed}`,
            latencyMs: 0,
            mode: 'deterministic',
            checks: [{ constraintId: c.id, passed, message: c.message }],
            provenance,
            testStatus: 'not evaluated in this run',
          });
          if (!passed) throw new Error(`Constraint ${c.id}: ${c.message}`);
        }
        const op = step.operation;
        if (op.op === 'compute') {
          event.output = Object.fromEntries(
            Object.entries(op.expressions).map(([k, e]) => [k, evaluate(e, v)]),
          );
          event.reason = 'Deterministic expressions evaluated';
        }
        if (op.op === 'choose') {
          const index = op.rules.findIndex((r) => !r.when || evaluate(r.when, v));
          if (index < 0) throw new Error('No decision rule matched');
          const r = op.rules[index];
          event.output = { [op.output]: evaluate(r.value, v) };
          event.reason = `Rule ${index + 1}: ${r.source ?? 'otherwise'}`;
        }
        if (op.op === 'simulate') {
          event.output = {
            receipt: {
              effect: op.effect,
              status: 'simulated',
              ...Object.fromEntries(
                Object.entries(op.payload).map(([k, e]) => [k, evaluate(e, v)]),
              ),
            },
          };
          event.reason = `SIMULATED ${op.effect}`;
        }
        if (op.op === 'model') {
          const c = op.config;
          event.output = { [c.output]: mockClassify(v[c.input], c.labels, c.fallback) };
          event.reason =
            'Deterministic keyword mock; production MODEL behavior may be probabilistic';
        }
        assertValues(event.output, step.outputSchema, `${step.id}.output`);
        state[step.id] = event.output;
      }
    } catch (e) {
      event.status = 'failed';
      event.reason = (e as Error).message;
      if (step.failureTarget) {
        forced.add(step.failureTarget);
        event.reason += `; routed to ${step.failureTarget}`;
      } else {
        stopped = true;
        trace.status = 'failed';
        trace.error = event.reason;
      }
    }
    event.latencyMs = Math.max(0, Math.round((clock() - start) * 1000) / 1000);
    trace.events.push(event);
  }
  if (trace.status === 'completed')
    for (const [name, sources] of Object.entries(ir.outputs)) {
      const found = sources.filter((s) => state[s.block] && state[s.block][s.output] !== undefined);
      if (found.length !== 1) {
        trace.status = 'failed';
        trace.error = `Output ${name}: expected one active source, found ${found.length}`;
        break;
      }
      trace.output[name] = state[found[0].block][found[0].output];
      trace.outputOrigins[name] = `${found[0].block}.${found[0].output}`;
    }
  return trace;
}
