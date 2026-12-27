import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { organization } from "../lib/org.mjs";
import { consistency } from "../lib/consistency.mjs";
import { consistencyView } from "../public/assurance-view.js";
import { initial, policy } from "../lib/pipeline.mjs";

const host = { role: "owner", name: "host" };
function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const org = organization({ db }, {});
  const budget = org.spending;
  const save = (patch) =>
    budget.action(host, {
      op: "save",
      settings: { ...budget.status().settings, ...patch },
    });
  const quote = (task = "launch", llm) =>
    budget.action(host, { op: "quote", task, llm });
  return { org, budget, save, quote, db };
}
test("concurrent quotes cannot oversubscribe or reuse an admission, missing usage persists", (t) => {
  const { org, save, quote, budget, db } = setup(t);
  save({ daily: 90000 });
  const first = quote(),
    second = quote();
  assert.equal(first.reserve, 80000);
  assert.throws(() => budget.reserve({ ...host }, first, "launch", first.llm));
  assert.throws(() =>
    budget.reserve(host, first, "launch", { ...first.llm, model: "other" }),
  );
  assert.throws(() => budget.reserve(host, first, "retry", first.llm));
  const pair = budget.reserve(host, first, "launch", first.llm);
  assert.throws(() => budget.reserve(host, first, "launch", first.llm));
  assert.throws(
    () => budget.reserve(host, second, "launch", second.llm),
    /Insufficient/,
  );
  assert.equal(budget.status().held, 80000);
  const usage = {
    input_tokens: 20000,
    cached_input_tokens: 15000,
    output_tokens: 3000,
  };
  org.log(host, "API", "usage", usage);
  pair.reported(0, usage);
  pair.reported(1, { input_tokens: 0, output_tokens: 0 });
  const after = organization({ db }, {}).spending.status();
  assert.equal(after.held, 40000);
  assert.equal(after.remaining, 27000);
  assert.equal(after.starts, 2);
  assert.equal(after.rows[0].reported, 23000);
});
test("only the host can set limits, pause invalidates quotes, policy and daily starts cannot be bypassed", async (t) => {
  const { org, save, quote, budget } = setup(t);
  const user = { role: "builder", name: "builder" };
  assert.throws(
    () => budget.action(user, { op: "save", settings: {} }),
    /Host/,
  );
  assert.throws(
    () => budget.action(user, { op: "quote", task: "pipeline" }),
    /host/,
  );
  assert.throws(() => save({ reserve: 0 }));
  const q = quote();
  save({ paused: true });
  assert.throws(() => budget.reserve(host, q, "launch", q.llm));
  assert.throws(() => quote("build"), /paused/);
  save({ paused: false, launches: 1, daily: 400000 });
  assert.equal(budget.status().cap, 200000);
  assert.throws(() => quote(), /start limit/);
  const pre = quote("review");
  await org.action(host, {
    op: "policy",
    rules: { ...policy, ai: false },
    policyId: 1,
  });
  assert.throws(() => budget.reserve(host, pre, "review", pre.llm), /Policy/);
  assert.throws(() => quote("review"), /paused/);
});
test("a pipeline checks remaining capacity before evaluation and releases unused holds", async (t) => {
  const { org, save, quote, budget } = setup(t);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      message: { content: JSON.stringify(initial) },
      prompt_eval_count: 50000,
      eval_count: 600,
    }),
  );
  const model = "mock:local";
  const old = process.env.OLLAMA_MODEL;
  process.env.OLLAMA_MODEL = model;
  t.after(() => {
    if (old) process.env.OLLAMA_MODEL = old;
    else delete process.env.OLLAMA_MODEL;
  });
  save({ daily: 80000 });
  const llm = { provider: "ollama", model };
  const request = {
    op: "ai",
    kind: "pipeline",
    policyId: 1,
    planId: 1,
    llm,
    prompt: "keep mapping",
    plan: initial,
    rows: [{ id: "A", asset: "Test", status: "approved" }],
  };
  await assert.rejects(org.action(host, request), /Confirm/);
  assert.equal(fetch.mock.callCount(), 0);
  const { ticket } = quote("pipeline", llm);
  await assert.rejects(org.action(host, { ...request, ticket }), /No room/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(budget.status().held, 0);
  assert.equal(budget.status().starts, 1);
});
test("compares prior decisions, worker assignments, transfers and policy without model access", () => {
  const graph = {
    version: 1,
    digest: "old",
    app: {
      title: "Escalation",
      rules: [{ field: "n", op: ">", value: 2, result: "Review" }],
      fallback: "OK",
    },
    nodes: [{ id: "D1" }, { id: "D2" }],
    checks: [{ input: { n: 3 }, expected: "Review" }],
  };
  const prior = {
    graph,
    id: "old",
    policyId: 2,
    mappingVersion: 1,
    agents: { API: { llm: { provider: "codex", model: "default" } } },
  };
  const run = structuredClone(prior);
  run.id = "next";
  run.graph.digest = "next";
  run.graph.app.rules[0].value = 4;
  run.graph.checks = [];
  run.patches = { "a.js": "new" };
  run.agents.API.llm = { provider: "claude", model: "sonnet" };
  run.events = [
    {
      role: "Studio → API",
      input: { role: "API", decision: graph, received: { "a.js": "old" } },
    },
  ];
  const report = consistency(run, { policyId: 3, mapping: 2 }, prior);
  assert.equal(report.history.changes[0].to, "OK");
  assert.equal(report.history.changes[0].unpinned, true);
  assert.equal(report.history.models.length, 1);
  assert.equal(report.notes.length, 4);
  assert.match(consistencyView(report), /peer patch/);
  prior.graph.app.title = "Other";
  assert.equal(consistency(run, {}, prior).history, null);
});

