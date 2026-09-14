import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { compile } from '../src/compiler/compile';
import { validate, orderedIds } from '../src/compiler/validate';
import { generate } from '../src/compiler/generate';
import { execute } from '../src/runtime/execute';
import { impact, revise, runEvaluations } from '../src/core/analysis';
import { stable } from '../src/core/stable';
import { fromText, toText } from '../src/core/projections';
import type { Program, Evaluation } from '../src/core/types';
const verify = process.argv.includes('--verify');
const names = [
  'fizzbuzz',
  'shipping_price',
  'access_control',
  'order_validation',
  'refund_eligibility',
];
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
async function artifact(file: string, content: string) {
  if (verify) {
    let previous = '';
    try {
      previous = await readFile(file, 'utf8');
    } catch {}
    if (previous !== content)
      throw new Error(
        `Artifact mismatch: ${file}. Regenerate intentionally with npm run benchmark and review the change.`,
      );
  } else await writeFile(file, content);
}
export function mutate(p: Program): { program: Program; blockId: string; description: string } {
  const next = structuredClone(p);
  let id = '',
    description = '';
  if (p.id === 'fizzbuzz') {
    id = 'fizzbuzz';
    const b = next.blocks.find((b) => b.id === id)!;
    if (b.kind === 'decision') b.config.rules[0].when = 'false';
    description = 'Remove divisibility-by-15 rule';
  }
  if (p.id === 'shipping_price') {
    id = 'heavy_parcel';
    const b = next.blocks.find((b) => b.id === id)!;
    if (b.kind === 'function') b.config.expressions.result = 'subtotal + 10';
    description = 'Heavy-parcel surcharge: 12 → 10';
  }
  if (p.id === 'access_control') {
    id = 'grant_access';
    const b = next.blocks.find((b) => b.id === id)!;
    if (b.kind === 'function') b.config.expressions.result = '"allow"';
    description = 'Grant full access to read-only viewers';
  }
  if (p.id === 'order_validation') {
    id = 'validate_order';
    const b = next.blocks.find((b) => b.id === id)!;
    if (b.kind === 'decision') b.config.rules[1].when = 'false';
    description = 'Remove payment requirement';
  }
  if (p.id === 'refund_eligibility') {
    id = 'inspect_refund';
    const b = next.blocks.find((b) => b.id === id)!;
    if (b.kind === 'decision') b.config.rules[1].when = 'price > 1000';
    description = 'Human-review threshold: 500 → 1000';
  }
  return { program: revise(p, next), blockId: id, description };
}
const results: any[] = [],
  changes: any[] = [],
  roundtrips: any[] = [],
  manifest: Record<string, string> = {};
