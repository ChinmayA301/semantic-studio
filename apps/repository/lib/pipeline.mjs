export const policy = {
  human: true,
  independent: false,
  ai: true,
  maxTokens: 200000,
  maxRows: 50,
  blocked: "reason,email,password,token,secret",
  requireKey: true,
  protectApprovals: true,
  codeReview: false,
};
export const initial = {
  intent:
    "Route approved access requests to the operations team without sharing the reason.",
  from: "Engineering",
  to: "Operations",
  filter: "status",
  equals: "approved",
  fields: [
    { source: "id", target: "request_id", type: "string", transform: "trim" },
    { source: "resource", target: "asset", type: "string", transform: "trim" },
  ],
};
export function checkPolicy(p) {
  if (
    !p ||
    Object.keys(p).length !== Object.keys(policy).length ||
    Object.entries(policy).some(([k, v]) => typeof p[k] !== typeof v) ||
    !Number.isSafeInteger(p.maxRows) ||
    p.maxRows < 1 ||
    p.maxRows > 500 ||
    !Number.isSafeInteger(p.maxTokens) ||
    p.maxTokens < 0 ||
    p.blocked.length > 400
  )
    throw Error(
      "Invalid policy. Choose 1–500 rows and a nonnegative whole token budget.",
    );
  if (p.codeReview && (!p.ai || (!p.human && !p.independent)))
    throw Error(
      "Required code review needs AI and a human release step enabled.",
    );
  return p;
}
const key = (x) =>
  typeof x === "string" &&
  /^[a-zA-Z_][\w-]{0,63}$/.test(x) &&
  !["__proto__", "constructor", "prototype"].includes(x);
export function evaluate(plan, rows, p) {
  const { fields, from, to, filter, equals, intent } = plan;
  if (
    ![from, to, intent].every(
      (v) => typeof v === "string" && v.trim() && v.length < 500,
    ) ||
    typeof equals !== "string" ||
    typeof filter !== "string" ||
    (filter && !key(filter)) ||
    !Array.isArray(fields) ||
    !fields.length ||
    fields.length > 30
  )
    throw Error("Provide an intent, teams, filter and 1–30 fields.");
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 500 ||
    rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))
  )
    throw Error("Supply 1–500 JSON objects.");
  if (
    !fields.every(
      (f) =>
        key(f.source) &&
        key(f.target) &&
        ["string", "number", "boolean"].includes(f.type) &&
        [
          "copy",
          "trim",
          "upper",
          "lower",
          "trim+upper",
          "trim+lower",
          "redact",
        ].includes(f.transform),
    )
  )
    throw Error("Invalid field, transform or type.");
  const checks = [];
  const test = (label, passed) => checks.push({ label, passed: !!passed });
  const banned = p.blocked
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  test(
    "Source and destination differ",
    from.trim().toLowerCase() !== to.trim().toLowerCase(),
  );
  test(
    "Distinct output names",
    new Set(fields.map((f) => f.target)).size === fields.length,
  );
  test(
    "Restricted columns omitted or redacted",
    fields.every(
      (f) =>
        f.transform === "redact" ||
        ![f.source, f.target].some((k) =>
          banned.some((b) => k.toLowerCase().includes(b)),
        ),
    ),
  );
  test(
    "Source contains referenced columns",
    rows.every(
      (r) =>
        fields.every((f) => Object.hasOwn(r, f.source)) &&
        (!filter || Object.hasOwn(r, filter)),
    ),
  );
  const subset = rows.filter((r) => !filter || String(r[filter]) === equals);
  test(
    "Rows selected within policy limit",
    subset.length > 0 && subset.length <= p.maxRows,
  );
  let valid = true;
  const output = subset.map((row) =>
    Object.fromEntries(
      fields.map(({ source, target, type, transform }) => {
        let v = row[source];
        if (transform === "redact") v = "[redacted]";
        if (
          v == null ||
          typeof v === "object" ||
          (typeof v === "string" && !v.trim())
        )
          valid = false;
        if (type === "number") {
          if (typeof v === "boolean" || !Number.isFinite(Number(v)))
            valid = false;
          v = Number(v);
        }
        if (type === "boolean") {
          if (!["true", "false"].includes(String(v))) valid = false;
          v = String(v) === "true";
        }
        if (type === "string") v = String(v);
        for (const operation of transform.split("+")) {
          if (
            operation === "upper" ||
            operation === "lower" ||
            operation === "trim"
          ) {
            if (typeof v !== "string") valid = false;
            else
              v =
                operation === "trim"
                  ? v.trim()
                  : operation === "upper"
                    ? v.toUpperCase()
                    : v.toLowerCase();
          }
        }
        return [target, v];
      }),
    ),
  );
  test("All selected values match declared types", valid);
  if (p.requireKey)
    test(
      "First output column uniquely identifies rows",
      new Set(output.map((r) => r[fields[0].target])).size === output.length,
    );
  return {
    checks,
    output,
    count: rows.length,
    allowed: checks.every((c) => c.passed),
  };
}
