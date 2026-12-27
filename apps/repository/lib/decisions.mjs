import { readFileSync } from "node:fs";
import { unitErrors } from "../public/domain.js";
const guardRuntime = readFileSync(
  new URL("../public/domain.js", import.meta.url),
  "utf8",
);
import { createHash } from "node:crypto";
import { validate } from "../public/engine.js";
import { evaluate, results } from "../public/decision-model.js";
import { probes, domainErrors, obligations } from "../public/assurance.js";
import { projection } from "./workflow-link.mjs";
import { compileFiles } from "./builder.mjs";

const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const check = (b, message) => {
  if (!b) throw Error(message);
};
export function revision(input, paths, previous, actor) {
  check(input?.app, "Define an executable decision first.");
  const fields = validate(input.app);
  const app = structuredClone(input.app);
  check(
    fields.every(
      ([k]) => !["__proto__", "constructor", "prototype"].includes(k),
    ),
    "Choose a different input name.",
  );
  check(
    Array.isArray(input.nodes) && input.nodes.length === app.rules.length + 1,
    "Give each rule and the default branch a file mapping.",
  );
  const ids = new Set(),
    assigned = new Set();
  const nodes = input.nodes.map((n) => {
    check(
      typeof n?.id === "string" &&
        /^D[1-9]\d{0,5}$/.test(n.id) &&
        !ids.has(n.id),
      "Use unique decision identifiers.",
    );
    ids.add(n.id);
    check(
      Array.isArray(n.paths) &&
        n.paths.length &&
        n.paths.length <= paths.length &&
        n.paths.every((p) => paths.includes(p)),
      "Link " + n.id + " to at least one assigned file.",
    );
    n.paths.forEach((p) => assigned.add(p));
    return { id: n.id, paths: [...new Set(n.paths)] };
  });
  check(
    paths.every((p) => assigned.has(p)),
    "Every assigned file needs a decision link.",
  );
  check(
    Array.isArray(input.checks) && input.checks.length <= 40,
    "Choose up to 40 behavioral checks.",
  );
  const checks = input.checks.map((c) => {
    check(
      c?.input &&
        typeof c.input === "object" &&
        !Array.isArray(c.input) &&
        Object.keys(c.input).length <= 10 &&
        Object.values(c.input).every(
          (v) => typeof v === "boolean" || Number.isFinite(v),
        ) &&
        typeof c.expected === "string" &&
        c.expected.trim() &&
        c.expected.length <= 80,
      "Use typed inputs and a named expected outcome.",
    );
    return { input: c.input, expected: c.expected };
  });
  check(
    JSON.stringify(checks).length < 15000,
    "Reduce the size of the pinned inputs.",
  );
  const probe = input.probe
    ? { path: input.probe.path, field: input.probe.field }
    : null;
  if (probe)
    check(
      typeof probe.path === "string" &&
        /^\/[\w/.-]{0,159}$/.test(probe.path) &&
        typeof probe.field === "string" &&
        /^[a-zA-Z_]\w{0,60}$/.test(probe.field),
      "Use a literal API path and a JSON outcome field.",
    );
  const body = { app, nodes, checks, probe };
  return {
    ...body,
    version: (previous?.version || 0) + 1,
    digest: hash(body),
    at: Date.now(),
    actor,
  };
}
export function materialize(graph, runId, approved) {
  const dir = "semantic-studio/" + runId;
  const files = compileFiles(graph.app, graph.checks, { draft: true });
  delete files["index.html"];
  if (approved) {
    // The expectations are derived from the approved rules, never from decide().
    // Keep CI runnable after export with only Node and the reviewed files.
    files["contract.json"] = JSON.stringify(approved, null, 2);
    files["domain.mjs"] = guardRuntime;
    files["checked.mjs"] = `import {decide} from './decision.mjs'
import contract from './contract.json' with {type:'json'}
import {domainErrors, obligations, unitErrors} from './domain.mjs'
export function decideChecked(input,{bindings,units}={}) {
  const issues=[...domainErrors(contract,input,bindings),...unitErrors(contract,units)]
  if(contract.relationships.length && !bindings) issues.push("Missing relationship bindings")
  if(issues.length) throw Error(issues.join(" "))
  const answer=decide(input)
  const rules=obligations(contract,input)
  if(rules.some(r=>r.expected!==answer.result)) throw Error("Decision violates an approved obligation")
  return {...answer, covered:rules.length>0}
}
`;
    let expectations;
    try {
      expectations = probes(graph, approved);
    } catch {
      // An incompatible draft is editable, but cannot pass review or its tests.
      expectations = [];
    }
    files["contract.test.mjs"] = `import {test} from 'node:test'
import assert from 'node:assert/strict'
import {decide} from './decision.mjs'
import {decideChecked} from './checked.mjs'
import contract from './contract.json' with {type:'json'}
import {createHash} from 'node:crypto'
test('Contract snapshot and bound examples', () => {
  assert.equal(createHash('sha256').update(JSON.stringify(contract)).digest('hex'), '${hash(approved)}')
  for(const {input,bindings} of contract.witnesses){
    if(bindings || !contract.relationships.length) assert.ok(decideChecked(input,{bindings}).covered)
    if(contract.relationships.length) assert.throws(()=>decideChecked(input))
  }
})
const cases = JSON.parse(${JSON.stringify(JSON.stringify(expectations))})
test('Approved domain obligations', () => {
  assert.ok(cases.length, 'Contract needs reconciliation')
  for (const {input,expected} of cases) assert.equal(decide(input).result, expected, JSON.stringify(input))
})
`;
  }
  files["workflow.json"] = JSON.stringify(projection(graph, runId), null, 2);
  files["bindings.json"] = JSON.stringify(
    {
      nodes: graph.nodes,
      probe: graph.probe,
      version: graph.version,
      digest: graph.digest,
    },
    null,
    2,
  );
  return Object.fromEntries(
    Object.entries(files).map(([name, v]) => [dir + "/" + name, v + "\n"]),
  );
}
export function decisionContext(run) {
  if (!run.graph) return undefined;
  const { version, digest, app, nodes, checks, probe } = run.graph;
  return {
    version,
    digest,
    app,
    nodes,
    checks,
    probe,
    module: "semantic-studio/" + run.id + "/decision.mjs",
    approved: run.protection?.approved?.contract,
    guardedModule: run.protection?.approved
      ? "semantic-studio/" + run.id + "/checked.mjs"
      : undefined,
    guardedUsage: run.protection?.approved
      ? "Use decideChecked(input,{bindings,units}) for a guarded result. Supply instance bindings for declared relationships. Treat covered=false as lacking an independent expectation."
      : undefined,
    semantics:
      "First matching rule wins. The generated module exports decide(input) returning {result, trace}. For other languages implement equivalent behavior using the pinned examples. Respect file ownership.",
  };
}
export function codeRev(run) {
  return run.events.filter((e) => e.file).length;
}
export function judge(run, item, json) {
  const g = run.graph;
  if (
    !g?.probe ||
    item.to !== "App" ||
    item.path !== g.probe.path ||
    item.graph !== g.version ||
    (run.protection?.approved &&
      item.approval !== run.protection.approved.digest) ||
    item.rev !== codeRev(run)
  )
    return null;
  const status = {
    at: Date.now(),
    rev: item.rev,
    approval: item.approval,
    version: g.version,
    passed: false,
  };
  if (!(item.status >= 200 && item.status < 300))
    return { ...status, reason: "Request failed" };
  try {
    const contract = run.protection?.approved?.contract;
    if (contract) {
      const errors = [
        ...domainErrors(contract, json, json.bindings),
        ...unitErrors(contract, json.units),
      ];
      if (errors.length)
        return { ...status, reason: "Domain mismatch · " + errors[0] };
      if (contract.relationships.length && !json.bindings)
        return {
          ...status,
          reason: "Missing instance bindings for approved relationships",
        };
    }
    const out = evaluate(g, json);
    if (contract) {
      const broken = obligations(contract, json).find(
        (p) => p.expected !== json[g.probe.field],
      );
      if (broken)
        return {
          ...status,
          node: out.node,
          reason: "Approved requirement failed · " + broken.name,
        };
    }
    const passed =
      Object.hasOwn(json, g.probe.field) && json[g.probe.field] === out.result;
    return {
      ...status,
      node: out.node,
      passed,
      reason: passed ? "Output matched" : "Output differed",
    };
  } catch {
    return { ...status, reason: "Missing or invalid typed inputs" };
  }
}
export function blockers(run) {
  if (!run.graph) return [];
  const g = run.graph,
    checks = results(g),
    out = [];
  if (!checks.length) out.push("Pin at least one expected result.");
  if (checks.some((c) => !c.passed))
    out.push("Resolve failing behavioral checks.");
  if (
    g.probe &&
    !(
      run.live?.passed &&
      run.live.version === g.version &&
      run.live.approval === run.protection?.approved?.digest &&
      run.live.rev === codeRev(run)
    )
  )
    out.push("Observe a matching response for this graph and draft.");
  return out;
}
export function reviewKey(run, patch) {
  return run.graph
    ? hash([
        run.graph.digest,
        run.graph.version,
        run.intent,
        run.contract,
        run.protection?.approved?.digest ?? null,
        ...(run.protection?.approved?.browser?.length
          ? [run.liveFailure ?? 0]
          : []),
        patch,
      ])
    : createHash("sha256").update(patch).digest("hex");
}