await mkdir('generated', { recursive: true });
await mkdir('public/results', { recursive: true });
for (const name of names) {
  const root = `benchmarks/basic-programming/${name}`;
  const p: Program = JSON.parse(await readFile(`${root}/semantic-program.json`, 'utf8'));
  const cases: Evaluation[] = JSON.parse(await readFile(`${root}/cases.json`, 'utf8'));
  if (stable(cases) !== stable(p.evaluations))
    throw new Error(`${name}: canonical program evaluations differ from shared fixture`);
  const errors = validate(p);
  if (errors.length) throw new Error(`${name}: ${errors.join('\n')}`);
  const ir = compile(p),
    source = generate(ir),
    target = `generated/${name}.ts`;
  await artifact(target, source);
  manifest[target] = sha(source);
  const generated = await import(pathToFileURL(path.resolve(target)).href + `?hash=${sha(source)}`);
  const { reference } = await import(pathToFileURL(path.resolve(`${root}/reference.ts`)).href);
  const tests = cases.map((c) => {
    const run = execute(ir, c.input, () => 0);
    let gen: any, ref: any, error: string | undefined;
    try {
      gen = generated.run(c.input);
      ref = reference(c.input);
    } catch (e) {
      error = (e as Error).message;
    }
    return {
      id: c.id,
      name: c.name,
      semantic_passed: run.status === 'completed' && stable(run.output) === stable(c.expect),
      reference_passed: stable(ref) === stable(c.expect),
      output_equivalent: stable(run.output) === stable(ref),
      generated_equivalent: run.status === 'completed' && stable(run.output) === stable(gen),
      ...(error ? { error } : {}),
    };
  });
  const depths: Record<string, number> = {};
  for (const id of orderedIds(p))
    depths[id] =
      1 +
      Math.max(
        0,
        ...p.edges.filter((e) => e.to.block === id).map((e) => depths[e.from.block] ?? 0),
      );
  results.push({
    task: name,
    compiled: true,
    type_validation_failures: 0,
    metrics: {
      semantic_blocks: p.blocks.length,
      edges: p.edges.length,
      constraints: p.constraints.length,
      tests: cases.length,
      generated_loc: source.trim().split('\n').length,
      reference_loc: (await readFile(`${root}/reference.ts`, 'utf8')).trim().split('\n').length,
      max_graph_depth: Math.max(...Object.values(depths)),
    },
    tests,
  });
  const mutation = mutate(p),
    predicted = impact(p, mutation.blockId).tests;
  const baseline = runEvaluations(p),
    changed = runEvaluations(mutation.program);
  const actual = baseline
    .filter((t) =>
      t.trace.events.some((e) => e.blockId === mutation.blockId && e.status !== 'skipped'),
    )
    .map((t) => t.id);
  const actualAfter = changed
    .filter((t) =>
      t.trace.events.some((e) => e.blockId === mutation.blockId && e.status !== 'skipped'),
    )
    .map((t) => t.id);
  const failures = changed.filter((t) => !t.passed).map((t) => t.id),
    overlap = predicted.filter((id) => actual.includes(id)).length;
  // Run the predicted subset independently. Actual failures come from the full suite, not this prediction.
  const impacted = runEvaluations(mutation.program, predicted);
  changes.push({
    task: name,
    block: mutation.blockId,
    mutation: mutation.description,
    mutation_detected: impacted.some((t) => !t.passed),
    predicted_tests: predicted,
    actually_touched_tests: actual,
    actually_touched_after: actualAfter,
    failing_tests: failures,
    affected_tests_predicted: predicted.length,
    affected_tests_actual: actual.length,
    regressions: failures.length,
    precision: predicted.length ? overlap / predicted.length : 1,
    recall: actual.length ? overlap / actual.length : 1,
    true_positives: overlap,
  });
  const text = toText(p),
    parsed = fromText(text),
    normalized = fromText(toText(parsed));
  const visual = structuredClone(p);
  visual.blocks[0].intent += ' Inspect this transformation.';
  visual.blocks[0].position = { x: 222, y: 144 };
  const edited = revise(p, visual);
  roundtrips.push({
    task: name,
    text_ast_text_ast: stable(p) === stable(parsed) && stable(p) === stable(normalized),
    visual_edit_text_ast: stable(edited) === stable(fromText(toText(edited))),
  });
  await artifact(`${root}/semantic-program.semantic`, text);
}
const all = results.flatMap((r) => r.tests),
  predicted = changes.reduce((n, c) => n + c.affected_tests_predicted, 0),
  actual = changes.reduce((n, c) => n + c.affected_tests_actual, 0),
  tp = changes.reduce((n, c) => n + c.true_positives, 0);
