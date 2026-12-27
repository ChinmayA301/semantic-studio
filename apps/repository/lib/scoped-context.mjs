import { decisionContext } from "./decisions.mjs";
import { linked, results } from "../public/decision-model.js";
export function scoped(run, paths) {
  const g = run.graph;
  if (!g) return {};
  const ids = linked(g, paths);
  if (!ids.length) throw Error("No decision covers the selected files.");
  const context = decisionContext(run);
  // Earlier predicates can preempt an owned decision. Preserve the full ordered
  // rules and approved constraints. Scope file mappings and ordinary examples.
  const cases = results(g),
    related = new Set(ids);
  const checks = g.checks.filter((c, i) => {
    const x = cases[i];
    return (
      !x.passed ||
      related.has(x.node) ||
      g.app.rules.some(
        (r, j) => related.has(g.nodes[j].id) && r.result === c.expected,
      )
    );
  });
  return {
    ownedDecisions: ids,
    decision: {
      ...context,
      app: g.app,
      nodes: g.nodes.map((x) => ({
        id: x.id,
        paths: x.paths.filter((p) => paths.includes(p)),
      })),
      checks,
    },
    browserRules: (run.protection?.approved?.browser || [])
      .filter((b) => ids.includes(b.node))
      .map(({ node, from, to, family }) => ({
        node,
        from,
        to,
        family,
        requirement:
          "Refresh or clear outdated results when the context changes.",
      })),
  };
}
export function contextPreview(run, role) {
  const paths = run.agents[role].paths;
  const result = scoped(run, paths);
  return {
    role,
    paths,
    decisions: result.ownedDecisions,
    checks: result.decision?.checks.length,
    total: run.graph?.checks.length,
    bytes: Buffer.byteLength(JSON.stringify(result)),
  };
}
