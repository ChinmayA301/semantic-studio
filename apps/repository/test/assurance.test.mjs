import test from "node:test";
import assert from "node:assert/strict";
import {
  assess,
  domainErrors,
  probes,
  proposedContract,
  validateContract,
  workerContract,
} from "../public/assurance.js";
import { results } from "../public/decision-model.js";

function worker() {
  const idle = "Inspect stalled worker",
    retry = "Review retry limit",
    ok = "Continue monitoring";
  return {
    app: {
      title: "When should a developer step in?",
      rules: [
        { field: "idleSeconds", op: ">=", value: 180, result: idle },
        { field: "attempts", op: ">=", value: 3, result: retry },
      ],
      fallback: ok,
    },
    nodes: [{ id: "D1" }, { id: "D2" }, { id: "D3" }],
    checks: [
      [0, 1, ok],
      [179, 2, ok],
      [180, 1, idle],
      [60, 3, retry],
      [190, 3, idle],
    ].map(([idleSeconds, attempts, expected]) => ({
      input: { idleSeconds, attempts },
      expected,
    })),
  };
}

test("the five saved examples pass a bad equality edit, the independent properties catch it", () => {
  const g = worker(),
    c = workerContract(),
    original = structuredClone(g);
  const pins = proposedContract(g);
  assert.deepEqual(assess(g, pins).survivors, ["Rule 2 · attempts == 3"]);
  const clean = assess(g, c);
  assert.deepEqual(clean.failures, []);
  assert.equal(clean.killed, 9);
  assert.equal(clean.mutants, 9);
  assert.equal(clean.samples, 35);
  assert.equal(clean.uncovered, 0);
  assert.equal(clean.boundWitnesses, 1);
  assert.deepEqual(g, original);
  assert.deepEqual(c, workerContract());

  g.app.rules[1].op = "==";
  assert(results(g).every((x) => x.passed));
  assert.deepEqual(assess(g, pins).failures, []);
  const dirty = assess(g, c);
  assert.equal(dirty.findings.length, 4);
  assert.equal(dirty.mutants, 0);
  assert.deepEqual(dirty.findings[0], {
    input: { idleSeconds: 60, attempts: 4 },
    expected: "Review retry limit",
    actual: "Continue monitoring",
    reason: c.properties[1].name,
  });
  assert.deepEqual(dirty, assess(g, c));
});

test("boundary samples still expose off-by-one and priority mistakes without a pinned collision", () => {
  const g = worker(),
    c = workerContract();
  g.checks.pop();
  c.checks.pop();
  g.app.rules.reverse();
  assert(results(g).every((x) => x.passed));
  assert(
    assess(g, c).findings.some(
      (x) => x.input.idleSeconds === 180 && x.input.attempts === 3,
    ),
  );
  g.app.rules.reverse();
  g.app.rules[0].op = ">";
  assert(assess(g, c).findings.some((x) => x.input.idleSeconds === 180));
  g.app.rules[0].op = ">=";
  g.app.rules[1].value = 2;
  assert(
    assess(g, c).findings.some(
      (x) => x.input.idleSeconds === 179 && x.input.attempts === 2,
    ),
  );
});

test("saved checks can move but cannot disappear, change expectations or smuggle extra inputs", () => {
  const g = worker(),
    c = workerContract();
  g.checks.reverse();
  g.checks[0].input = { attempts: 3, idleSeconds: 190 };
  assert.deepEqual(assess(g, c).failures, []);
  g.checks[0].input.stale = true;
  assert.match(assess(g, c).failures[0], /removed or rewritten/);
  delete g.checks[0].input.stale;
  g.checks[0].expected = "Review retry limit";
  assert.throws(() => validateContract(c, g), /removed or rewritten/);
  g.checks.shift();
  assert.match(assess(g, c).failures[0], /removed or rewritten/);
});

