import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { repository } from "../lib/repository.mjs";
import { branch } from "../lib/checkouts.mjs";
import { judge, materialize } from "../lib/decisions.mjs";
import { workerContract } from "../public/assurance.js";

const owner = { role: "owner", name: "builder" };
const reviewer = { role: "reviewer", name: "reviewer" };
const spec = {
  intent: "Escalate a stalled worker first, then check the retry count.",
  contract: "Evaluate the worker policy for its active job.",
  graph: {
    app: {
      title: "Escalation",
      rules: [
        {
          field: "idleSeconds",
          op: ">=",
          value: 180,
          result: "Inspect stalled worker",
        },
        { field: "attempts", op: ">=", value: 3, result: "Review retry limit" },
      ],
      fallback: "Continue monitoring",
    },
    checks: workerContract().checks,
    nodes: ["D1", "D2", "D3"].map((id) => ({
      id,
      paths: ["service.js", "screen.js"],
    })),
  },
  API: { task: "Use the policy", paths: ["service.js"] },
  Interface: { task: "Show the outcome", paths: ["screen.js"] },
};

async function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "studio-contract-")));
  const db = new DatabaseSync(":memory:");
  const repo = "demo",
    root = join(base, repo);
  mkdirSync(root);
  const org = {
    current: () => ({ policyId: 1, rules: { independent: true } }),
    meter: () => ({ input: 0, output: 0 }),
    budget() {},
    log() {},
  };
  const options = {
    base,
    db,
    org,
    event() {},
    reviewer: async ({ input }) => {
      const packet = JSON.parse(input);
      assert.deepEqual(packet.decision.approved, workerContract());
      assert.match(packet.patch, /contract\.test\.mjs/);
      return JSON.stringify({
        pass: true,
        summary: "Local fixture reviewer",
        flow: [],
      });
    },
  };
  const room = repository(options);
  t.after(() => {
    room.stopAll();
    db.close();
    rmSync(base, { recursive: true, force: true });
  });
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: root, stdio: "pipe" },
    );
  git("init", "-b", branch);
  for (const file of ["service.js", "screen.js"])
    writeFileSync(join(root, file), "// base\n");
  git("add", "service.js", "screen.js");
  git("commit", "-m", "base");
  const github = "https://github.com/example/demo";
  git("remote", "add", "origin", github + ".git");
  db.prepare("insert into repo_sources values(?,?,?)").run(
    repo,
    github,
    "main",
  );
  const { id } = await room.action(owner, {
    repo,
    op: "draft",
    parent: null,
    spec: structuredClone(spec),
  });
  const call = (op, data = {}, actor = owner) =>
    room.action(actor, { op, repo, id, version: 1, ...data });
  const submit = (data = {}) =>
    call("submitContract", {
      previous: null,
      pending: null,
      contract: workerContract(),
      reason: "Worker escalation requirement",
      ...data,
    });
  const approve = (digest, actor = reviewer, version = 1) =>
    call("approveContract", { digest, version }, actor);
  async function edit(version = 1) {
    const { run } = await call("state");
    for (const role of ["API", "Interface"]) {
      const path = spec[role].paths[0];
      const value =
        role === "API"
          ? `export { decide } from './semantic-studio/${id}/decision.mjs'\n`
          : "export const label = (out) => out.result\n";
      await call("edit", {
        version,
        role,
        path,
        before: run.files[path],
        value,
      });
    }
  }
  return { call, submit, approve, edit, id, root, options };
}

test("new runs require a separate reviewer and bind approval to a precise proposal", async (t) => {
  const { call, submit, approve, edit, options } = await setup(t);
  await edit();
  await assert.rejects(call("review"), /contract/i);
  const { digest } = await submit();
  await assert.rejects(approve(digest, owner), /separate/);
  await assert.rejects(
    approve(digest, { role: "reviewer", name: owner.name }),
    /separate/,
  );
  await assert.rejects(
    approve(digest, { role: "builder", name: "agent" }),
    /separate/,
  );
  await assert.rejects(submit(), /changed/);
  await assert.rejects(call("review"), /awaits/);
  const next = await submit({
    pending: digest,
    reason: "Clarified trigger source",
  });
  await assert.rejects(approve(digest), /Stale/);
  await approve(next.digest);
  await assert.rejects(approve(next.digest), /Stale/);
  const fresh = repository(options);
  const persisted = await fresh.action(owner, { repo: "demo", op: "state" });
  fresh.stopAll();
  assert.deepEqual(persisted.blockers, []);
  assert.equal(persisted.run.protection.approved.reviewer, reviewer.name);
  assert.equal(persisted.run.protection.approved.digest, next.digest);
  assert.equal(persisted.report.samples, 35);
  assert.equal(persisted.report.compiler.samples, 35);
  assert.ok(persisted.report.compiler.irHash);
  const second = await call("draft", {
    parent: persisted.run.id,
    spec: { ...structuredClone(spec), protection: persisted.run.protection },
  });
  const another = await call("state", { id: second.id });
  assert.equal(another.run.protection?.approved, undefined);
  assert.match(another.blockers.join(" "), /contract/i);
  await assert.rejects(
    call("approveContract", { id: second.id, digest: next.digest }, reviewer),
    /Stale/,
  );
});

