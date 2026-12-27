import { createHash } from "node:crypto";
import { validate } from "../public/engine.js";

// The original expression grammar has decimal literals, but no exponent syntax.
function decimal(v) {
  const raw = String(v);
  if (typeof v !== "number" || !raw.includes("e")) return raw;
  const [m, e] = raw.replace(/^-/, "").split("e");
  const digits = m.replace(".", ""),
    p = 1 + Number(e);
  const s =
    p <= 0
      ? "0." + "0".repeat(-p) + digits
      : p >= digits.length
        ? digits.padEnd(p, "0")
        : digits.slice(0, p) + "." + digits.slice(p);
  return v < 0 ? "-" + s : s;
}
export function projection(graph, id) {
  const { app, nodes, checks, version } = graph;
  const vars = validate(app).map(([field, type], i) => ({
    field,
    type,
    name: "field" + (i + 1),
  }));
  const obj = (properties) => ({
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  });
  const ref = (k) => vars.find((x) => x.field === k).name;
  const expr = (ids) =>
    app.rules.reduceRight(
      (next, r, i) =>
        "(" +
        ref(r.field) +
        " " +
        r.op +
        " " +
        decimal(r.value) +
        " ? " +
        JSON.stringify(ids ? nodes[i].id : r.result) +
        " : " +
        next +
        ")",
      JSON.stringify(ids ? nodes.at(-1).id : app.fallback),
    );
  const workflow = {
    schemaVersion: "studio-workflow/1",
    id: "decision_" + id.replaceAll("-", "_"),
    version,
    name: app.title,
    intent: app.title,
    maxConcurrency: 1,
    inputSchema: obj(
      Object.fromEntries(
        vars.map((v) => [v.name, { type: v.type, title: v.field }]),
      ),
    ),
    sampleInput: Object.fromEntries(
      vars.map((v) => [
        v.name,
        typeof checks[0]?.input[v.field] === v.type
          ? checks[0].input[v.field]
          : v.type === "boolean"
            ? false
            : 0,
      ]),
    ),
    steps: [
      {
        id: "route",
        name: app.title,
        kind: "decision",
        intent:
          "First matching rule wins. " +
          vars.map((v) => v.name + " = " + v.field).join(", "),
        dependsOn: [],
        inputs: Object.fromEntries(
          vars.map((v) => [v.name, { from: "input." + v.name }]),
        ),
        outputSchema: obj({
          result: { type: "string" },
          decision: { type: "string" },
        }),
        config: { expressions: { result: expr(false), decision: expr(true) } },
      },
    ],
    outputs: {
      result: { from: "route.result" },
      decision: { from: "route.decision" },
    },
  };
  return {
    summary: "Decision graph v" + version + " · " + graph.digest.slice(0, 12),
    workflow,
  };
}
export function readBrief(proposal) {
  const w = proposal?.workflow;
  if (
    w?.schemaVersion !== "studio-workflow/1" ||
    typeof w.id !== "string" ||
    !/^[a-zA-Z_][a-zA-Z0-9_]{0,119}$/.test(w.id) ||
    !Number.isSafeInteger(w.version) ||
    w.version < 1 ||
    typeof w.intent !== "string" ||
    !w.intent.trim() ||
    w.intent.length > 3000 ||
    !Array.isArray(w.steps) ||
    w.steps.length !== 1 ||
    w.steps[0].id !== "prepare_draft" ||
    w.steps[0].kind !== "model"
  )
    throw Error("Use a draft-only workflow proposal exported for Studio.");
  let packet;
  try {
    packet = JSON.parse(w.sampleInput.brief);
  } catch {}
  if (
    packet?.venture_workflow_id !== w.id ||
    packet.objective !== w.intent ||
    packet.policy !==
      "Draft only. Do not send, deploy, publish or change external accounts."
  )
    throw Error("The brief and workflow must match, with a draft-only policy.");
  return {
    id: w.id,
    version: w.version,
    digest: createHash("sha256").update(JSON.stringify(w)).digest("hex"),
    objective: w.intent,
    policy: packet.policy,
  };
}
