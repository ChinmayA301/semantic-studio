// Contracts are data only. Expected outcomes always come from approved examples
// or independent predicates, never from running the code under review.
import {
  requireValue,
  list,
  text,
  key,
  distinct,
  shape,
  valid,
  matches,
  domainErrors,
} from "./domain.js";
export { domainErrors, obligations } from "./domain.js";
import { operators, run, validate } from "./engine.js";

export function proposedContract(graph) {
  const fields = validate(graph.app).map(([name, type]) => [
    name,
    { entity: "Input", type, unit: type === "boolean" ? "flag" : "unitless" },
  ]);
  return {
    source: "Saved checks · confirm against the requirement",
    entities: ["Input"],
    fields: Object.fromEntries(fields),
    relationships: [],
    checks: structuredClone(
      graph.checks.map(({ input, expected }) => ({ input, expected })),
    ),
    properties: [],
    witnesses: [],
  };
}

// The demo is an explicit opt-in fixture. Never derive it from the draft.
export function workerContract() {
  const stall = "Inspect stalled worker",
    review = "Review retry limit",
    proceed = "Continue monitoring";
  const check = (idleSeconds, attempts, expected) => ({
    input: { idleSeconds, attempts },
    expected,
  });
  const active = { field: "idleSeconds", op: "<", value: 180 };
  return {
    source: "Worker escalation v1 · stall first, then retry limit",
    entities: ["Worker", "Job"],
    fields: {
      idleSeconds: {
        entity: "Worker",
        type: "integer",
        unit: "seconds",
        min: 0,
      },
      attempts: { entity: "Job", type: "integer", unit: "attempts", min: 0 },
    },
    relationships: [
      { from: "Worker", to: "Job", name: "activeJob", cardinality: "one" },
    ],
    checks: [
      check(0, 1, proceed),
      check(179, 2, proceed),
      check(180, 1, stall),
      check(60, 3, review),
      check(190, 3, stall),
    ],
    properties: [
      {
        name: "Stalls take priority",
        when: [{ field: "idleSeconds", op: ">=", value: 180 }],
        expected: stall,
      },
      {
        name: "Every active job at or above three attempts needs review",
        when: [active, { field: "attempts", op: ">=", value: 3 }],
        expected: review,
      },
      {
        name: "Keep monitoring below both limits",
        when: [{ ...active }, { field: "attempts", op: "<", value: 3 }],
        expected: proceed,
      },
    ],
    witnesses: [
      {
        input: { idleSeconds: 60, attempts: 4 },
        bindings: {
          instances: { Worker: ["w-1"], Job: ["j-1", "j-2"] },
          links: { activeJob: [["w-1", "j-1"]] },
          owners: { idleSeconds: "w-1", attempts: "j-1" },
        },
      },
    ],
  };
}

function assertInput(c, input, bindings) {
  shape(input, Object.keys(c.fields), "a contract input");
  const errors = domainErrors(c, input, bindings);
  requireValue(!errors.length, errors.join(" "));
}
function validateSchema(c, graph) {
  const fields = validate(graph.app);
  shape(
    c,
    [
      "source",
      "entities",
      "fields",
      "relationships",
      "checks",
      "properties",
      "witnesses",
    ],
    "a contract",
  );
  requireValue(
    JSON.stringify(c).length <= 48_000,
    "Limit contracts to 48,000 characters.",
  );
  requireValue(text(c.source, 400), "Name the requirement or reference.");
  requireValue(
    list(c.entities, 10, 1) && distinct(c.entities) && c.entities.every(key),
    "Use 1–10 unique entity names.",
  );
  shape(
    c.fields,
    fields.map(([name]) => name),
    "the contract fields",
  );
  const used = new Set();
  for (const [name, type] of fields) {
    const f = c.fields[name],
      numeric = type === "number";
    const bounds = numeric
      ? ["min", "max"].filter((k) => f && Object.hasOwn(f, k))
      : [];
    shape(f, ["entity", "type", "unit", ...bounds], name);
    requireValue(
      key(name) &&
        c.entities.includes(f.entity) &&
        text(f.unit) &&
        (f.type === type || (numeric && f.type === "integer")),
      "Check the entity, type and unit for " + name + ".",
    );
    requireValue(
      bounds.every((k) => valid(f, f[k])),
      "Use ordered, typed bounds for " + name + ".",
    );
    used.add(f.entity);
  }
  requireValue(
    used.size === c.entities.length,
    "Give every entity at least one field.",
  );
  requireValue(list(c.relationships, 16), "Declare up to 16 relationships.");
  for (const r of c.relationships) {
    shape(r, ["name", "from", "to", "cardinality"], "a relationship");
    requireValue(
      key(r.name) &&
        used.has(r.from) &&
        used.has(r.to) &&
        r.from !== r.to &&
        ["one", "many"].includes(r.cardinality),
      "Check relationship endpoints and cardinality (one or many).",
    );
  }
  requireValue(
    distinct(c.relationships.map((r) => r.name)),
    "Use distinct relationship names.",
  );
  requireValue(list(c.checks, 40, 1), "Protect 1–40 expected examples.");
  for (const x of c.checks) {
    shape(x, ["input", "expected"], "a protected example");
    assertInput(c, x.input);
    requireValue(text(x.expected), "Name each protected outcome.");
  }
  requireValue(list(c.properties, 20), "Define up to 20 properties.");
  for (const p of c.properties) {
    shape(p, ["name", "when", "expected"], "a property");
    requireValue(
      text(p.name) && text(p.expected) && list(p.when, 10, 1),
      "Each property needs a name, 1–10 conditions and an outcome.",
    );
    for (const term of p.when) {
      shape(term, ["field", "op", "value"], "a property condition");
      const { field, op, value } = term;
      requireValue(
        key(field) &&
          Object.hasOwn(c.fields, field) &&
          operators.includes(op) &&
          (c.fields[field].type === "boolean"
            ? op === "==" && typeof value === "boolean"
            : Number.isFinite(value)),
        "Check the field, operator and value in " + p.name + ".",
      );
    }
  }
  requireValue(
    distinct(c.properties.map((p) => p.name)),
    "Use distinct property names.",
  );
  requireValue(list(c.witnesses, 20), "Supply up to 20 witnesses.");
  for (const w of c.witnesses) {
    shape(
      w,
      w && Object.hasOwn(w, "bindings") ? ["input", "bindings"] : ["input"],
      "a witness",
    );
    assertInput(c, w.input, w.bindings);
  }
  if (c.relationships.length)
    requireValue(
      c.witnesses.some((w) => w.bindings),
      "Provide a bound witness for the declared relationships.",
    );
}