test("revision cannot erase an approved example, reuse an old review or silently weaken the retry rule", async (t) => {
  const { call, submit, approve, edit } = await setup(t);
  const { digest } = await submit();
  await approve(digest);
  await edit();
  await call("review");
  const priorDigest = (await call("state")).run.review.digest;
  const pending = await submit({ previous: digest });
  const graph = structuredClone(spec.graph);
  graph.checks.pop();
  graph.app.rules[1].op = "==";
  await call("revise", { graph, intent: spec.intent, contract: spec.contract });
  await assert.rejects(approve(pending.digest, reviewer, 2), /Stale|current/);
  await edit(2);
  const check = await call("assurance");
  assert.match(check.blockers.join(" "), /removed or rewritten/);
  assert.ok(
    check.report.findings.some(
      (x) => x.input.idleSeconds === 60 && x.input.attempts === 4,
    ),
  );
  await assert.rejects(call("review", { version: 2 }), /removed or rewritten/);
  await assert.rejects(
    call("apply", { digest: priorDigest }, reviewer),
    /exact diff/,
  );
  const { run: next } = await call("state");
  assert.equal(next.protection.approved.digest, digest);
  assert.equal(next.review, null);
  await call("revise", {
    version: 2,
    graph: structuredClone(spec.graph),
    intent: "Different objective",
    contract: spec.contract,
  });
  assert.match(
    (await call("assurance")).blockers.join(" "),
    /fresh contract approval/,
  );
});

test("unmapped edits block apply, a clean temporary checkout receives the exact reviewed patch and runnable CI", async (t) => {
  const { call, submit, approve, edit, root, id } = await setup(t);
  await approve((await submit()).digest);
  await edit();
  await call("review");
  const { run } = await call("state");
  const data = { digest: run.review.digest };
  const extra = join(root, "unexpected.js");
  writeFileSync(extra, "// unrelated\n");
  assert.deepEqual((await call("assurance")).evidence.unmapped, [
    "unexpected.js",
  ]);
  await assert.rejects(call("apply", data, reviewer), /without decision links/);
  const dir = join(root, "semantic-studio", id);
  assert.equal(existsSync(dir), false);
  rmSync(extra);
  await assert.rejects(call("apply", data), /Independent/);
  await call("apply", data, reviewer);
  const applied = await call("state");
  assert.equal(applied.run.status, "applied");
  assert.deepEqual(applied.evidence.failures, []);
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, "contract.json"))),
    workerContract(),
  );
  // Only compiler-owned outputs from this isolated synthetic fixture run here.
  const ci = (...files) =>
    execFileSync(process.execPath, ["--test", ...files], {
      cwd: dir,
      stdio: "pipe",
      env: {},
    });
  ci("contract.test.mjs", "decision.test.mjs");
  const broken = structuredClone(run.graph);
  broken.app.rules[1].op = "==";
  writeFileSync(
    join(dir, "decision.mjs"),
    materialize(broken, id)["semantic-studio/" + id + "/decision.mjs"],
  );
  ci("decision.test.mjs");
  assert.throws(
    () => ci("contract.test.mjs"),
    (err) => err.status === 1 && /attempts/.test(err.stdout.toString()),
  );
  assert.deepEqual((await call("assurance")).evidence.drift, [
    "semantic-studio/" + id + "/decision.mjs",
  ]);
});

test("a matching result from the wrong job or a response without identities cannot clear a protected probe", () => {
  const approved = workerContract();
  const graph = {
    ...spec.graph,
    version: 1,
    probe: { field: "result", path: "/check" },
  };
  const run = {
    events: [],
    graph,
    protection: { approved: { contract: approved } },
  };
  const item = { to: "App", graph: 1, rev: 0, path: "/check", status: 200 };
  const { input, bindings } = structuredClone(approved.witnesses[0]);
  const payload = { ...input, result: "Review retry limit" };
  assert.equal(judge(run, item, payload).passed, false);
  assert.equal(judge(run, item, { ...payload, bindings }).passed, true);
  bindings.owners.attempts = "j-2";
  const mismatch = judge(run, item, { ...payload, bindings });
  assert.equal(mismatch.passed, false);
  assert.match(mismatch.reason, /activeJob/);
});