test("reserves adjust by task and model, survive reload and reject old cheaper quotes", (t) => {
  const { budget, save, quote, org, db } = setup(t);
  save({ reserve: 16000, daily: 150000 });
  const first = quote("build"),
    early = quote("build");
  assert.equal(first.reserve, 56000);
  const bill = budget.reserve(host, first, "build", first.llm);
  const usage = { input_tokens: 48000, output_tokens: 2000 };
  org.log(host, "billing", "counter", usage);
  bill.reported(0, usage);
  assert.throws(
    () => budget.reserve(host, early, "build", early.llm),
    /increased/,
  );
  const reopened = organization({ db }, {}).spending;
  assert.equal(
    reopened.action(host, { op: "quote", task: "build" }).reserve,
    60000,
  );
  assert.deepEqual(quote("launch").estimates, [40000, 40000]);
  save({ requireCap: true });
  assert.throws(() => quote("build"), /Output caps/);
  assert.throws(() => save({ maxOutput: 0 }), /Output/);
});
test("worker preflight rejects oversized input without burning the hold and blocks an unmetered second step", (t) => {
  const { budget, save, quote } = setup(t);
  save({ reserve: 30000 });
  const q = quote("launch"),
    bill = budget.reserve(host, q, "launch", q.llm);
  assert.throws(() => bill.execution(0)("a".repeat(30000)), /Prompt exceeds/);
  assert.equal(budget.status().held, 40000);
  assert.throws(() => bill.checkNext(), /unreported/);
});
test("provider requests carry the server output ceiling, including the old settings migration", async (t) => {
  const { budget, save, quote, db } = setup(t);
  db.prepare("insert into spending_control values(1,?)").run(
    JSON.stringify({
      paused: false,
      ownerOnly: true,
      compact: true,
      daily: 150000,
      launches: 8,
      reserve: 30000,
    }),
  );
  assert.equal(budget.status().settings.maxOutput, 8192);
  save({ maxOutput: 256, requireCap: true });
  const { structured } = await import("../lib/providers.mjs");
  let actual;
  t.mock.method(globalThis, "fetch", async (_, init) => {
    actual = JSON.parse(init.body);
    return Response.json({});
  });
  for (const [provider, find] of [
    ["openai", (b) => b.max_output_tokens],
    ["anthropic", (b) => b.max_tokens],
    ["gemini", (b) => b.generationConfig.maxOutputTokens],
    ["ollama", (b) => b.options.num_predict],
  ]) {
    const key = provider.toUpperCase();
    for (const variable of [key + "_MODEL", key + "_API_KEY"]) {
      const old = process.env[variable];
      process.env[variable] = "fixture";
      t.after(() => {
        if (old === undefined) delete process.env[variable];
        else process.env[variable] = old;
      });
    }
    const q = quote("retry", { provider, model: "fixture" });
    const bill = budget.reserve(host, q, "retry", q.llm);
    actual = null;
    await assert.rejects(
      structured({
        ...q.llm,
        instructions: "Edit",
        input: "{}",
        schema: { type: "object" },
        execution: bill.execution(0),
      }),
      /completed/,
    );
    assert.equal(find(actual), 256);
  }
});
