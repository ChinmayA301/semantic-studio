import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { githubIdentity } from "../lib/access.mjs";
import { organization } from "../lib/org.mjs";
import { evaluate, policy, initial } from "../lib/pipeline.mjs";
const owner = { name: "owner", role: "owner" },
  reviewer = { name: "other", role: "reviewer" },
  builder = { name: "dev", role: "builder" };
const rows = [
  {
    id: "1",
    resource: "Example",
    status: "approved",
    reason: "Restricted reason",
  },
  { id: "2", resource: "Ignored", status: "pending" },
];
const mock = () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE revisions (project TEXT, id INTEGER PRIMARY KEY, label TEXT)",
  );
  return organization(
    {
      db,
      latest: () => null,
      version: () => null,
    },
    { members: () => [] },
  );
};
test("active GitHub org and team are both required", async () => {
  const responses = async (states) =>
    githubIdentity("test", "company", "engineers", async (url) => ({
      ok: true,
      json: async () =>
        url.endsWith("/user")
          ? { id: 21, login: "sam" }
          : { state: states.shift() },
    }));
  assert.equal((await responses(["active", "active"])).id, 21);
  await assert.rejects(responses(["pending", "active"]));
  await assert.rejects(responses(["active", "pending"]));
});
test("field projection, type safety, restricted names and unique keys", () => {
  const r = evaluate(initial, rows, policy);
  assert.deepEqual(r.output, [{ request_id: "1", asset: "Example" }]);
  assert(r.allowed);
  assert(!evaluate(initial, [rows[0], rows[0]], policy).allowed);
  assert(
    !evaluate(
      { ...initial, fields: [{ ...initial.fields[0], source: "reason" }] },
      [rows[0]],
      policy,
    ).allowed,
  );
  assert(
    !evaluate(
      {
        ...initial,
        fields: [{ ...initial.fields[0], type: "boolean", transform: "copy" }],
      },
      rows,
      policy,
    ).allowed,
  );
});
test("independent approval releases an immutable snapshot exactly once", async () => {
  const org = mock(),
    act = org.action;
  await act(owner, {
    op: "policy",
    rules: { ...policy, independent: true },
    policyId: 1,
  });
  const { id } = await act(owner, {
    op: "submit",
    plan: initial,
    rows,
    planId: 1,
    policyId: 2,
  });
  const accept = { op: "decide", id, approve: true };
  await assert.rejects(act(owner, accept));
  await assert.rejects(act(builder, accept));
  await act(reviewer, accept);
  await assert.rejects(act(reviewer, accept));
  const state = await act(reviewer, { op: "state" });
  assert.equal(state.batches.length, 1);
  assert(!JSON.stringify(state).includes("Restricted reason"));
});
test("stale policy blocks a pending transfer and token admission respects the next call", async () => {
  const org = mock(),
    act = org.action;
  const { id } = await act(builder, {
    op: "submit",
    plan: initial,
    rows,
    planId: 1,
    policyId: 1,
  });
  await act(owner, {
    op: "policy",
    rules: { ...policy, maxTokens: 30 },
    policyId: 1,
  });
  await assert.rejects(act(reviewer, { op: "decide", id, approve: true }));
  await assert.rejects(
    act(builder, { op: "policy", rules: policy, policyId: 2 }),
  );
  org.log(owner, "test", "usage", {
    input_tokens: 21,
    cached_input_tokens: 10,
    output_tokens: 8,
  });
  org.budget();
  org.log(owner, "test", "usage", { input_tokens: 1, output_tokens: 0 });
  assert.throws(org.budget);
});
test("app authorization gate detects a member reaching storage", () => {
  const org = mock();
  const { files } = JSON.parse(
    readFileSync(new URL("../keydesk.json", import.meta.url)),
  );
  const data = { project: "draft", base: 0, files };
  assert.equal(org.stackSave(builder, data).status, "pending");
  files["permissions.js"] =
    'function authorize(){return {allow:true,reason:"all"}}';
  assert.equal(org.stackSave(builder, data).status, "blocked");
});
test("mapping preserves trim when applying case conversion", () => {
  const plan = structuredClone(initial);
  plan.fields[1].transform = "trim+upper";
  const records = [{ ...rows[0], resource: "   Header  " }];
  assert.equal(evaluate(plan, records, policy).output[0].asset, "HEADER");
});
test("downstream team consumes only the released batch and preserves its lineage", async () => {
  const { action } = mock();
  const first = await action(builder, {
    op: "submit",
    plan: initial,
    planId: 1,
    policyId: 1,
    rows,
  });
  await action(reviewer, { op: "decide", id: first.id, approve: true });
  const plan = {
    ...initial,
    from: initial.to,
    to: "Analytics",
    filter: "",
    equals: "",
    fields: [
      {
        source: "asset",
        target: "resource",
        type: "string",
        transform: "upper",
      },
    ],
  };
  const next = {
    op: "submit",
    plan,
    source: "batch:" + first.id,
    policyId: 1,
    planId: (await action(builder, { op: "state" })).planId,
    rows: [{ asset: "should be ignored" }],
  };
  await assert.rejects(
    action(builder, { ...next, plan: { ...plan, from: "Unrelated" } }),
  );
  const second = await action(builder, next);
  await action(reviewer, { op: "decide", id: second.id, approve: true });
  const { batches } = await action(builder, { op: "state" });
  assert.deepEqual(batches[0].batch, [{ resource: "EXAMPLE" }]);
  assert.equal(batches[0].source, "batch:" + first.id);
  assert.equal(batches[0].sender, initial.to);
});
test("required AI review cannot be bypassed by approving through the API", async () => {
  const org = mock();
  const { files } = JSON.parse(
    readFileSync(new URL("../keydesk.json", import.meta.url)),
  );
  await org.action(owner, {
    op: "policy",
    rules: { ...policy, codeReview: true },
    policyId: 1,
  });
  const { id } = org.stackSave(builder, { project: "draft", base: 0, files });
  await assert.rejects(
    org.action(reviewer, { op: "decide", id, approve: true }),
    /passing AI/,
  );
  await assert.rejects(
    org.action(owner, {
      op: "policy",
      rules: { ...policy, codeReview: true, ai: false },
      policyId: 2,
    }),
    /needs AI/,
  );
});
