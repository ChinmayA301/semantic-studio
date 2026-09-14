import type { Block, Evaluation, Program, Trace, Values } from './types';
import { stable } from './stable';
import { compile } from '../compiler/compile';
import { dependencies } from '../compiler/validate';
import { execute } from '../runtime/execute';
export function impact(p: Program, id: string) {
  const links = dependencies(p);
  for (const c of p.blocks)
    if (c.kind === 'constraint')
      for (const target of c.config.appliesTo) links.push([c.id, target]);
  const reach = (reverse: boolean) => {
    const seen = new Set<string>(),
      queue = [id];
    while (queue.length) {
      const n = queue.shift()!;
      for (const [a, b] of links) {
        const [from, to] = reverse ? [b, a] : [a, b];
        if (from === n && to !== id && !seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
    return [...seen];
  };
  const downstream = reach(false),
    upstream = reach(true),
    affected = new Set([id, ...downstream]);
  const tests = allEvaluations(p).filter((t) =>
    t.block
      ? affected.has(t.block)
      : Object.keys(t.expect).some((k) => p.outputs[k]?.some((s) => affected.has(s.block))),
  );
  const constraints = p.blocks.filter(
    (b) =>
      b.kind === 'constraint' &&
      (affected.has(b.id) || b.config.appliesTo.some((id) => affected.has(id))),
  );
  return {
    upstream,
    downstream,
    tests: tests.map((t) => t.id),
    effects: p.blocks.filter((b) => b.kind === 'effect' && affected.has(b.id)).map((b) => b.id),
    constraints: constraints.map((c) => c.id),
  };
}
export type Change = { blockId: string; field: string; before: unknown; after: unknown };
export function semanticDiff(before: Program, after: Program): Change[] {
  const changes: Change[] = [];
  const walk = (a: any, b: any, path: string, id: string) => {
    if (stable(a) === stable(b)) return;
    if (
      a &&
      b &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      !Array.isArray(a) &&
      !Array.isArray(b)
    ) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        if (!['position', 'version'].includes(key))
          walk(a[key], b[key], path ? `${path}.${key}` : key, id);
    } else changes.push({ blockId: id, field: path, before: a, after: b });
  };
  for (const id of new Set([...before.blocks.map((b) => b.id), ...after.blocks.map((b) => b.id)]))
    walk(
      before.blocks.find((b) => b.id === id),
      after.blocks.find((b) => b.id === id),
      '',
      id,
    );
  for (const key of [
    'inputs',
    'outputs',
    'edges',
    'constraints',
    'evaluations',
    'name',
    'description',
  ] as const)
    walk(before[key], after[key], key, 'program');
  return changes;
}
export function revise(before: Program, candidate: Program): Program {
  const next = structuredClone(candidate);
  next.version = before.version + 1;
  for (const b of next.blocks) {
    const old = before.blocks.find((o) => o.id === b.id);
    b.version = old
      ? old.version + (stable({ ...old, version: 0 }) !== stable({ ...b, version: 0 }) ? 1 : 0)
      : 1;
  }
  return next;
}
export function allEvaluations(p: Program): Evaluation[] {
  return [
    ...p.evaluations,
    ...p.blocks.flatMap((b) =>
      [...b.examples, ...b.evaluations].map((e) => ({ ...e, id: `${b.id}__${e.id}`, block: b.id })),
    ),
  ];
}
export type TestResult = {
  id: string;
  name: string;
  passed: boolean;
  expected: Values;
  actual: Values;
  trace: Trace;
  block?: string;
};
export function runEvaluations(p: Program, only?: string[]): TestResult[] {
  const ir = compile(p);
  return allEvaluations(p)
    .filter((t) => !only || only.includes(t.id))
    .map((t) => {
      let executable = ir;
      if (t.block) {
        let block = structuredClone(p.blocks.find((b) => b.id === t.block)!);
        if (block.kind === 'constraint')
          block = {
            ...block,
            kind: 'function',
            outputs: { passed: { type: 'Boolean' } },
            config: { expressions: { passed: block.config.predicate } },
          };
        block.bindings = Object.fromEntries(Object.keys(block.inputs).map((k) => [k, k]));
        block.constraints = [];
        block.examples = [];
        block.evaluations = [];
        delete block.failure;
        executable = compile({
          ...p,
          inputs: block.inputs,
          blocks: [block],
          edges: [],
          constraints: [],
          evaluations: [],
          outputs: Object.fromEntries(
            Object.keys(block.outputs).map((k) => [k, [{ block: block.id, output: k }]]),
          ),
        });
      }
      const trace = execute(executable, t.input);
      trace.events.forEach((e) => (e.testStatus = `Evaluation: ${t.name}`));
      const actual = Object.fromEntries(Object.keys(t.expect).map((k) => [k, trace.output[k]]));
      return {
        id: t.id,
        name: t.name,
        block: t.block,
        passed: trace.status === 'completed' && stable(actual) === stable(t.expect),
        expected: t.expect,
        actual,
        trace,
      };
    });
}
