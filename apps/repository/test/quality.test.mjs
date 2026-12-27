import { test } from "node:test";
import assert from "node:assert/strict";
import {
  qualityPlan,
  namingFindings,
  guidance,
  formatFindings,
  linkFinding,
} from "../lib/quality.mjs";

test("discovers locked scripts, scoped conventions, lint and CI sources without running them", () => {
  const files = {
    "pnpm-lock.yaml": "lock",
    "package.json": JSON.stringify({
      devDependencies: { eslint: "9.39.1" },
      scripts: { test: "node run-tests.cjs", deploy: "dangerous release" },
    }),
    "client/package.json": JSON.stringify({
      devDependencies: { vitest: "3.2.4" },
      scripts: {
        test: "vitest run --config vitest.config.ts",
        build: "vue-tsc",
      },
    }),
    "eslint.config.mjs": "throw Error('source must not run')",
    ".github/workflows/publish.yml": "run: deploy",
    "client/AGENTS.md":
      "# Code\n- Vue components and views use PascalCase.\n- Name variables in a way you like.",
  };
  const plan = qualityPlan("/dev/null", Object.keys(files), (_, p) => files[p]);
  assert.equal(plan.manager, "pnpm");
  assert(plan.checks.some((c) => c.id === "package.json:test"));
  assert(
    plan.checks.some(
      (c) =>
        c.id === "client/package.json:focused" &&
        c.runnerConfig === "vitest.config.ts",
    ),
  );
  assert(plan.checks.some((c) => c.kind === "Lint" && c.direct));
  assert(!plan.checks.some((c) => c.name === "deploy"));
  assert.deepEqual(plan.workflow, [".github/workflows/publish.yml"]);
  assert.equal(guidance(plan, ["server/main.ts"]).length, 0);
  assert.equal(guidance(plan, ["client/views/Bad.vue"]).length, 1);
  assert.equal(
    namingFindings(plan, [
      "client/views/bad_view.vue",
      "client/views/ValidView.vue",
      "server/views/other_view.vue",
    ])[0].code,
    "PascalCase",
  );
  assert.equal(
    namingFindings(plan, [
      "client/views/ValidView.vue",
      "server/views/other_view.vue",
    ]).length,
    0,
  );
});

test("parses real diagnostic formats and links failures without keeping raw output", () => {
  const files = new Set([
    "client/components/Thing.vue",
    "server/src/handler.ts",
    "server/test/route.test.ts",
    "x/test/ambiguous.test.ts",
    "y/test/ambiguous.test.ts",
  ]);
  const log = [
    "/copy/client/components/Thing.vue",
    "  12:9  error  sensitive value from stdout  @typescript-eslint/naming-convention",
    "server/src/handler.ts(17,3): error TS2322: raw message",
    " FAIL  test/route.test.ts > cannot rename",
    " ❯ test/route.test.ts:65:17",
    " FAIL  test/ambiguous.test.ts > anything",
    "/another/place/index.ts:1:1: E123",
  ].join("\n");
  const rows = formatFindings(log, files, "/copy");
  assert.deepEqual(rows, [
    {
      file: "client/components/Thing.vue",
      line: 12,
      code: "@typescript-eslint/naming-convention",
    },
    { file: "server/src/handler.ts", line: 17, code: "TS2322" },
    { file: "server/test/route.test.ts", line: 65, code: null },
  ]);
  const graph = { nodes: [{ id: "D1", paths: ["server/src/handler.ts"] }] };
  assert.deepEqual(
    linkFinding(graph, rows[2], [{ file: rows[2].file, via: rows[1].file }])
      .nodes,
    ["D1"],
  );
  assert.deepEqual(linkFinding(graph, rows[0], []).nodes, []);
});