// Each conjunction is separable by field. Choose a satisfying seed for every
// property, then explore nearby boundaries and interactions. Cap the search
// independently of domain width (no product expansion or random seed).
function values(f, pivots) {
  if (f.type === "boolean") return [false, true];
  const out = new Set();
  for (const x of [0, f.min, f.max, ...pivots]) {
    if (!Number.isFinite(x)) continue;
    if (f.type === "integer") {
      out.add(Math.floor(x));
      out.add(Math.ceil(x));
    } else {
      out.add(x);
      const step = Math.max(Number.MIN_VALUE, Math.abs(x) * Number.EPSILON);
      out.add(x - step);
      out.add(x + step);
    }
    out.add(x - 1);
    out.add(x + 1);
  }
  return [...out].filter((v) => valid(f, v));
}
// A first-match branch is a conjunction of all earlier misses and its own hit.
// Each term constrains just one field. Solve each axis separately so a 10-way
// collision can be reached without enumerating a Cartesian product.
function branchWitnesses(app, c, axes, names, add) {
  let prefix = [];
  for (const r of [...app.rules, null]) {
    const guards = r ? [...prefix, { term: r, hit: true }] : prefix;
    for (const p of c.properties) {
      if (p.expected === (r?.result ?? app.fallback)) continue;
      const conditions = [
        ...guards,
        ...p.when.map((term) => ({ term, hit: true })),
      ];
      const example = {};
      for (const [i, name] of names.entries()) {
        const tests = conditions.filter((x) => x.term.field === name);
        const value = axes[i].find((v) =>
          tests.every((x) => matches(x.term, v) === x.hit),
        );
        if (value === undefined) break;
        example[name] = value;
      }
      if (Object.keys(example).length === names.length) add(example);
    }
    if (r) prefix.push({ term: r, hit: false });
  }
}

function prepare(graph, c) {
  validateSchema(c, graph);
  const names = Object.keys(c.fields);
  const signature = (input) => JSON.stringify(names.map((k) => input[k]));
  const samples = new Map();
  function add(input) {
    if (samples.size < 256) samples.set(signature(input), input);
  }
  const pins = new Map();
  for (const { input, expected } of c.checks) {
    const id = signature(input);
    requireValue(!pins.has(id), "Use unique protected inputs.");
    pins.set(id, expected);
    add(input);
  }
  for (const w of c.witnesses) add(w.input);
  const seeds = [];
  for (const p of c.properties) {
    const input = {};
    for (const field of names) {
      const terms = p.when.filter((t) => t.field === field);
      const value = values(
        c.fields[field],
        terms.map((t) => t.value),
      ).find((v) => terms.every((t) => matches(t, v)));
      requireValue(
        value !== undefined,
        "No valid sample for " + p.name + ". Check its bounds.",
      );
      input[field] = value;
    }
    seeds.push(input);
    add(input);
  }
  const terms = [...graph.app.rules, ...c.properties.flatMap((p) => p.when)];
  const axes = names.map((field) =>
    values(
      c.fields[field],
      terms.filter((t) => t.field === field).map((t) => t.value),
    ),
  );
  branchWitnesses(graph.app, c, axes, names, add);
  const bases = [...seeds, ...c.checks.map((x) => x.input)];
  for (const base of bases) {
    if (samples.size >= 256) break;
    for (let i = 0; i < names.length; i++) {
      for (const value of axes[i]) add({ ...base, [names[i]]: value });
    }
  }
  // Small decision tables can afford the whole sampled product, including
  // collisions between rules even when the supplied pins have no overlap.
  const size = axes.reduce((n, axis) => n * axis.length, 1);
  for (let i = 0; i < Math.min(size, 256) && samples.size < 256; i++) {
    let cursor = i;
    const input = {};
    for (let j = 0; j < names.length; j++) {
      input[names[j]] = axes[j][cursor % axes[j].length];
      cursor = Math.floor(cursor / axes[j].length);
    }
    add(input);
  }
  const cases = [];
  for (const [id, input] of samples) {
    let expected = pins.get(id),
      reason = "Protected example";
    for (const p of c.properties) {
      if (!p.when.every((t) => matches(t, input[t.field]))) continue;
      requireValue(
        expected === undefined || expected === p.expected,
        "Conflicting outcomes for " + p.name + ".",
      );
      expected = p.expected;
      reason = p.name;
    }
    if (expected !== undefined) cases.push({ input, expected, reason });
  }
  for (const w of c.witnesses)
    requireValue(
      cases.some((x) => signature(x.input) === signature(w.input)),
      "Every witness needs an independent expected outcome.",
    );
  return { cases, uncovered: samples.size - cases.length };
}

