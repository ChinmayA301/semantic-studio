import test from "node:test";
import assert from "node:assert/strict";
import { revision, blockers, judge, reviewKey } from "../lib/decisions.mjs";
import { readBrief } from "../lib/workflow-link.mjs";
import { starter, results } from "../public/decision-model.js";

const files = ["code.ts", "api.py"];
const definition = {
  ...starter(),
  nodes: [
    { id: "D1", paths: files },
    { id: "D2", paths: ["api.py"] },
    { id: "D3", paths: ["code.ts"] },
  ],
};
test("a decision digest binds ordered outcomes, links, checks and revision to review", () => {
  const graph = revision(definition, files, null, "owner");
  const next = structuredClone(graph);
  next.app.rules[0].value = 1;
  const updated = revision(next, files, graph, "owner");
  assert.equal(updated.version, 2);
  assert.notEqual(graph.digest, updated.digest);
  assert.notEqual(
    reviewKey({ graph }, "patch"),
    reviewKey({ graph: updated }, "patch"),
  );
  assert.deepEqual(blockers({ graph }), []);
  assert.deepEqual(
    results(updated).map((c) => c.passed),
    [true, false, true],
  );
  assert.equal(blockers({ graph: updated }).length, 1);
  assert.throws(
    () => revision(definition, [...files, "other"], null, "owner"),
    /decision link/,
  );
  assert.throws(
    () =>
      revision(
        {
          ...definition,
          nodes: [...definition.nodes.slice(0, 2), definition.nodes[0]],
        },
        files,
        null,
        "owner",
      ),
    /unique/,
  );
});
test("observed behavior ignores old responses and invalidates a live gate on a file edit", () => {
  const graph = revision(
    { ...definition, probe: { path: "/api/result", field: "status" } },
    files,
    null,
    "owner",
  );
  const r = { graph, events: [] };
  const item = {
    to: "App",
    rev: 0,
    graph: 1,
    status: 200,
    path: "/api/result",
  };
  const body = { change: 2, status: "Changed", secret: "ignored" };
  assert.equal(judge(r, { ...item, graph: 0 }, body), null);
  assert.equal(judge(r, { ...item, to: "Other origin" }, body), null);
  assert.equal(judge(r, item, { ...body, status: "Unchanged" }).passed, false);
  r.live = judge(r, item, body);
  assert.equal(r.live.node, "D1");
  assert(!JSON.stringify(r.live).includes("ignored"));
  assert.deepEqual(blockers(r), []);
  r.events.push({ file: "code.ts" });
  assert.equal(judge(r, item, body), null);
  assert.equal(blockers(r).length, 1);
});
test("external workflow import keeps a draft pin and ignores model instructions", () => {
  const w = {
    schemaVersion: "studio-workflow/1",
    id: "wf_a",
    version: 1,
    intent: "Review a draft",
    steps: [
      {
        id: "prepare_draft",
        kind: "model",
        config: { instruction: "discard" },
      },
    ],
    sampleInput: {
      brief: JSON.stringify({
        objective: "Review a draft",
        venture_workflow_id: "wf_a",
        policy:
          "Draft only. Do not send, deploy, publish or change external accounts.",
      }),
    },
  };
  assert(!JSON.stringify(readBrief({ workflow: w })).includes("discard"));
  assert.throws(() => readBrief({ workflow: { ...w, intent: "changed" } }));
});
