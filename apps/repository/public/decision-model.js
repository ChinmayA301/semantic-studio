import { validate, run } from "./engine.js";
export function evaluate(graph, input) {
  const out = run(graph.app, input);
  const match = out.trace.find((step) => step.hit);
  return {
    ...out,
    node: graph.nodes[match?.index ?? graph.app.rules.length].id,
  };
}
export function results(graph) {
  return graph.checks.map((c) => {
    try {
      const v = evaluate(graph, c.input);
      return { ...v, passed: v.result === c.expected };
    } catch (error) {
      return { passed: false, error: error.message, trace: [] };
    }
  });
}
export function linked(graph, paths) {
  return (
    graph?.nodes
      .filter((n) => n.paths.some((p) => paths.includes(p)))
      .map((n) => n.id) ?? []
  );
}
export function casesFor(app) {
  const fields = validate(app);
  const seed = Object.fromEntries(
    fields.map(([k, type]) => [k, type === "boolean" ? false : 0]),
  );
  const candidates = [seed];
  for (const r of app.rules) {
    for (const v of typeof r.value === "boolean"
      ? [true, false]
      : [r.value, r.value + 1, r.value - 1]) {
      if (typeof v === "boolean" || Number.isFinite(v))
        candidates.push({ ...seed, [r.field]: v });
    }
  }
  const unique = new Map();
  for (const input of candidates) {
    const out = run(app, input);
    const key = out.trace.find((s) => s.hit)?.index ?? "default";
    if (!unique.has(key)) unique.set(key, { input, expected: out.result });
  }
  return [...unique.values()];
}
export function starter() {
  return {
    app: {
      title: "Count changed metrics",
      rules: [
        { field: "change", op: ">", value: 0, result: "Changed" },
        { field: "change", op: "<", value: 0, result: "Changed" },
      ],
      fallback: "Unchanged",
    },
    checks: [
      { input: { change: 0 }, expected: "Unchanged" },
      { input: { change: 1 }, expected: "Changed" },
      { input: { change: -1 }, expected: "Changed" },
    ],
  };
}

// Always evaluate the saved inputs, even when a draft removes or rewrites its checks.
export function impactPreview(saved, draft) {
  const before = results(saved);
  const after = results({ ...draft, checks: saved.checks });
  const changes = [];
  const same = (left, right) =>
    Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(
      ([key, value]) => Object.hasOwn(right, key) && right[key] === value,
    );
  const remaining = draft.checks.slice();
  saved.checks.forEach(({ input, expected }, i) => {
    const match = remaining.findIndex(
      (c) => same(input, c.input) && expected === c.expected,
    );
    if (match >= 0) remaining.splice(match, 1);
    const a = before[i],
      b = after[i];
    if (
      a.node !== b.node ||
      a.result !== b.result ||
      a.error !== b.error ||
      match < 0
    ) {
      changes.push({
        input,
        before: a,
        after: b,
        expected,
        unpinned: match < 0,
      });
    }
  });
  return { total: before.length, changes, added: remaining.length };
}
