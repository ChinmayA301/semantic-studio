// Fixed imports from the installed Studio source tree only. No checkout modules,
// user-supplied expressions, effect handlers or model providers are loaded.
import { createRequire } from "node:module";
import { probes, validateContract } from "../public/assurance.js";
import { run } from "../public/engine.js";

let studio;
function compiler() {
  if (studio) return studio;
  const { require: load } = createRequire(import.meta.url)("tsx/cjs/api");
  const { toText, fromText } = load(
    "../../../src/core/projections.ts",
    import.meta.url,
  );
  const { compile } = load("../../../src/compiler/compile.ts", import.meta.url);
  const { execute } = load("../../../src/runtime/execute.ts", import.meta.url);
  return (studio = { toText, fromText, compile, execute });
}

// V1 has decimal numbers only. Expand exponents, retaining round-trip digits.
function literal(v) {
  if (typeof v === "string")
    return JSON.stringify(v)
      .replaceAll("THEN", "\\u0054HEN")
      .replaceAll("\u2028", "\\u2028")
      .replaceAll("\u2029", "\\u2029");
  if (typeof v !== "number" || !String(v).includes("e")) return String(v);
  const [m, e] = String(Math.abs(v)).split("e");
  const digits = m.replace(".", ""),
    cut = 1 + Number(e);
  return (
    (v < 0 ? "-" : "") +
    (cut <= 0
      ? "0." + "0".repeat(-cut) + digits
      : cut >= digits.length
        ? digits.padEnd(cut, "0")
        : digits.slice(0, cut) + "." + digits.slice(cut))
  );
}

const text = { type: "Text" },
  number = { type: "Number" },
  bool = { type: "Boolean" };
function block(id, kind, intent, inputs, outputs, bindings, config) {
  return {
    id,
    kind,
    intent,
    name: id,
    version: 1,
    group: "Contract",
    inputs,
    outputs,
    bindings,
    constraints: [],
    examples: [],
    evaluations: [],
    config,
  };
}

