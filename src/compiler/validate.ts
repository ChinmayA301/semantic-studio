import Ajv from 'ajv';
import programSchema from '../../schema/program.schema.json';
import blockSchema from '../../schema/block.schema.json';
import evaluationSchema from '../../schema/evaluation.schema.json';
import type { Program, Port } from '../core/types';
import { compatible, infer, parseExpression } from '../core/expression';
import { assertValues, normalizeInput } from '../core/value';
const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addSchema(blockSchema).addSchema(evaluationSchema);
const schemaCheck = ajv.compile(programSchema);
export function dependencies(p: Program): [string, string][] {
  return [
    ...p.edges.map((e) => [e.from.block, e.to.block] as [string, string]),
    ...p.blocks.flatMap((b) => (b.failure ? [[b.id, b.failure.route_to] as [string, string]] : [])),
  ];
}
export function orderedIds(p: Program): string[] {
  const links = dependencies(p),
    remaining = new Set(p.blocks.filter((b) => b.kind !== 'constraint').map((b) => b.id)),
    ordered: string[] = [];
  while (remaining.size) {
    const ready = [...remaining]
      .filter((id) => !links.some(([a, b]) => b === id && remaining.has(a)))
      .sort();
    if (!ready.length) throw new Error('Cyclic graph: V1 does not support loops');
    for (const id of ready) {
      remaining.delete(id);
      ordered.push(id);
    }
  }
  return ordered;
}
export function validate(program: unknown): string[] {
  if (!schemaCheck(program))
    return (schemaCheck.errors ?? []).map((e) => `${e.instancePath || 'program'} ${e.message}`);
  const p = program as unknown as Program,
    errors: string[] = [];
  const fail = (message: string) => errors.push(message);
  const ids = new Map(p.blocks.map((b) => [b.id, b]));
  if (ids.size !== p.blocks.length) fail('Block IDs must be unique');
  if (new Set(p.edges.map((e) => e.id)).size !== p.edges.length) fail('Edge IDs must be unique');
  const checkPort = (port: Port, path: string) => {
    if (port.type === 'Enum' && !port.values?.length) fail(`${path}: Enum requires values`);
    if (port.type === 'List' && port.items) checkPort(port.items, `${path}[]`);
    Object.entries(port.properties ?? {}).forEach(([k, v]) => checkPort(v, `${path}.${k}`));
  };
  Object.entries(p.inputs).forEach(([k, v]) => checkPort(v, `input.${k}`));
  const destination = new Set<string>();
  for (const e of p.edges) {
    const from = ids.get(e.from.block),
      to = ids.get(e.to.block),
      a = from?.outputs[e.from.output],
      b = to?.inputs[e.to.input];
    const key = `${e.to.block}.${e.to.input}`;
    if (destination.has(key)) fail(`Multiple writers to ${key}`);
    destination.add(key);
    if (!a || !b) fail(`${e.id}: missing block or port`);
    else if (!compatible(a, b)) fail(`${e.id}: incompatible ${a.type} → ${b.type}`);
    if (from?.kind === 'constraint' || to?.kind === 'constraint')
      fail(`${e.id}: attach constraints through appliesTo, not data edges`);
  }
  for (const b of p.blocks) {
    const wrap = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        fail(`${b.id}: ${(e as Error).message}`);
      }
    };
    const expr = (s: string, expected?: Port) => {
      const type = infer(parseExpression(s), b.inputs);
      if (expected && !compatible(type, expected))
        throw new Error(`Expression ${s} produces ${type.type}, expected ${expected.type}`);
    };
    [...Object.entries(b.inputs), ...Object.entries(b.outputs)].forEach(([k, v]) =>
      checkPort(v, `${b.id}.${k}`),
    );
    if (b.kind !== 'constraint')
      for (const key of Object.keys(b.inputs)) {
        const bound = b.bindings[key],
          wired = destination.has(`${b.id}.${key}`);
        if (bound && wired) fail(`${b.id}.${key}: binding and edge both write this input`);
        if (!bound && !wired) fail(`${b.id}.${key}: missing input binding`);
        if (bound && (!p.inputs[bound] || !compatible(p.inputs[bound], b.inputs[key])))
          fail(`${b.id}.${key}: incompatible or missing program input ${bound}`);
      }
    for (const key of Object.keys(b.bindings))
      if (!b.inputs[key]) fail(`${b.id}: binding references missing input ${key}`);
    for (const cid of b.constraints) {
      const c = ids.get(cid);
      if (c?.kind !== 'constraint') fail(`${b.id}: unknown constraint ${cid}`);
      else if (!c.config.appliesTo.includes(b.id))
        fail(`${cid}: constraint attachment must be reciprocal`);
    }
    if (
      b.failure &&
      (!ids.has(b.failure.route_to) || ids.get(b.failure.route_to)?.kind === 'constraint')
    )
      fail(`${b.id}: unknown failure target`);
    if (b.enabledWhen) wrap(() => expr(b.enabledWhen!, { type: 'Boolean' }));
    wrap(() => {
      if (b.kind === 'function') {
        if (
          Object.keys(b.config.expressions).sort().join() !== Object.keys(b.outputs).sort().join()
        )
          throw new Error('Function expressions must exactly match output ports');
        for (const [key, value] of Object.entries(b.config.expressions))
          expr(value, b.outputs[key]);
      }
      if (b.kind === 'decision') {
        if (Object.keys(b.outputs).length !== 1 || !b.outputs[b.config.output])
          throw new Error('Decision requires one named output');
        if (
          !b.config.rules.length ||
          b.config.rules.at(-1)?.when !== undefined ||
          b.config.rules.slice(0, -1).some((r) => !r.when)
        )
          throw new Error('Decision requires ordered WHEN rules and one final OTHERWISE');
        for (const r of b.config.rules) {
          if (r.when) expr(r.when, { type: 'Boolean' });
          expr(r.value, b.outputs[b.config.output]);
        }
      }
      if (b.kind === 'effect') {
        if (Object.keys(b.outputs).length !== 1 || b.outputs.receipt?.type !== 'Object')
          throw new Error('Effect requires receipt: Object output');
        for (const v of Object.values(b.config.payload)) expr(v);
        if (['effect', 'status'].some((k) => k in b.config.payload))
          throw new Error('Reserved receipt field');
      }
      if (b.kind === 'model') {
        if (
          !b.inputs[b.config.input] ||
          !b.outputs[b.config.output] ||
          Object.keys(b.outputs).length !== 1
        )
          throw new Error('Model input/output config must match contract');
        if (!compatible(b.inputs[b.config.input], { type: 'Text' }))
          throw new Error('Keyword mock requires Text');
        for (const label of [...Object.keys(b.config.labels), b.config.fallback])
          if (!compatible({ type: 'Enum', values: [label] }, b.outputs[b.config.output]))
            throw new Error(`Model label ${label} not in output contract`);
      }
      if (b.kind === 'constraint') {
        expr(b.config.predicate, { type: 'Boolean' });
        if (!p.constraints.includes(b.id))
          throw new Error('Constraint must be listed at program scope');
        if (Object.keys(b.outputs).length) throw new Error('Constraints have no data outputs');
        for (const target of b.config.appliesTo) {
          const t = ids.get(target);
          if (!t || t.kind === 'constraint' || !t.constraints.includes(b.id))
            throw new Error(`Invalid constraint target ${target}`);
          for (const [key, type] of Object.entries(b.inputs))
            if (!t.inputs[key] || !compatible(t.inputs[key], type))
              throw new Error(`Constraint input ${key} incompatible with ${target}`);
        }
      }
      for (const test of [...b.examples, ...b.evaluations]) {
        assertValues(normalizeInput(test.input, b.inputs), b.inputs, 'example input');
        for (const key of Object.keys(test.expect))
          if (!b.outputs[key] && !(b.kind === 'constraint' && key === 'passed'))
            throw new Error(`Unknown example output ${key}`);
      }
    });
  }
  for (const c of p.constraints)
    if (ids.get(c)?.kind !== 'constraint') fail(`Unknown program constraint ${c}`);
  for (const [key, sources] of Object.entries(p.outputs)) {
    if (!sources.length) fail(`${key}: output requires a source`);
    let type: Port | undefined;
    for (const s of sources) {
      const t = ids.get(s.block)?.outputs[s.output];
      if (!t) fail(`${key}: missing output source`);
      else if (type && !compatible(t, type) && !compatible(type, t))
        fail(`${key}: incompatible alternative sources`);
      else type = t;
    }
  }
  if (new Set(p.evaluations.map((e) => e.id)).size !== p.evaluations.length)
    fail('Evaluation IDs must be unique');
  for (const e of p.evaluations) {
    if (e.block && !ids.has(e.block)) fail(`${e.id}: unknown block`);
    try {
      assertValues(
        normalizeInput(e.input, e.block ? ids.get(e.block)!.inputs : p.inputs),
        e.block ? ids.get(e.block)!.inputs : p.inputs,
        e.id,
      );
    } catch (error) {
      fail((error as Error).message);
    }
    for (const key of Object.keys(e.expect))
      if (
        !(e.block
          ? ids.get(e.block)?.outputs[key] ||
            (ids.get(e.block)?.kind === 'constraint' && key === 'passed')
          : p.outputs[key])
      )
        fail(`${e.id}: unknown expected output ${key}`);
  }
  try {
    orderedIds(p);
  } catch (e) {
    fail((e as Error).message);
  }
  return errors;
}
export function assertValid(p: unknown): asserts p is Program {
  const errors = validate(p);
  if (errors.length) throw new Error(errors.join('\n'));
}
