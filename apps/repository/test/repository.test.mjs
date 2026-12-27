import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { repository, scopes, diff } from "../lib/repository.mjs";

test("worker ownership is exclusive and always limited to the supplied Git paths", () => {
  const assignments = {
    intent: "test",
    contract: "flow",
    API: { paths: ["a.py"], task: "edit" },
    Interface: { paths: ["b.ts"], task: "adapt" },
  };
  assert.deepEqual(scopes(assignments, ["a.py", "b.ts"]), ["a.py", "b.ts"]);
  assert.throws(() => scopes(assignments, ["a.py"]));
  assignments.Interface.paths = ["a.py"];
  assert.throws(() => scopes(assignments, ["a.py", "b.ts"]));
});
test("generated patch applies to its own snapshot, never over a conflicting local edit", () => {
  const cwd = mkdtempSync(join(tmpdir(), "studio-patch-test-"));
  try {
    const f = join(cwd, "a.py"),
      input = diff("a.py", "old\n", "new\n");
    const apply = () =>
      execFileSync("git", ["apply", "-"], {
        cwd,
        input,
        stdio: ["pipe", "pipe", "pipe"],
      });
    writeFileSync(f, "conflict\n");
    assert.throws(apply);
    assert.equal(readFileSync(f, "utf8"), "conflict\n");
    writeFileSync(f, "old\n");
    apply();
    assert.equal(readFileSync(f, "utf8"), "new\n");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
test("review locks are bound to the exact draft, independent reviewer and role", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE repo_runs(id TEXT PRIMARY KEY,snapshot TEXT)");
  db.prepare("INSERT INTO repo_runs VALUES(?,?)").run(
    "test",
    JSON.stringify({
      id: "test",
      actor: "owner",
      status: "draft",
      files: { "a.py": "text" },
      original: { "a.py": "base" },
      agents: { API: { paths: ["a.py"] } },
      patches: { "a.py": "new" },
      events: [],
      review: { pass: true, digest: "wrong" },
    }),
  );
  const org = {
    current: () => ({ rules: { independent: true } }),
    log: () => {},
  };
  const room = repository({ org, db, event: () => {} });
  const host = { name: "owner", role: "owner" },
    reviewer = { name: "tester", role: "reviewer" };
  const request = { id: "test", op: "apply", digest: "wrong" };
  await assert.rejects(room.action(host, request), /Independent/);
  await assert.rejects(room.action(reviewer, request), /exact diff/);
  const edit = {
    op: "edit",
    id: "test",
    role: "API",
    path: "a.py",
    before: "text",
    value: "updated",
  };
  await assert.rejects(room.action(reviewer, edit), /host/);
  await room.action(host, edit);
  await assert.rejects(room.action(host, edit), /stale/);
  const snapshot = JSON.parse(
    db.prepare("SELECT snapshot FROM repo_runs").get().snapshot,
  );
  assert.equal(snapshot.review, null);
  assert.equal(snapshot.files["a.py"], "updated");
  db.close();
});