function programFor(graph, c, cases) {
  const fields = Object.entries(c.fields);
  const aliases = new Map(fields.map(([key], i) => [key, "field" + (i + 1)]));
  const port = (field) => aliases.get(field);
  const condition = (r) => port(r.field) + " " + r.op + " " + literal(r.value);
  const inputs = Object.fromEntries(
    fields.map(([name, f]) => [
      port(name),
      f.type === "boolean" ? bool : number,
    ]),
  );
  const descriptions = fields.map(
    ([name, f]) =>
      port(name) + " = " + f.entity + "." + name + " (" + f.unit + ")",
  );
  // Expose evidence as explicit ports. Anonymous numeric probes skip identity
  // assertions. Only declared witnesses supply these additional observations.
  if (c.relationships.length) inputs.bound = bool;
  const relations = c.relationships.map((r, i) => {
    const id = "link" + (i + 1);
    inputs[id + "Count"] = number;
    inputs[id + "Owner"] = inputs[id + "Target"] = text;
    descriptions.push(
      id +
        " = " +
        r.from +
        "." +
        r.name +
        " → " +
        r.to +
        " (" +
        r.cardinality +
        ")",
    );
    return { ...r, id };
  });
  const bindings = Object.fromEntries(Object.keys(inputs).map((k) => [k, k]));
  const choose = block(
    "policy",
    "decision",
    descriptions.join(", "),
    inputs,
    { result: text },
    bindings,
    {
      output: "result",
      rules: [
        ...graph.app.rules.map((r) => ({
          when: condition(r),
          value: literal(r.result),
        })),
        { value: literal(graph.app.fallback) },
      ],
    },
  );
  const check = block(
    "verify",
    "function",
    "Validate the chosen result against independent properties.",
    { ...inputs, actual: text },
    { result: text },
    bindings,
    { expressions: { result: "actual" } },
  );
  const program = {
    id: "repository_policy",
    schemaVersion: "1.0",
    version: 1,
    name: graph.app.title,
    description: c.source,
    inputs,
    blocks: [choose, check],
    edges: [
      {
        id: "decision_output",
        from: { block: "policy", output: "result" },
        to: { block: "verify", input: "actual" },
      },
    ],
    constraints: [],
    outputs: { result: [{ block: "verify", output: "result" }] },
    evaluations: [],
  };
  function guard(target, id, message, predicate) {
    const config = { predicate, message, appliesTo: [target.id] };
    program.blocks.push(
      block(id, "constraint", message, target.inputs, {}, {}, config),
    );
    target.constraints.push(id);
    program.constraints.push(id);
  }
  for (const [name, f] of fields) {
    const id = port(name),
      clauses = [];
    if (f.type === "integer")
      clauses.push(id + " % 1 == 0", "abs(" + id + ") <= 9007199254740991");
    if (f.min !== undefined) clauses.push(id + " >= " + literal(f.min));
    if (f.max !== undefined) clauses.push(id + " <= " + literal(f.max));
    if (clauses.length)
      guard(
        choose,
        "domain_" + id,
        "Check " + f.entity + "." + name + " in " + f.unit,
        clauses.join(" && "),
      );
  }
  for (const { id, cardinality, name } of relations) {
    guard(
      choose,
      "identity_" + id,
      "Verify " + name + " ownership and cardinality",
      "!bound || (" +
        id +
        "Count " +
        (cardinality === "one" ? "==" : ">=") +
        " 1 && " +
        id +
        "Owner == " +
        id +
        "Target)",
    );
  }
  for (const [i, p] of c.properties.entries()) {
    guard(
      check,
      "property_" + (i + 1),
      p.name,
      "!(" +
        p.when.map(condition).join(" && ") +
        ") || actual == " +
        literal(p.expected),
    );
  }

  const owningField = (entity) =>
    fields.find(([, f]) => f.entity === entity)[0];
  for (const { input, expected, reason } of cases) {
    const witnesses = c.witnesses.filter(
      (w) =>
        w.bindings &&
        fields.every(([field]) => input[field] === w.input[field]),
    );
    for (const w of witnesses.length ? witnesses : [null]) {
      const evidence = w?.bindings;
      const values = Object.fromEntries(
        fields.map(([key]) => [port(key), input[key]]),
      );
      if (relations.length) values.bound = !!evidence;
      for (const { id, from, to, name } of relations) {
        const owner = evidence?.owners[owningField(to)] ?? "";
        const links =
          evidence?.links[name].filter(
            ([source]) => source === evidence.owners[owningField(from)],
          ) ?? [];
        values[id + "Count"] = links.length;
        values[id + "Owner"] = owner;
        values[id + "Target"] =
          links.find(([, target]) => target === owner)?.[1] ?? "";
      }
      program.evaluations.push({
        id: "case_" + (program.evaluations.length + 1),
        name: reason,
        input: values,
        expect: { result: expected },
      });
    }
  }
  return { program, aliases };
}

export function crossCheck(graph, contract) {
  const report = {
    failures: [],
    samples: 0,
    constraints: 0,
    source: "",
    boundWitnesses: 0,
    irHash: null,
  };
  try {
    validateContract(contract, graph);
    const { program, aliases } = programFor(
      graph,
      contract,
      probes(graph, contract),
    );
    const { toText, fromText, compile, execute } = compiler();
    // Compile the actual downloadable representation, including reciprocal
    // MUST / APPLIES TO references, so broken exports fail the check too.
    const source = toText(program);
    const parsed = fromText(source),
      ir = compile(parsed);
    report.source = source;
    report.irHash = ir.hash;
    report.constraints = parsed.constraints.length;
    let totalFailed = 0;
    for (const test of parsed.evaluations) {
      const input = Object.fromEntries(
        [...aliases].map(([name, id]) => [name, test.input[id]]),
      );
      const trace = execute(ir, test.input, () => 0);
      const result = run(graph.app, input).result;
      report.samples++;
      if (test.input.bound) report.boundWitnesses++;
      if (
        trace.status !== "completed" ||
        trace.output.result !== test.expect.result ||
        trace.output.result !== result
      ) {
        totalFailed++;
        if (!report.failures.length)
          report.failures.push(
            "Semantic compiler · " +
              JSON.stringify(input) +
              " · " +
              (trace.error ||
                "Expected " +
                  test.expect.result +
                  ", compiler returned " +
                  trace.output.result +
                  ", editor returned " +
                  result +
                  "."),
          );
      }
    }
    if (totalFailed > 1)
      report.failures.push(
        totalFailed + " of " + report.samples + " compiled evaluations failed.",
      );
  } catch (error) {
    report.failures.push(
      "Semantic compiler · " + String(error.message).slice(0, 400),
    );
  }
  return report;
}
