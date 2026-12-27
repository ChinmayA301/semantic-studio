import { workflowIssues } from "../src/workspace/schema.ts";
import { parseExpression, evaluate } from "../src/core/expression.ts";
import { projection } from "../apps/repository/lib/workflow-link.mjs";
import { revision } from "../apps/repository/lib/decisions.mjs";
import {
  starter,
  casesFor,
  evaluate as decide,
} from "../apps/repository/public/decision-model.js";
import assert from "node:assert/strict";
let checked = 0;
for (const app of [
  starter().app,
  {
    title: "Review",
    rules: [
      { field: "Is restricted", op: "==", value: true, result: "Hold" },
      { field: "score", op: ">=", value: 0.55, result: "Review" },
    ],
    fallback: "Allow",
  },
  {
    title: "Threshold",
    rules: [{ field: "probability", op: "<", value: 1e-7, result: "small" }],
    fallback: "normal",
  },
]) {
  const checks = casesFor(app);
  const graph = revision(
    {
      app,
      nodes: [...app.rules, null].map((_, i) => ({
        id: "D" + (i + 1),
        paths: ["a.py"],
      })),
      checks,
    },
    ["a.py"],
    null,
    "test",
  );
  const { workflow: w } = projection(graph, "fixture");
  assert.deepEqual(workflowIssues(w), []);
  const { result, decision } = w.steps[0].config.expressions;
  for (const { input, expected } of checks) {
    const values = Object.fromEntries(
      Object.entries(w.inputSchema.properties).map(([k, v]) => [
        k,
        input[v.title],
      ]),
    );
    assert.equal(evaluate(parseExpression(result), values), expected);
    assert.equal(
      evaluate(parseExpression(decision), values),
      decide(graph, input).node,
    );
    checked++;
  }
}
console.log(
  "Original Studio schema and expression runner matched " +
    checked +
    " examples across three decision graphs.",
);
