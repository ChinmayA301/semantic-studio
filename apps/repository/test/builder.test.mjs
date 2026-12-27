import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { run } from "../public/engine.js";
import { signals } from "../public/signals.js";
process.env.STUDIO_PROJECTS = await mkdtemp(join(tmpdir(), "studio-tests-"));
const { save, compileFiles, history, folder } =
  await import("../lib/builder.mjs");
test.after(() => rm(folder, { force: true, recursive: true }));
const app = {
  title: "Review",
  rules: [
    { field: "Permissions changed", op: "==", value: true, result: "Security" },
    { field: "Files changed", op: ">=", value: 2, result: "Team" },
  ],
  fallback: "Standard",
};
const input = signals(["api/roles.ts", "db/schema.sql"]).values;
const checks = [{ input, expected: "Security" }];
test("Git hints feed typed decisions, priority and boundary", () => {
  assert.equal(run(app, input).result, "Security");
  assert.equal(run(app, signals(["x", "y"]).values).result, "Team");
  assert.equal(run(app, signals([]).values).result, "Standard");
  assert.throws(() => run(app, { "Files changed": "2" }));
  assert.throws(() =>
    compileFiles({ ...app, rules: [...app.rules].reverse() }, checks),
  );
});
test("export escapes closing scripts", () => {
  const html = compileFiles(
    { ...app, title: "</script><script>alert(1)</script>" },
    [],
  )["index.html"];
  assert.equal(html.match(/<script>/g).length, 1);
});
test("saved app runs independently and stale saves cannot overwrite it", async () => {
  const item = await save({ app, checks }, () => {});
  execFileSync(process.execPath, ["--test", "decision.test.mjs"], {
    cwd: join(folder, item.id),
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  const next = { app, checks, project: item.project, parent: item.id };
  await save(next, () => {});
  await assert.rejects(
    save(next, () => {}),
    /newer revision/,
  );
  assert.equal((await history()).length, 2);
});
