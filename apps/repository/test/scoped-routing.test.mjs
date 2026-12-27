import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { organization } from "../lib/org.mjs";
import { route } from "../lib/routing.mjs";
import { scoped } from "../lib/scoped-context.mjs";
import {
  browserMonitor,
  browserReport,
  browserProposal,
  recordBrowser,
  failures,
  viewKey,
} from "../lib/browser-contract.mjs";
import { timeline } from "../lib/temporal.mjs";
import { proposeProtection, approveProtection } from "../lib/protection.mjs";
import { proposedContract } from "../public/assurance.js";
const graph = () => ({
  digest: "test",
  version: 1,
  app: {
    title: "Age",
    rules: [{ field: "age", op: ">", value: 10, result: "older" }],
    fallback: "other",
  },
  nodes: [
    { id: "D1", paths: ["a"] },
    { id: "D2", paths: ["b"] },
  ],
  checks: [
    { input: { age: 11 }, expected: "older" },
    { input: { age: 10 }, expected: "other" },
  ],
});
const host = { name: "host", role: "owner" };
test("automatic assignments are previewed, reserved per model and never silently substituted", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-models-"));
  const db = new DatabaseSync(":memory:");
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    db.close();
  });
  const settings = {
    CODEX_HOME: dir,
    SS_CODEX: "1",
    SS_CODEX_ROUTE_IMPLEMENT: "fixture-implement",
    SS_CODEX_ROUTE_INTERFACE: "fixture-interface",
    SS_CODEX_ROUTE_REVIEW: "fixture-review",
    SS_CODEX_ROUTE_ROUTINE: "fixture-routine",
    SS_CODEX_ROUTE_EXCEPTIONAL: "fixture-extended",
  };
  const original = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const models = [
    "fixture-implement",
    "fixture-interface",
    "fixture-review",
    "fixture-routine",
    "fixture-extended",
  ].map((slug) => ({ slug, visibility: "list" }));
  writeFileSync(join(dir, "models_cache.json"), JSON.stringify({ models }));
  const budget = organization({ db }, {}).spending;
  const llm = { provider: "auto", model: "adaptive" };
  const q = budget.action(host, { op: "quote", task: "launch", llm });
  assert.deepEqual(
    q.plan.map((p) => p.model),
    ["fixture-implement", "fixture-interface"],
  );
  const charge = budget.reserve(host, q, "launch", q.llm);
  assert.deepEqual(charge.plan, q.plan);
  assert.equal(budget.status().rows.length, 2);
  assert.equal(route("review", llm)[0].model, "fixture-review");
  assert.deepEqual(
    route("pipeline", llm, 2).map((p) => p.model),
    ["fixture-routine", "fixture-review"],
  );
  assert.equal(
    route("build", { ...llm, model: "exceptional" })[0].model,
    "fixture-extended",
  );
  assert.throws(() => route("build", { ...llm, model: "unknown" }));
  writeFileSync(join(dir, "models_cache.json"), JSON.stringify({ models: [] }));
  assert.throws(() => route("review", llm), /requires/);
});
test("scoped retrieval preserves priority, protects approved obligations and excludes unrelated paths", () => {
  const run = {
    id: "x",
    graph: graph(),
    protection: { approved: { contract: { keep: 1 } } },
  };
  const result = scoped(run, ["b"]);
  assert.deepEqual(result.ownedDecisions, ["D2"]);
  assert.equal(result.decision.checks.length, 1);
  assert.equal(result.decision.app.rules.length, 1);
  assert.deepEqual(result.decision.nodes[0].paths, []);
  assert.equal(result.decision.approved.keep, 1);
  assert(!JSON.stringify(result).includes("secret"));
  assert.throws(() => scoped(run, ["unknown"]));
});
const pair = (a, b) =>
  ["action", "column"].map((role, i) => ({
    region: 3,
    index: 1,
    slot: 1,
    family: "page",
    role,
    value: i ? b : a,
  }));
const screen = viewKey("http://localhost:9090/report");
function setup() {
  const run = { id: "x", graph: graph(), events: [], actor: "host" };
  const t = timeline();
  t.sample(pair(2, 2), 0);
  t.sample(pair(2, 2), 410);
  const info = {
    mode: "local",
    active: true,
    temporal: { ...t.state(), screen },
  };
  const d = {
    browser: { id: t.state().relations[0].id, node: "D1", screen },
    contract: proposedContract(run.graph),
    previous: null,
    pending: null,
    reason: "User check",
  };
  const rules = browserProposal(run, d, info);
  const pending = proposeProtection(run, host, d, rules);
  run.protection = { pending };
  assert.throws(() => approveProtection(run, host, pending.digest));
  run.protection = {
    approved: approveProtection(
      run,
      { role: "reviewer", name: "peer" },
      pending.digest,
    ),
  };
  const sample = browserMonitor(recordBrowser);
  return { run, d, info, sample, state: () => browserReport(run)[0].state };
}
test("only current observed coordinates may be proposed, omission retains the rule", () => {
  const { run, d, info } = setup();
  assert.throws(() =>
    browserProposal(run, { browser: { ...d.browser, id: "fake" } }, info),
  );
  assert.throws(() => browserProposal(run, d, { ...info, active: false }));
  assert.throws(() =>
    browserProposal(run, { browser: { ...d.browser, screen: "wrong" } }, info),
  );
  assert.equal(browserProposal(run, {}, info).length, 1);
});
test("no green baseline, first-load mismatches block, failures survive recovery and edits require new proof", () => {
  const { run, sample, state } = setup();
  sample(run, "other screen", pair(3, 2), 0);
  sample(run, "other screen", pair(3, 2), 1000);
  assert.equal(state(), "untested");
  sample(run, screen, pair(3, 2), 1010);
  sample(run, screen, pair(3, 2), 2010);
  assert.equal(state(), "failed");
  sample(run, screen, pair(3, 3), 2100);
  sample(run, screen, pair(3, 3), 2500);
  assert.equal(state(), "failed");
  run.events.push({ file: "a" });
  assert.equal(state(), "untested");
  sample(run, screen, pair(3, 3), 2600);
  sample(run, screen, pair(3, 3), 3050);
  assert.equal(state(), "baseline");
  assert.equal(failures(run).length, 1);
  sample(run, screen, pair(4, 3), 3100);
  sample(run, screen, pair(4, 4), 3400);
  sample(run, screen, pair(4, 4), 3850);
  assert.equal(state(), "passed");
  assert.deepEqual(failures(run), []);
  run.graph.digest = "other";
  run.graph.version++;
  assert.equal(state(), "reapprove");
});