const summary = {
  average_compiled_blocks:
    results.reduce((n, r) => n + r.metrics.semantic_blocks - r.metrics.constraints, 0) /
    results.length,
  average_semantic_blocks:
    results.reduce((n, r) => n + r.metrics.semantic_blocks, 0) / results.length,
  average_reference_loc: results.reduce((n, r) => n + r.metrics.reference_loc, 0) / results.length,
  tasks: results.length,
  test_cases: all.length,
  semantic_passed: all.filter((t) => t.semantic_passed).length,
  reference_passed: all.filter((t) => t.reference_passed).length,
  output_equivalent: all.filter((t) => t.output_equivalent).length,
  generated_equivalent: all.filter((t) => t.generated_equivalent).length,
  compiled: results.length,
  compilation_failures: 0,
  type_validation_failures: 0,
  roundtrip_passed: roundtrips.filter((r) => r.text_ast_text_ast && r.visual_edit_text_ast).length,
  mutations_detected: changes.filter((c) => c.mutation_detected).length,
  blast_radius: {
    predicted_tests: predicted,
    actually_touched_tests: actual,
    true_positives: tp,
    precision: tp / predicted,
    recall: tp / actual,
  },
};
const report = {
  format: 'semantic-studio-results/1',
  methodology:
    'Deterministic shared fixtures; static output reachability predicts tests. Baseline executed paths are the impact ground truth; skipped blocks do not count. Micro-averaged precision/recall. Generated TypeScript executes emitted expressions and control flow, without the IR interpreter. No speed claims.',
  summary,
  programs: results,
  mutations: changes,
  roundtrips,
};
const stringify = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
await artifact('generated/manifest.json', stringify(manifest));
await artifact('benchmark-results.json', stringify(report));
await artifact('benchmark-change-results.json', stringify(changes));
await artifact('benchmark-roundtrip-results.json', stringify(roundtrips));
await artifact('public/results/benchmark-results.json', stringify(report));
const md = `# Semantic Studio basic programming benchmark\n\nGenerated by \`npm run benchmark\`. Deterministic fixtures; no model API.\n\n| Measure | Result |\n|---|---:|\n| Tasks compiled | ${summary.compiled}/${summary.tasks} |\n| Semantic correctness | ${summary.semantic_passed}/${summary.test_cases} |\n| Reference correctness | ${summary.reference_passed}/${summary.test_cases} |\n| Output equivalence | ${summary.output_equivalent}/${summary.test_cases} |\n| Runtime ↔ generated code | ${summary.generated_equivalent}/${summary.test_cases} |\n| Projection round trip | ${summary.roundtrip_passed}/${summary.tasks} |\n| Injected regressions detected | ${summary.mutations_detected}/${summary.tasks} |\n| Compilation failures | ${summary.compilation_failures} |\n| Type validation failures | ${summary.type_validation_failures} |\n| Blast-radius precision (micro) | ${summary.blast_radius.precision.toFixed(4)} |\n| Blast-radius recall (micro) | ${summary.blast_radius.recall.toFixed(4)} |\n\n## Structure\n\n| Task | Blocks | Edges | Constraints | Tests | Generated LOC | Reference LOC | Depth |\n|---|---:|---:|---:|---:|---:|---:|---:|\n${results.map((r) => `| ${r.task} | ${Object.values(r.metrics).join(' | ')} |`).join('\n')}\n\n## Change experiment\n\n| Task | Detected | Predicted | Touched | Failing | Precision | Recall |\n|---|---|---:|---:|---:|---:|---:|\n${changes.map((c) => `| ${c.task} | ${c.mutation_detected} | ${c.affected_tests_predicted} | ${c.affected_tests_actual} | ${c.regressions} | ${c.precision.toFixed(3)} | ${c.recall.toFixed(3)} |`).join('\n')}\n\n${report.methodology}\n\nThese rule-oriented toy programs establish correctness only on the supplied fixtures. They do not establish general-purpose completeness, usability at scale, or human competence.\n`;
await artifact('benchmark-results.md', md);
console.log(md);
if (
  all.some(
    (t) =>
      !t.semantic_passed || !t.reference_passed || !t.output_equivalent || !t.generated_equivalent,
  ) ||
  summary.roundtrip_passed !== names.length ||
  summary.mutations_detected !== names.length
)
  throw new Error('Benchmark regression');
console.log(verify ? 'All committed artifacts verified.' : 'Benchmark artifacts regenerated.');
