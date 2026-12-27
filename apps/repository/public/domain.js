// Shared by the Studio editor, observed API probes and the generated runtime.
const requireValue = (ok, message) => {
  if (!ok) throw Error(message);
};
const list = (v, max, min = 0) =>
  Array.isArray(v) && v.length >= min && v.length <= max;
const text = (v, size = 80) =>
  typeof v === "string" && v.trim() && v.length <= size;
const key = (v) =>
  text(v) && !["constructor", "prototype", "__proto__"].includes(v);
const distinct = (a) => new Set(a).size === a.length;
function shape(value, names, label) {
  requireValue(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => names.includes(k)) &&
      names.every((k) => Object.hasOwn(value, k)),
    "Use " + names.join(", ") + " for " + label + ".",
  );
}

// A binding represents ONE evaluation, with one selected owner per entity.
// Missing bindings leave identity unknown. Numeric inputs cannot establish joins.
function validateBindings(c, b) {
  shape(b, ["instances", "owners", "links"], "a binding");
  shape(b.instances, c.entities, "instances");
  shape(b.owners, Object.keys(c.fields), "field owners");
  shape(
    b.links,
    c.relationships.map((r) => r.name),
    "links",
  );
  const selected = new Map();
  for (const entity of c.entities) {
    const ids = b.instances[entity];
    requireValue(
      list(ids, 32, 1) && ids.every((id) => text(id)) && distinct(ids),
      "Declare 1–32 unique IDs for " + entity + ".",
    );
  }
  for (const [field, { entity }] of Object.entries(c.fields)) {
    const id = b.owners[field];
    requireValue(
      b.instances[entity].includes(id),
      "Unknown " + entity + " owner for " + field + ".",
    );
    requireValue(
      !selected.has(entity) || selected.get(entity) === id,
      "Fields must refer to the same " + entity + ".",
    );
    selected.set(entity, id);
  }
  for (const { from, to, name, cardinality } of c.relationships) {
    const edges = b.links[name];
    requireValue(list(edges, 64), "Declare up to 64 links for " + name + ".");
    const targets = new Map(b.instances[from].map((id) => [id, new Set()]));
    for (const pair of edges) {
      requireValue(
        list(pair, 2, 2) &&
          targets.has(pair[0]) &&
          b.instances[to].includes(pair[1]),
        "Unknown endpoint in " + name + ".",
      );
      const related = targets.get(pair[0]);
      requireValue(!related.has(pair[1]), "Duplicate link in " + name + ".");
      related.add(pair[1]);
    }
    for (const related of targets.values()) {
      requireValue(
        cardinality === "one" ? related.size === 1 : related.size >= 1,
        name +
          " requires " +
          (cardinality === "one" ? "exactly one" : "at least one") +
          " " +
          to +
          " per " +
          from +
          ".",
      );
    }
    requireValue(
      targets.get(selected.get(from)).has(selected.get(to)),
      "The selected " +
        from +
        " and " +
        to +
        " are not linked by " +
        name +
        ".",
    );
  }
}
function valid(f, v) {
  if (f.type === "boolean") return typeof v === "boolean";
  return (
    Number.isFinite(v) &&
    (f.type !== "integer" || Number.isSafeInteger(v)) &&
    (f.min === undefined || v >= f.min) &&
    (f.max === undefined || v <= f.max)
  );
}
export function domainErrors(c, input, bindings) {
  const errors = [];
  for (const [name, f] of Object.entries(c.fields)) {
    if (!input || !Object.hasOwn(input, name) || !valid(f, input[name]))
      errors.push(
        name +
          " needs a valid " +
          f.type +
          " (" +
          f.unit +
          ")" +
          (f.min === undefined ? "" : " ≥ " + f.min) +
          (f.max === undefined ? "" : " ≤ " + f.max) +
          ".",
      );
  }
  if (bindings !== undefined) {
    try {
      validateBindings(c, bindings);
    } catch (error) {
      errors.push(error.message);
    }
  }
  return errors;
}

function matches({ op, value }, v) {
  switch (op) {
    case "==":
      return v === value;
    case "<=":
      return v <= value;
    case ">=":
      return v >= value;
    case "<":
      return v < value;
    case ">":
      return v > value;
  }
}

// Resolve the requirements on the actual input, including inputs never sampled.
// Ignore extra API metadata. No value from the response defines an expectation.
export function obligations(contract, input) {
  const matchesPin = (pin) =>
    Object.keys(contract.fields).every((k) => pin.input[k] === input[k]);
  return [
    ...contract.checks
      .filter(matchesPin)
      .map((p) => ({ name: "Protected example", expected: p.expected })),
    ...contract.properties.filter((p) =>
      p.when.every((t) => matches(t, input[t.field])),
    ),
  ];
}

// Only compare explicitly supplied metadata. Agreement cannot authenticate
// the producer or establish whether it performed a conversion correctly.
export function unitErrors(contract, units) {
  if (units === undefined) return [];
  return Object.entries(contract.fields).flatMap(([name, field]) =>
    units && Object.hasOwn(units, name) && units[name] === field.unit
      ? []
      : [name + " must use " + field.unit + "."],
  );
}

export { requireValue, list, text, key, distinct, shape, valid, matches };
