import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import Ajv from 'ajv';
import traceSchema from '../schema/trace.schema.json';
import type { Program } from '../src/core/types';
import { validate } from '../src/compiler/validate';
import { compile } from '../src/compiler/compile';
import { generate } from '../src/compiler/generate';
import { execute } from '../src/runtime/execute';
import { fromText, toText } from '../src/core/projections';
import { impact, revise, runEvaluations, semanticDiff } from '../src/core/analysis';
import { evaluate, parseExpression } from '../src/core/expression';
import { stable } from '../src/core/stable';
const load = (name = 'fizzbuzz'): Program =>
  JSON.parse(readFileSync(`benchmarks/basic-programming/${name}/semantic-program.json`, 'utf8'));
const demo = (): Program => JSON.parse(readFileSync('demos/support-refund.json', 'utf8'));
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const traceCheck = new Ajv({ strict: false }).compile(traceSchema);
test('all shared fixtures execute through validated immutable IR', () => {
  for (const id of [
    'fizzbuzz',
    'shipping_price',
    'access_control',
    'order_validation',
    'refund_eligibility',
  ]) {
    const p = load(id),
      ir = compile(p);
    assert.ok(Object.isFrozen(ir.steps[0].operation));
    assert.ok(
      runEvaluations(p).every((t) => t.passed),
      id,
    );
    for (const t of p.evaluations) {
      const trace = execute(ir, t.input, () => 0);
      assert.ok(traceCheck(trace), JSON.stringify(traceCheck.errors));
    }
  }
});
test('demo preserves historical failure and repairs exactly two regressions', () => {
  const before = demo();
  assert.equal(runEvaluations(before).filter((t) => t.passed).length, 10);
  const candidate = structuredClone(before),
    b = candidate.blocks.find((b) => b.id === 'refund_decision')!;
  assert.equal(b.kind, 'decision');
  if (b.kind === 'decision') b.config.rules[2].when = 'variance <= 0.02';
  const after = revise(before, candidate);
  assert.equal(runEvaluations(after).filter((t) => t.passed).length, 12);
  assert.equal(runEvaluations(before).filter((t) => t.passed).length, 10);
  assert.equal(after.version, 2);
  assert.equal(after.blocks.find((b) => b.id === 'refund_decision')!.version, 2);
  assert.equal(after.blocks[0].version, 1);
  assert.equal(semanticDiff(before, after)[0].blockId, 'refund_decision');
  assert.equal(impact(before, 'refund_decision').tests.length, 12);
  const historical = execute(compile(before), before.evaluations[3].input, () => 0);
  assert.equal(historical.output.final_route, 'auto_refund');
  assert.deepEqual(historical.output.receipt, {
    effect: 'issue_refund',
    status: 'simulated',
    amount: 103,
  });
  assert.ok(historical.events.some((e) => e.blockId === 'human_review' && e.status === 'skipped'));
  assert.equal(
    historical.events.find((e) => e.blockId === 'refund_decision')!.provenance.variance,
    'calculate_variance.variance',
  );
});
test('Money → Boolean rejected before execution', () => {
  const p = load();
  p.blocks[0].outputs.number = { type: 'Money' };
  p.blocks[1].inputs.n = { type: 'Boolean' };
  assert.match(validate(p).join('\n'), /Money → Boolean/);
  assert.throws(() => compile(p), /incompatible/);
});
test('Money → Text rejected, including bindings', () => {
  const p = load();
  p.inputs.n = { type: 'Money' };
  assert.match(validate(p).join('\n'), /incompatible/);
});
test('missing input is a clear structured runtime failure', () => {
  const t = execute(compile(load()), {}, () => 0);
  assert.equal(t.status, 'failed');
  assert.match(t.error!, /input.n.*missing input/);
  assert.deepEqual(t.events, []);
  assert.ok(traceCheck(t));
});
test('cyclic and dangling graphs are rejected', () => {
  const p = load();
  p.edges.push({
    id: 'back',
    from: { block: 'fizzbuzz', output: 'result' },
    to: { block: 'normalize_number', input: 'n' },
  });
  assert.match(validate(p).join('\n'), /Cyclic graph/);
  p.edges[1].from.block = 'missing';
  assert.match(validate(p).join('\n'), /missing block or port/);
});
test('unknown block types and extra fields are rejected', () => {
  const p: any = load();
  p.blocks[0].kind = 'javascript';
  assert.ok(validate(p).length);
  p.blocks[0].kind = 'function';
  p.blocks[0].source = 'console.log(1)';
  assert.ok(validate(p).length);
});
test('invalid and arbitrary expressions are rejected before execution', () => {
  for (const expression of [
    'n +',
    'process.exit()',
    'eval("1")',
    'constructor',
    'n[0]',
    'n = 7',
    'unknown + 2',
    'text(n, n)',
  ]) {
    const p = load(),
      b = p.blocks[0];
    if (b.kind === 'function') b.config.expressions.number = expression;
    assert.ok(validate(p).length, expression);
    assert.throws(() => compile(p));
  }
});
test('parser implements precedence, short circuiting, escaping and guarded division', () => {
  assert.equal(evaluate(parseExpression('2 + 3 * 4'), {}), 14);
  assert.equal(evaluate(parseExpression('false && 1 / 0 > 2'), {}), false);
  assert.equal(evaluate(parseExpression('n > 0 ? 10 / n : 0'), { n: 0 }), 0);
  assert.equal(evaluate(parseExpression('"quoted \\"x\\""'), {}), 'quoted "x"');
  assert.throws(() => evaluate(parseExpression('1 / 0'), {}), /Non-finite/);
});
test('constraint failure appears in trace and prevents simulated effect', () => {
  const p = demo(),
    c = p.blocks.find((b) => b.kind === 'constraint')!;
  if (c.kind === 'constraint') c.config.predicate = 'amount <= 50';
  const trace = execute(compile(p), p.evaluations[0].input, () => 0);
  assert.equal(trace.status, 'failed');
  assert.match(trace.error!, /Constraint refund_limit/);
  assert.equal(trace.events.find((e) => e.blockId === 'refund_limit')!.status, 'failed');
  assert.equal(trace.events.find((e) => e.blockId === 'issue_refund')!.status, 'failed');
  assert.deepEqual(trace.events.find((e) => e.blockId === 'issue_refund')!.output, {});
  assert.ok(traceCheck(trace));
});
test('structured model output validated against its enum and effects always simulated', () => {
  const p = demo();
  const t = execute(compile(p), p.evaluations[8].input, () => 0);
  assert.equal(t.output.category, 'unknown');
  assert.deepEqual(t.output.receipt, { effect: 'clarify_request', status: 'simulated' });
  const model = p.blocks.find((b) => b.kind === 'model')!;
  if (model.kind === 'model') model.config.fallback = 'invented';
  assert.match(validate(p).join('\n'), /not in output contract/);
});
test('nested object/list contracts reject malformed structured inputs', () => {
  const p = load('order_validation');
  const t = execute(
    compile(p),
    { items: [{ sku: 7, quantity: 1 }], address: 'A', payment_confirmed: true },
    () => 0,
  );
  assert.equal(t.status, 'failed');
  assert.match(t.error!, /items\[0\].sku.*Text/);
});
test('text and visual edits round-trip all program metadata and block semantics', () => {
  for (const p of [load(), demo()]) {
    assert.equal(stable(fromText(toText(p))), stable(p));
    const q = structuredClone(p);
    q.blocks[0].intent = 'New intent with "quoted" words\nand a second line.';
    q.blocks[0].position = { x: 29, y: 92 };
    const revised = revise(p, q);
    assert.equal(stable(fromText(toText(revised))), stable(revised));
  }
  assert.throws(() => fromText('PROGRAM x\nNONSENSE y'), /Line 2/);
});
test('compiled IR is independent from later AST mutations and repeatable', () => {
  const p = load(),
    ir = compile(p),
    hash = ir.hash;
  p.blocks[0].intent = 'changed';
  assert.equal(ir.hash, hash);
  assert.deepEqual(
    execute(ir, { n: 15 }, () => 0),
    execute(ir, { n: 15 }, () => 0),
  );
  assert.throws(() => {
    ir.steps.push(ir.steps[0]);
  }, TypeError);
});
test('generated implementation tampering produces SHA-256 mismatch', () => {
  const manifest = JSON.parse(readFileSync('generated/manifest.json', 'utf8'));
  for (const [file, expected] of Object.entries(manifest)) {
    const source = readFileSync(file, 'utf8');
    assert.equal(sha(source), expected);
    assert.notEqual(sha(source + '\n// modified externally'), expected);
  }
});
test('generated runtime handles mock MODEL, constraints, guards and simulated EFFECT', async () => {
  const p = demo(),
    file = 'generated/test_support_refund.ts';
  writeFileSync(file, generate(compile(p)));
  try {
    const { run } = await import(pathToFileURL(path.resolve(file)).href);
    for (const c of p.evaluations)
      assert.deepEqual(run(c.input), execute(compile(p), c.input, () => 0).output);
  } finally {
    rmSync(file);
  }
});
test('failure route is compiled, ordered, and executable without ordinary data edges', async () => {
  const p = load();
  p.blocks = p.blocks.slice(0, 1);
  const b = p.blocks[0];
  if (b.kind === 'function') b.config.expressions.number = '1 / 0';
  b.failure = { route_to: 'fallback' };
  const fallback = structuredClone(b);
  fallback.id = 'fallback';
  delete fallback.failure;
  if (fallback.kind === 'function') fallback.config.expressions.number = 'n';
  p.blocks.push(fallback);
  p.edges = [];
  p.outputs = {
    result: [
      { block: b.id, output: 'number' },
      { block: 'fallback', output: 'number' },
    ],
  };
  p.evaluations = [];
  const ir = compile(p),
    t = execute(ir, { n: 8 }, () => 0);
  assert.equal(t.status, 'completed');
  assert.deepEqual(t.output, { result: 8 });
  assert.match(t.events[0].reason, /routed to fallback/);
  const file = 'generated/test_failure_route.ts';
  writeFileSync(file, generate(ir));
  try {
    const { run } = await import(pathToFileURL(path.resolve(file)).href);
    assert.deepEqual(run({ n: 8 }), t.output);
  } finally {
    rmSync(file);
  }
});
test('static blast radius reports conservative path overestimation', () => {
  const p = load('shipping_price'),
    predicted = impact(p, 'heavy_parcel').tests;
  const touched = runEvaluations(p).filter((t) =>
    t.trace.events.some((e) => e.blockId === 'heavy_parcel' && e.status === 'executed'),
  );
  assert.equal(predicted.length, 10);
  assert.equal(touched.length, 3);
});
test('multiple writers, duplicate IDs, invalid enum and non-boolean decisions rejected', () => {
  const p = load();
  p.edges.push({ ...p.edges[0], id: 'duplicate' });
  assert.match(validate(p).join('\n'), /Multiple writers/);
  p.edges.pop();
  p.blocks[1].id = p.blocks[0].id;
  assert.match(validate(p).join('\n'), /IDs must be unique/);
  const q = load();
  if (q.blocks[1].kind === 'decision') q.blocks[1].config.rules[0].when = 'n + 1';
  assert.match(validate(q).join('\n'), /expected Boolean/);
});
test('omitted nullable expected amount routes to review; required inputs still fail', () => {
  const p = demo(),
    input = { ...p.evaluations[0].input };
  delete input.expected_amount;
  const trace = execute(compile(p), input, () => 0);
  assert.equal(trace.status, 'completed');
  assert.equal(trace.output.final_route, 'human_review');
  assert.equal(trace.input.expected_amount, null);
  assert.equal(trace.outputOrigins.final_route, 'refund_decision.route');
});
test('constraints can own positive and negative assertion examples', () => {
  const p = demo(),
    c = p.blocks.find((b) => b.kind === 'constraint')!;
  c.examples = [
    { id: 'safe', name: 'Safe amount', input: { amount: 50 }, expect: { passed: true } },
    { id: 'unsafe', name: 'Unsafe amount', input: { amount: 600 }, expect: { passed: false } },
  ];
  const results = runEvaluations(p).filter((t) => t.block === c.id);
  assert.equal(results.length, 2);
  assert.ok(results.every((t) => t.passed));
});
