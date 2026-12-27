import test from "node:test";
import assert from "node:assert/strict";
import { require as load } from "tsx/cjs/api";
import { crossCheck } from "../lib/semantic-bridge.mjs";
import { proposedContract, workerContract } from "../public/assurance.js";

const { fromText } = load("../../../src/core/projections.ts", import.meta.url);
const { compile } = load("../../../src/compiler/compile.ts", import.meta.url);
const { execute } = load("../../../src/runtime/execute.ts", import.meta.url);

function graph() {
  return {
    app: {
      title: "Worker",
      rules: [
        {
          field: "idleSeconds",
          op: ">=",
          value: 180,
          result: "Inspect stalled worker",
        },
        { field: "attempts", op: ">=", value: 3, result: "Review retry limit" },
      ],
      fallback: "Continue monitoring",
    },
    checks: workerContract().checks,
  };
}

test("the exported Studio V1 source recompiles and enforces units' bounds, integer counts, ownership, priority and output", () => {
  const r = crossCheck(graph(), workerContract());
  assert.deepEqual(r.failures, []);
  assert.equal(r.samples, 35);
  assert.equal(r.constraints, 6);
  assert.equal(r.boundWitnesses, 1);
  const program = fromText(r.source),
    ir = compile(program);
  assert.equal(r.irHash, ir.hash);
  const bound = program.evaluations.find((x) => x.input.bound).input;
  assert.equal(execute(ir, bound).output.result, "Review retry limit");
  assert.equal(
    execute(ir, { ...bound, field1: 180 }).output.result,
    "Inspect stalled worker",
  );
  assert.match(execute(ir, { ...bound, field1: -1 }).error, /domain_field1/);
  assert.match(execute(ir, { ...bound, field2: 3.5 }).error, /domain_field2/);
  assert.match(
    execute(ir, { ...bound, link1Owner: "j-2" }).error,
    /identity_link1/,
  );
  assert.match(
    execute(ir, { ...bound, link1Count: 2 }).error,
    /identity_link1/,
  );
  assert.match(execute(ir, { ...bound, field2: "4" }).error, /Number/);
  program.blocks.find((b) => b.id === "policy").config.rules.reverse();
  assert.throws(() => compile(program));
});

test("typed postconditions independently catch missed equality and rule order changes", () => {
  const g = graph(),
    c = workerContract();
  g.app.rules[1].op = "==";
  assert.deepEqual(crossCheck(g, proposedContract(g)).failures, []);
  const dirty = crossCheck(g, c);
  assert.match(dirty.failures[0], /"attempts":4.*property_2/);
  assert.match(dirty.failures[1], /4 of 35/);
  g.app.rules[1].op = ">=";
  g.app.rules.reverse();
  assert.match(crossCheck(g, c).failures[0], /property_1/);
  g.checks.pop();
  assert.match(crossCheck(g, c).failures[0], /removed or rewritten/);
});

test("non-identifier port names, quotes, exponent thresholds and boolean predicates are emitted as safe data", () => {
  const field = "text(x) > 0 || process.exit()";
  const result = 'quoted "value" THEN THEN variant\nEND\nMODEL bogus\u2028';
  const g = {
    app: {
      title: "Check",
      rules: [
        { field, op: "<=", value: -1e-7, result },
        { field: "a flag", op: "==", value: true, result: "Review" },
      ],
      fallback: "OK",
    },
    checks: [
      { input: { [field]: -1e-7, "a flag": true }, expected: result },
      { input: { [field]: 0, "a flag": true }, expected: "Review" },
      { input: { [field]: 0, "a flag": false }, expected: "OK" },
    ],
  };
  const c = proposedContract(g);
  c.properties = [
    {
      name: "Check first",
      when: [{ field, op: "<=", value: -1e-7 }],
      expected: result,
    },
  ];
  c.fields[field].min = -1e25;
  c.fields[field].max = 1e25;
  const r = crossCheck(g, c);
  assert.deepEqual(r.failures, []);
  assert.equal(r.constraints, 2);
  assert(!fromText(r.source).blocks.some((b) => b.kind === "model"));
  assert.match(r.source, /WHEN field1 <= -0.0000001/);
  g.app.rules[0].op = "== 1 ||";
  const invalid = crossCheck(g, c);
  assert.equal(invalid.source, "");
  assert(invalid.failures.length);
});
