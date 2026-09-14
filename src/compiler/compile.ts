import type { Program } from '../core/types';
import type { IR, Operation, Step } from '../runtime/ir';
import { parseExpression } from '../core/expression';
import { fingerprint, freeze } from '../core/stable';
import { assertValid, orderedIds } from './validate';
export function compile(program: Program): IR {
  assertValid(program);
  const p = structuredClone(program);
  const steps: Step[] = orderedIds(p).map((id) => {
    const b = p.blocks.find((b) => b.id === id)!;
    if (b.kind === 'constraint') throw new Error('Constraint cannot be a data step');
    const expressions = (values: Record<string, string>) =>
      Object.fromEntries(Object.entries(values).map(([k, v]) => [k, parseExpression(v)]));
    let operation: Operation;
    switch (b.kind) {
      case 'function':
        operation = { op: 'compute', expressions: expressions(b.config.expressions) };
        break;
      case 'decision':
        operation = {
          op: 'choose',
          output: b.config.output,
          rules: b.config.rules.map((r) => ({
            value: parseExpression(r.value),
            ...(r.when ? { when: parseExpression(r.when), source: r.when } : {}),
          })),
        };
        break;
      case 'effect':
        operation = {
          op: 'simulate',
          effect: b.config.effect,
          payload: expressions(b.config.payload),
        };
        break;
      case 'model':
        operation = { op: 'model', config: b.config };
    }
    return {
      id: b.id,
      version: b.version,
      kind: b.kind,
      inputSchema: b.inputs,
      outputSchema: b.outputs,
      reads: Object.keys(b.inputs).map((input) => {
        const edge = p.edges.find((e) => e.to.block === b.id && e.to.input === input);
        return {
          input,
          source: edge
            ? { kind: 'state' as const, block: edge.from.block, port: edge.from.output }
            : { kind: 'input' as const, key: b.bindings[input] },
        };
      }),
      writes: Object.keys(b.outputs),
      ...(b.enabledWhen
        ? { guard: parseExpression(b.enabledWhen), guardSource: b.enabledWhen }
        : {}),
      ...(b.failure ? { failureTarget: b.failure.route_to } : {}),
      onlyOnFailure: p.blocks.some((other) => other.failure?.route_to === b.id),
      checks: b.constraints.map((cid) => {
        const c = p.blocks.find((b) => b.id === cid)!;
        if (c.kind !== 'constraint') throw new Error('Invalid constraint');
        return {
          id: c.id,
          version: c.version,
          predicate: parseExpression(c.config.predicate),
          source: c.config.predicate,
          message: c.config.message,
        };
      }),
      operation,
    };
  });
  const compiled = {
    format: 'semantic-ir/1' as const,
    programId: p.id,
    programVersion: p.version,
    inputs: p.inputs,
    outputs: p.outputs,
    steps,
  };
  return freeze({ ...compiled, hash: fingerprint(compiled) });
}
