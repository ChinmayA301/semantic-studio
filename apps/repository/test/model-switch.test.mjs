import test from "node:test";
import assert from "node:assert/strict";
import { catalog, selection, usageFor } from "../lib/models.mjs";
import { structured } from "../lib/providers.mjs";
import { generateFiles } from "../lib/file-response.mjs";
import { impactPreview } from "../public/decision-model.js";

test("owner model choices are allowlisted and never expose server credentials", async (t) => {
  Object.assign(process.env, {
    SS_CLAUDE: "1",
    SS_CODEX: "1",
    GEMINI_API_KEY: "test-credential",
    GEMINI_MODELS: "first, second",
    OLLAMA_MODEL: "local:8b",
  });
  assert(!JSON.stringify(catalog()).includes("test-credential"));
  for (const provider of ["codex", "claude", "gemini", "ollama"])
    assert(catalog().find((c) => c.id === provider).enabled);
  assert.throws(() => selection({ provider: "codex", model: "--config" }));
  assert.throws(() => selection({ provider: "claude", model: "not-an-alias" }));
  assert.throws(() => selection({ provider: "custom", model: "first" }));
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    seen.push(String(url));
    return Response.json({
      candidates: [{ content: { parts: [{ text: "{}" }] } }],
      usageMetadata: {
        promptTokenCount: 2,
        candidatesTokenCount: 3,
        thoughtsTokenCount: 1,
      },
    });
  });
  const usage = [];
  await Promise.all(
    ["first", "second"].map((model) =>
      structured({
        provider: "gemini",
        model,
        input: "synthetic",
        instructions: "Return JSON",
        schema: { type: "object" },
        onUsage: (v) => usage.push(v),
      }),
    ),
  );
  assert.match(seen[0], /first:generateContent$/);
  assert.match(seen[1], /second:generateContent$/);
  assert.equal(usage[0].output_tokens, 4);
  assert.equal(
    usageFor("claude", {
      usage: {
        input_tokens: 3,
        cache_read_input_tokens: 10,
        cache_creation_input_tokens: 1,
      },
    }).input_tokens,
    14,
  );
});
test("structured developers emit scoped edits atomically and honor cancellation", async () => {
  const events = [],
    ctl = new AbortController();
  const run = (answer) =>
    generateFiles(
      { "a.js": "old", "b.js": "", "private.js": "excluded" },
      "task",
      (...item) => events.push(item),
      ctl.signal,
      {
        llm: { provider: "claude", model: "sonnet" },
        scope: ["a.js", "b.js"],
        instructions: "edit",
      },
      async (request) => {
        assert(!request.input.includes("excluded"));
        return JSON.stringify(answer);
      },
    );
  const ok = { file0: "new", file1: "next", summary: "edited" };
  await assert.rejects(run({ ...ok, file1: "" }));
  await assert.rejects(run({ ...ok, path: "elsewhere" }));
  assert(!events.some(([kind]) => kind === "file"));
  await run(ok);
  assert.deepEqual(
    events.filter(([k]) => k === "file").map((x) => x[1]),
    ["a.js", "b.js"],
  );
  ctl.abort();
  await assert.rejects(run(ok));
  assert.equal(events.filter(([k]) => k === "file").length, 2);
});
test("retains original expectations and exposes the priority regression", () => {
  const s = {
    app: {
      title: "Escalate",
      rules: [
        { field: "idle", op: ">=", value: 180, result: "inspect" },
        { field: "attempts", op: ">=", value: 3, result: "retry" },
      ],
      fallback: "wait",
    },
    nodes: [{ id: "D1" }, { id: "D2" }, { id: "D3" }],
    checks: [
      { input: { idle: 179, attempts: 2 }, expected: "wait" },
      { input: { idle: 190, attempts: 3 }, expected: "inspect" },
    ],
  };
  const d = structuredClone(s);
  d.app.rules[1].value = 2;
  assert.equal(impactPreview(s, d).changes.length, 1);
  d.app.rules.reverse();
  d.nodes = [s.nodes[1], s.nodes[0], s.nodes[2]];
  d.checks.pop();
  const out = impactPreview(s, d);
  assert.equal(out.changes.length, 2);
  assert.equal(out.changes[1].before.node, "D1");
  assert.equal(out.changes[1].after.node, "D2");
  assert.equal(out.changes[1].unpinned, true);
  assert.equal(impactPreview(s, s).changes.length, 0);
});