test("domain values, owner identity, declared links and cardinality are checked independently", () => {
  const g = worker(),
    c = workerContract();
  const { input, bindings } = c.witnesses[0];
  assert.deepEqual(domainErrors(c, input, bindings), []);
  assert.deepEqual(domainErrors(c, { ...input, status: "OK" }), []);
  for (const v of [undefined, -1, 1.5, "2", null, Infinity, 2 ** 54])
    assert.match(domainErrors(c, { ...input, attempts: v })[0], /attempts/);
  g.checks.push({
    input: { idleSeconds: 0.5, attempts: 1 },
    expected: "Continue monitoring",
  });
  assert.match(assess(g, c).failures[0], /idleSeconds/);
  bindings.owners.attempts = "j-2";
  assert.match(domainErrors(c, input, bindings)[0], /not linked/);
  assert.throws(() => validateContract(c, g), /not linked/);
  bindings.links.activeJob.push(["w-1", "j-2"]);
  assert.match(domainErrors(c, input, bindings)[0], /exactly one/);
  c.relationships[0].cardinality = "many";
  assert.deepEqual(domainErrors(c, input, bindings), []);
  bindings.links.activeJob = [];
  assert.match(domainErrors(c, input, bindings)[0], /at least one/);
  delete c.witnesses[0].bindings;
  assert.throws(() => validateContract(c, g), /bound witness/);
});

test("contracts reject contradictory, unreachable, unknown or unbounded claims", () => {
  for (const edit of [
    (c) => (c.checks = []),
    (c) => (c.fields.attempts.min = 5),
    (c) => (c.fields.attempts.unit = ""),
    (c) => (c.fields.idleSeconds.type = "boolean"),
    (c) => (c.fields.idleSeconds.max = -1),
    (c) => (c.properties[0].expected = "Ignore"),
    (c) => (c.properties[0].when[0].field = "bogus"),
    (c) => (c.properties[0].when[0].op = "eval"),
    (c) =>
      c.properties[0].when.push({ field: "idleSeconds", op: "<", value: 0 }),
    (c) => (c.properties = []),
    (c) => c.entities.push("__proto__"),
    (c) => (c.relationships[0].cardinality = "none"),
    (c) => (c.properties = Array(21).fill(c.properties[0])),
    (c) => (c.source = "x".repeat(48000)),
  ]) {
    const c = workerContract();
    edit(c);
    assert.throws(() => validateContract(c, worker()));
    assert(assess(worker(), c).failures.length);
  }
  assert(assess({ app: {} }, workerContract()).failures.length);
  assert(assess(worker(), null).failures.length);
});

test("non-demo boolean and numeric graph accepts explicit domain predicates, bounds, and deterministic probe limits", () => {
  const rules = Array.from({ length: 9 }, (_, i) => ({
    field: "f" + i,
    op: ">",
    value: i,
    result: "yes",
  }));
  rules.unshift({ field: "flag", op: "==", value: true, result: "yes" });
  const input = Object.fromEntries(rules.map((r) => [r.field, r.value]));
  const g = {
    app: { title: "Flags", rules, fallback: "no" },
    checks: [{ input, expected: "yes" }],
  };
  const c = proposedContract(g);
  c.fields.f0.min = -100;
  c.fields.f0.max = 100;
  c.properties.push({
    name: "Flag wins",
    when: [{ field: "flag", op: "==", value: true }],
    expected: "yes",
  });
  assert.deepEqual(validateContract(c, g), c);
  const cases = probes(g, c);
  const report = assess(g, c);
  assert.deepEqual(report.failures, []);
  assert(report.killed > 0 && report.survivors.length);
  assert.equal(report.samples, cases.length);
  assert.equal(report.samples + report.uncovered, 256);
  assert.deepEqual(cases, probes(g, c));
  assert(cases.some((x) => x.input.f0 === 100));
  assert(cases.some((x) => x.input.f0 === -100));
  g.app.rules[0].value = false;
  assert(assess(g, c).findings.length);
  assert.equal(c.checks[0].input.flag, true);
});
