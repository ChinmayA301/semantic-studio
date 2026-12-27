import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate, execute } from "../lib/runtime.mjs";
const { files } = JSON.parse(
  readFileSync(new URL("../keydesk.json", import.meta.url)),
);
const req = { resource: "Inventory", reason: "Report" };
test("Codex inbox traces the complete lifecycle and denies before reading storage", () => {
  validate(files);
  let rows = [],
    writes = 0;
  function call(route, role, input) {
    const steps = [];
    const result = execute(
      files,
      route,
      role,
      input,
      () => rows,
      (x) => {
        rows = x;
        writes++;
      },
      steps,
    );
    return { ...result, steps };
  }
  assert.equal(call("POST /requests", "member", {}).status, 400);
  assert.equal(call("POST /requests", "member", req).status, 201);
  const id = rows[0].id;
  const denied = call("POST /approve", "member", { id });
  assert.equal(denied.status, 403);
  assert.deepEqual(
    denied.steps.map((s) => s.layer),
    ["ui.html", "api.json", "permissions.js"],
  );
  assert.equal(writes, 1);
  assert.equal(call("POST /approve", "reviewer", { id }).status, 200);
  assert.equal(call("POST /approve", "reviewer", { id }).status, 409);
  assert.equal(writes, 2);
  assert.equal(
    call("GET /requests", "member", {}).body.items[0].status,
    "approved",
  );
});
test("reject invalid code, host access and writes on reads", () => {
  assert.throws(() => validate({ ...files, "backend.js": "function handle(" }));
  assert.throws(() =>
    validate({ ...files, "api.json": '{"GET /hello?x":"bad"}' }),
  );
  const run = (code) =>
    execute(
      { ...files, "backend.js": code },
      "GET /requests",
      "member",
      {},
      () => [],
      () => assert.fail("database mutation"),
      [],
    );
  assert.throws(() => run("function handle(){return process.env}"), /process/);
  assert.throws(
    () => run("function handle(){return {status:200,body:{},rows:[]}}"),
    /POST/,
  );
  assert.throws(() => run("function handle(){while(true){}}"), /interrupted/);
});
