import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  realpathSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { branch } from "../lib/checkouts.mjs";
import { evidence } from "../lib/evidence.mjs";
import { adapters } from "../lib/decision-adapters.mjs";
import { materialize, revision, judge } from "../lib/decisions.mjs";
import { diff } from "../lib/repository.mjs";
import { impact } from "../lib/impact.mjs";
import { starter } from "../public/decision-model.js";

const id = "9fd2565c-69a2-439c-8dbb-ba268d9b6fe4";
function fixture(mission = false) {
  const paths = mission
    ? ["studio-policy.mjs", "studio-policy.test.mjs"]
    : ["caller.js", "handler.py"];
  const graph = revision(
    {
      ...starter(),
      nodes: ["D1", "D2", "D3"].map((k) => ({ id: k, paths })),
    },
    paths,
    null,
    "owner",
  );
  const texts = mission
    ? adapters(id, graph)
    : ["fetch('/api/check?key=hidden')\n", "app.get('/api/check')\n"];
  const files = Object.fromEntries(paths.map((path, i) => [path, texts[i]]));
  const original = Object.fromEntries(paths.map((path) => [path, ""]));
  const agents = {
    API: { paths: [paths[0]] },
    Interface: { paths: [paths[1]] },
  };
  const artifacts = materialize(graph, id);
  const additions = (collection) =>
    Object.fromEntries(
      Object.entries(collection).map(([path, text]) => [
        path,
        diff(path, "", text, true),
      ]),
    );
  return {
    id,
    graph,
    mission: mission ? { task_id: id } : undefined,
    original,
    files,
    created: paths,
    artifacts,
    patches: additions(files),
    generated: additions(artifacts),
    agents,
    events: [],
    status: "draft",
  };
}
function checkout(t, run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "studio-evidence-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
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
      { cwd: root, encoding: "utf8", stdio: "pipe" },
    ).trim();
  git("init", "-b", branch);
  writeFileSync(join(root, "unchanged.py"), "# initial\n");
  git("add", "unchanged.py");
  git("commit", "-m", "base");
  run.head = git("rev-parse", "HEAD");
  return { root, git };
}
test("declared bindings never turn heuristic source matches into proof", () => {
  const run = fixture();
  const rows = impact(run);
  const report = evidence(run, { impact: rows });
  assert.deepEqual(report.failures, []);
  assert.equal(report.verified.length, 6);
  assert.ok(!JSON.stringify(report).includes("hidden"));
  const { relationships } = report;
  assert.ok(
    relationships.some((e) => e.kind === "Unknown" && e.to === "caller.js"),
  );
  assert.ok(
    relationships.some(
      (e) => e.kind === "Declared" && e.from === "D1" && e.to === "caller.js",
    ),
  );
  assert.ok(
    relationships.some(
      (e) =>
        e.kind === "Inferred" &&
        e.to === "/api/check" &&
        e.source.includes("caller.js:1"),
    ),
  );
  run.previous = { "handler.py": "app.get('/abandoned')" };
  assert.ok(
    evidence(run).relationships.some(
      (e) => e.kind === "Stale" && e.source.includes("previous draft"),
    ),
  );
  run.files["extra.ts"] = "extra";
  assert.deepEqual(evidence(run).unmapped, ["extra.ts"]);
});
test("trusted mission adapters, tests and generated additions checked against the actual patch bytes", () => {
  const run = fixture(true);
  const check = () => evidence(run);
  assert.deepEqual(check().failures, []);
  assert.equal(check().verified.length, 8);
  const path = "semantic-studio/" + id + "/decision.mjs";
  const tests = "semantic-studio/" + id + "/decision.test.mjs";
  run.artifacts[path] += "throw Error('never executed')\n";
  run.generated[tests] = run.generated[tests].replace("test(", "skip(");
  run.files["studio-policy.mjs"] = "throw Error('never executed')\n";
  run.patches["studio-policy.test.mjs"] += "+unexpected\n";
  assert.deepEqual(check().drift, [
    path,
    tests,
    "studio-policy.mjs",
    "studio-policy.test.mjs",
  ]);
  const alternate = fixture(false);
  alternate.files["studio-policy.mjs"] = "custom";
  assert.ok(!evidence(alternate).drift.includes("studio-policy.mjs"));
});
test("live outcomes are tied to graph version and code edit count", () => {
  const run = fixture();
  run.graph.probe = { path: "/api/check", field: "status" };
  const item = {
    to: "App",
    method: "GET",
    path: "/api/check",
    rev: 0,
    graph: 1,
    status: 200,
  };
  const verdict = (status) => judge(run, item, { change: 2, status });
  const check = () => evidence(run, { observation: { records: [item] } });
  assert.equal(check().runtime, "pending");
  run.live = verdict("Unchanged");
  assert.equal(check().runtime, "mismatch");
  assert.ok(check().failures.some((x) => x.includes("mismatch")));
  run.live = verdict("Changed");
  assert.equal(check().runtime, "match");
  run.events.push({ file: "caller.js" });
  assert.equal(check().runtime, "stale");
  assert.ok(
    check().relationships.some(
      (e) => e.from === "Browser" && e.kind === "Stale",
    ),
  );
});
test("poll detects tracked edits, staged renames, hidden paths and unrelated commits without writing", (t) => {
  const run = fixture();
  const { root, git } = checkout(t, run);
  const check = () => evidence(run, { root });
  assert.deepEqual(check().failures, []);
  writeFileSync(join(root, "unchanged.py"), "new\n");
  writeFileSync(join(root, "new file.py"), "extra\n");
  writeFileSync(join(root, ".private-name"), "do-not-export");
  let report = check();
  assert.deepEqual(report.unmapped, [
    "1 restricted path(s) hidden",
    "new file.py",
    "unchanged.py",
  ]);
  assert.doesNotMatch(JSON.stringify(report), /private-name|do-not-export/);
  git("mv", "unchanged.py", "moved.py");
  assert.ok(check().unmapped.includes("moved.py"));
  git("commit", "-m", "moved");
  report = check();
  assert.ok(report.unmapped.includes("unchanged.py"));
  assert.ok(report.failures.some((x) => x.includes("commit moved")));
  assert.equal(readFileSync(join(root, "moved.py"), "utf8"), "new\n");
});
test("detect a conflicting new file before apply, then audit the reviewed disk files after apply", (t) => {
  const run = fixture(true);
  const { root } = checkout(t, run);
  const check = () => evidence(run, { root });
  const path = join(root, "studio-policy.mjs");
  writeFileSync(path, "collision");
  assert.deepEqual(check().drift, ["studio-policy.mjs"]);
  rmSync(path);
  execFileSync("git", ["apply", "-"], {
    cwd: root,
    input: Object.values({ ...run.patches, ...run.generated }).join(""),
  });
  run.status = "applied";
  assert.deepEqual(check().failures, []);
  writeFileSync(path, "different");
  assert.deepEqual(check().drift, ["studio-policy.mjs"]);
});