test("a deep branch and an observed API response must satisfy the requirement even when graph and service agree", async () => {
  const { assess, proposedContract } = await import("../public/assurance.js");
  const rules = Array.from({ length: 10 }, (_, i) => ({
    field: "f" + i,
    op: i < 9 ? "<=" : ">=",
    value: i < 9 ? 0 : 1,
    result: i < 9 ? "Good" : "Miss",
  }));
  const input = Object.fromEntries(rules.map((r) => [r.field, 0]));
  const graph = {
    app: { title: "Wide", rules, fallback: "Good" },
    version: 1,
    nodes: [...rules, null].map((_, i) => ({ id: "D" + (i + 1) })),
    checks: [{ input, expected: "Good" }],
    probe: { field: "result", path: "/check" },
  };
  const c = proposedContract(graph);
  Object.values(c.fields).forEach((f) => (f.type = "integer"));
  c.properties.push({
    name: "Protect every positive count",
    when: [{ field: "f0", op: ">=", value: 0 }],
    expected: "Good",
  });
  assert(assess(graph, c).findings.length);
  const row = {
    ...Object.fromEntries(rules.map((r) => [r.field, 9137])),
    result: "Miss",
  };
  const run = {
    graph,
    events: [],
    protection: { approved: { digest: "v2", contract: c } },
  };
  const item = {
    graph: 1,
    rev: 0,
    to: "App",
    path: "/check",
    status: 200,
    approval: "v1",
  };
  assert.equal(judge(run, item, row), null);
  const verdict = judge(run, { ...item, approval: "v2" }, row);
  assert.equal(verdict.passed, false);
  assert.match(verdict.reason, /Protect every positive count/);
});

test("the exported guard checks supplied units, instance joins and count bounds", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ss-guard-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const c = workerContract();
  const files = materialize(
    { ...spec.graph, version: 1, digest: "1".repeat(64) },
    "test",
    c,
  );
  for (const [path, data] of Object.entries(files))
    writeFileSync(join(dir, path.split("/").at(-1)), data);
  const { decideChecked } = await import(
    new URL("file://" + dir + "/checked.mjs")
  );
  const { input, bindings } = structuredClone(c.witnesses[0]);
  const units = { idleSeconds: "seconds", attempts: "attempts" };
  assert.equal(decideChecked(input, { bindings, units }).covered, true);
  assert.throws(
    () =>
      decideChecked(input, {
        bindings,
        units: { ...units, idleSeconds: "ms" },
      }),
    /seconds/,
  );
  assert.throws(
    () => decideChecked({ ...input, attempts: 1.5 }, { bindings }),
    /integer/,
  );
  assert.throws(() => decideChecked(input), /bindings/);
  bindings.owners.attempts = "j-2";
  assert.throws(() => decideChecked(input, { bindings }), /activeJob/);
});

test("compact review sends both developer diffs and binds the complete generated patch", async (t) => {
  const { call, submit, approve, edit, options } = await setup(t);
  await approve((await submit()).digest);
  await edit();
  await call("review");
  const full = (await call("state")).run;
  const original = full.events.findLast((e) => e.input?.patch).input;
  options.org.spending = { reserve: () => ({ compact: true }) };
  // Exercise the same repository handler with the compact setting enabled.
  const room = repository({
    ...options,
    reviewer: async ({ input }) => {
      const packet = JSON.parse(input);
      assert.deepEqual(
        packet.locallyVerifiedGeneratedFiles,
        Object.keys(full.generated),
      );
      assert.equal(packet.patch, Object.values(full.patches).join(""));
      assert.deepEqual(packet.decision, original.decision);
      assert.match(packet.patch, /screen.js/);
      assert.match(packet.patch, /service.js/);
      assert(input.length < JSON.stringify(original).length);
      return JSON.stringify({
        pass: true,
        summary: "Reduced fixture",
        flow: [],
      });
    },
  });
  try {
    await room.action(owner, {
      op: "review",
      repo: "demo",
      id: full.id,
      version: 1,
    });
    const next = await room.action(owner, {
      op: "state",
      repo: "demo",
      id: full.id,
    });
    assert.equal(next.run.review.summary, "Reduced fixture");
    assert.equal(next.run.review.digest, full.review.digest);
  } finally {
    room.stopAll();
  }
});
