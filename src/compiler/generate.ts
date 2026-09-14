import type { IR, Step } from '../runtime/ir';
import { emitExpression as emit } from '../core/expression';
const json = (v: unknown) => JSON.stringify(v);
export function generatedBlock(step: Step): string {
  const op = step.operation;
  let body = '';
  if (op.op === 'compute')
    body = `out = { ${Object.entries(op.expressions)
      .map(([k, v]) => `${json(k)}: ${emit(v)}`)
      .join(', ')} };`;
  if (op.op === 'choose')
    body = op.rules
      .map(
        (r, i) =>
          `${i ? 'else ' : ''}${r.when ? `if (${emit(r.when)}) ` : ''}{ out = { ${json(op.output)}: ${emit(r.value)} }; }`,
      )
      .join('\n');
  if (op.op === 'simulate')
    body = `out = { receipt: { effect: ${json(op.effect)}, status: "simulated"${Object.entries(
      op.payload,
    )
      .map(([k, v]) => `, ${json(k)}: ${emit(v)}`)
      .join('')} } };`;
  if (op.op === 'model')
    body = `out = { ${json(op.config.output)}: mockClassify(v[${json(op.config.input)}], ${json(op.config.labels)}, ${json(op.config.fallback)}) };`;
  const checks = step.checks
    .map(
      (c) =>
        `// semantic-block: ${c.id}\nif (!(${emit(c.predicate)})) throw new Error(${json(`Constraint ${c.id}: ${c.message}`)});`,
    )
    .join('\n');
  return `// semantic-block: ${step.id}\n// version: ${step.version}; ${step.kind}\n${checks}\n${body}`;
}
export function generate(ir: IR): string {
  const lines = [
    `// GENERATED. Edit the Semantic AST, not this file.`,
    `// semantic-program: ${ir.programId}; version: ${ir.programVersion}; IR: ${ir.hash}`,
    `import { assertValues, builtins, checkedNumber, mockClassify, normalizeInput } from '../src/core/value';`,
    `export function run(input: Record<string, any>): Record<string, unknown> {`,
    `  input = normalizeInput(input, ${json(ir.inputs)});`,
    `  assertValues(input, ${json(ir.inputs)}, 'input');`,
    `  const state: Record<string, Record<string, any>> = {};`,
    `  const forced = new Set<string>();`,
  ];
  for (const s of ir.steps) {
    const reads = s.reads
      .map(
        (r) =>
          `${json(r.input)}: ${r.source.kind === 'input' ? `input[${json(r.source.key)}]` : `state[${json(r.source.block)}]?.[${json(r.source.port)}]`}`,
      )
      .join(', ');
    lines.push(
      `  {`,
      `    const v: Record<string, any> = { ${reads} };`,
      `    const ready = Object.values(v).every(value => value !== undefined)${s.onlyOnFailure ? ` && forced.has(${json(s.id)})` : ''};`,
      `    if (ready) {`,
      `      try {`,
      `        if (${s.guard ? `forced.has(${json(s.id)}) || ${emit(s.guard)}` : 'true'}) {`,
      `          assertValues(v, ${json(s.inputSchema)}, ${json(s.id)});`,
      `          let out: Record<string, any> = {};`,
      ...generatedBlock(s)
        .split('\n')
        .map((l) => `          ${l}`),
      `          assertValues(out, ${json(s.outputSchema)}, ${json(`${s.id}.output`)});`,
      `          state[${json(s.id)}] = out;`,
      `        }`,
      `      } catch (error) { ${s.failureTarget ? `forced.add(${json(s.failureTarget)});` : 'throw error;'} }`,
      `    }`,
      `  }`,
    );
  }
  lines.push(`  const output: Record<string, unknown> = {};`);
  for (const [key, sources] of Object.entries(ir.outputs))
    lines.push(
      `  { const values = [${sources.map((s) => `state[${json(s.block)}]?.[${json(s.output)}]`).join(', ')}].filter(v => v !== undefined);`,
      `    if (values.length !== 1) throw new Error(${json(`Output ${key}: expected one active source`)});`,
      `    output[${json(key)}] = values[0]; }`,
    );
  lines.push('  return output;', '}', '');
  return lines.join('\n');
}
