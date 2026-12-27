export const operators = [">=", ">", "<=", "<", "=="];
export function validate(app) {
  const short = (x) => typeof x === "string" && x.trim() && x.length <= 80;
  if (
    !short(app?.title) ||
    Object.keys(app).some((k) => !["title", "rules", "fallback"].includes(k)) ||
    !short(app.fallback) ||
    !Array.isArray(app.rules) ||
    !app.rules.length ||
    app.rules.length > 10
  )
    throw Error("Give the app a title, a default result and 1–10 rules.");
  const fields = new Map();
  for (const r of app.rules) {
    if (
      !short(r?.field) ||
      Object.keys(r).some(
        (k) => !["field", "op", "value", "result"].includes(k),
      ) ||
      !short(r.result) ||
      !operators.includes(r.op) ||
      !(
        Number.isFinite(r.value) ||
        (r.op === "==" && typeof r.value === "boolean")
      )
    )
      throw Error(
        "Use named inputs and results. Flags require == and numbers must be finite.",
      );
    if (fields.has(r.field) && fields.get(r.field) !== typeof r.value)
      throw Error("Each input needs one consistent type.");
    fields.set(r.field, typeof r.value);
  }
  return [...fields];
}
export function run(app, input) {
  const trace = [];
  for (const [field, type] of validate(app)) {
    if (
      !Object.hasOwn(input, field) ||
      typeof input[field] !== type ||
      (type === "number" && !Number.isFinite(input[field]))
    )
      throw Error("Provide a " + type + " for " + field);
  }
  for (const [index, { field, op, value, result }] of app.rules.entries()) {
    const x = input[field];
    const hit = {
      ">=": x >= value,
      ">": x > value,
      "<=": x <= value,
      "<": x < value,
      "==": x === value,
    }[op];
    trace.push({ index, field, x, op, value, hit });
    if (hit) return { result, trace };
  }
  return { result: app.fallback, trace };
}
export function form(app, container, initial, changed) {
  const controls = validate(app).map(([name, type]) => {
    const label = document.createElement("label"),
      field = document.createElement("input");
    label.textContent = name;
    field.type = type === "boolean" ? "checkbox" : "number";
    if (type === "boolean") field.checked = initial[name] === true;
    else {
      field.step = "any";
      field.value = Number.isFinite(initial[name]) ? initial[name] : 0;
    }
    label.append(field);
    field.oninput = update;
    container.append(label);
    return [name, field];
  });
  function update() {
    const input = Object.fromEntries(
      controls.map(([key, f]) => [
        key,
        f.type === "checkbox" ? f.checked : f.valueAsNumber,
      ]),
    );
    changed(
      input,
      controls.some(
        ([, f]) => f.type === "number" && !Number.isFinite(f.valueAsNumber),
      )
        ? null
        : run(app, input),
    );
  }
  update();
}