function sameInput(x, y) {
  return (
    y &&
    Object.keys(x).length === Object.keys(y).length &&
    Object.keys(x).every((k) => Object.hasOwn(y, k) && x[k] === y[k])
  );
}
function missing(graph, c) {
  requireValue(list(graph.checks, 40), "Use up to 40 saved checks.");
  return c.checks.filter(
    (pin) =>
      !graph.checks.some(
        (x) => x?.expected === pin.expected && sameInput(pin.input, x.input),
      ),
  );
}

export function validateContract(c, graph) {
  prepare(graph, c);
  requireValue(
    !missing(graph, c).length,
    "Restore the removed or rewritten protected examples.",
  );
  return c;
}

export function probes(graph, c) {
  return prepare(graph, c).cases;
}

function* mutations(app) {
  for (const [index, r] of app.rules.entries()) {
    const label = "Rule " + (index + 1) + " · " + r.field + " ";
    const replacements = [];
    if (typeof r.value === "number") {
      const inverse = {
        ">=": ">",
        ">": ">=",
        "<=": "<",
        "<": "<=",
        "==": ">=",
      };
      replacements.push({ ...r, op: inverse[r.op] });
      if (r.op !== "==") replacements.push({ ...r, op: "==" });
      for (const value of [r.value - 1, r.value + 1]) {
        if (value !== r.value && Number.isFinite(value))
          replacements.push({ ...r, value });
      }
    } else replacements.push({ ...r, value: !r.value });
    for (const next of replacements) {
      const rules = app.rules.slice();
      rules[index] = next;
      yield [label + next.op + " " + next.value, { ...app, rules }];
    }
    if (index + 1 < app.rules.length) {
      const rules = app.rules.slice();
      [rules[index], rules[index + 1]] = [rules[index + 1], r];
      yield [
        "Swap rules " + (index + 1) + " and " + (index + 2),
        { ...app, rules },
      ];
    }
  }
}

export function assess(graph, c) {
  const out = {
    failures: [],
    findings: [],
    properties: 0,
    samples: 0,
    uncovered: 0,
    boundWitnesses: 0,
    mutants: 0,
    killed: 0,
    survivors: [],
  };
  try {
    const { cases, uncovered } = prepare(graph, c);
    out.properties = c.properties.length;
    out.boundWitnesses = c.witnesses.filter((w) => w.bindings).length;
    out.samples = cases.length;
    out.uncovered = uncovered;
    const removed = missing(graph, c);
    if (removed.length)
      out.failures.push(
        "Restore " +
          removed.length +
          " removed or rewritten protected example(s).",
      );
    for (const [i, check] of graph.checks.entries()) {
      const errors = domainErrors(c, check?.input);
      if (errors.length)
        out.failures.push("Check " + (i + 1) + " · " + errors.join(" "));
    }
    for (const { input, expected, reason } of cases) {
      const actual = run(graph.app, input).result;
      if (actual !== expected)
        out.findings.push({ input, expected, actual, reason });
    }
    if (out.findings.length)
      out.failures.push(
        out.findings.length +
          " of " +
          cases.length +
          " contract samples differ. " +
          out.findings[0].reason +
          ".",
      );
    // An already failing baseline would inflate the mutation score. Surviving
    // changes are review prompts, not failures (some are equivalent).
    if (!out.failures.length) {
      for (const [label, mutant] of mutations(graph.app)) {
        out.mutants++;
        if (cases.some((x) => run(mutant, x.input).result !== x.expected))
          out.killed++;
        else out.survivors.push(label);
      }
    }
  } catch (error) {
    out.failures.push(
      error.message || "Check the decision and contract definitions.",
    );
  }
  return out;
}
