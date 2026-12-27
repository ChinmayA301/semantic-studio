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
  symlinkSync,
  existsSync,
} from "node:fs";
import { repository, diff } from "../lib/repository.mjs";
import {
  githubUrl,
  candidate,
  branch,
  assertNew,
  source,
} from "../lib/checkouts.mjs";
import { localTarget, safePath } from "../lib/observe.mjs";
import { proposedContract } from "../public/assurance.js";
import { normalizeSpans } from "../lib/spans.mjs";
import { evidence } from "../lib/impact.mjs";

test("import accepts only canonical GitHub repository references and local observers", () => {
  for (const v of [
    "org/sample",
    "git@github.com:org/sample.git",
    "https://github.com/org/sample/",
  ])
    assert.equal(githubUrl(v), "https://github.com/org/sample");
  for (const v of [
    "https://user:fake@github.com/org/sample",
    "file:///tmp/x",
    "org/repo?ref=x",
    "org/..",
    "--upload-pack=/x",
    "https://example.org/org/r",
  ])
    assert.throws(() => githubUrl(v));
  for (const v of [
    "src/../.env",
    "x/id_rsa",
    "./data",
    "key.pem",
    "a/../../b",
    "__proto__",
    "x/.git/hooks",
    "nested/.env.local",
    "foo\\bar",
  ])
    assert.equal(candidate(v), false);
  assert.equal(
    localTarget("http://localhost:5884", 4182),
    "http://localhost:5884/",
  );
  for (const v of [
    "http://localhost:4182",
    "https://github.com",
    "http://localhost:5123/?token=secret",
    "file:///tmp",
  ])
    assert.throws(() => localTarget(v, 4182));
  assert.equal(safePath("/orders/1337", ["/orders/:id"]), "/orders/:id");
  assert.equal(safePath("/api/person/234", []), "/api/:part/:part");
});

test("backend adapter retains parent relationships, drops raw SQL, payloads and attributes", () => {
  const ids = { traceId: "a".repeat(32), spanId: "b".repeat(16) };
  const rows = normalizeSpans(
    {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  ...ids,
                  kind: 2,
                  attributes: [
                    {
                      key: "http.route",
                      value: { stringValue: "/api/orders/42" },
                    },
                  ],
                },
                {
                  ...ids,
                  spanId: "c".repeat(16),
                  parentSpanId: ids.spanId,
                  attributes: [
                    { key: "db.system", value: { stringValue: "postgresql" } },
                    {
                      key: "db.statement",
                      value: { stringValue: "SENSITIVE" },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    { at: 0, files: { a: 'app.get("/api/orders/:id")' }, events: [] },
  );
  assert.equal(rows[0].id, rows[1].parent);
  assert.equal(rows[0].target, "HTTP /api/orders/:id");
  assert.match(rows[1].target, /postgresql/);
  assert.doesNotMatch(JSON.stringify(rows), /SENSITIVE|orders\/42|a{32}/);
  assert.ok(evidence("fetch('/api/orders/\${id}')").size);
});

test("two concurrent worker writes, operator edits, live copies, and tokens stay within one checkout", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ss-source-")));
  const db = new DatabaseSync(":memory:");
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const org = {
    current: () => ({ policyId: 1, rules: {} }),
    meter: () => ({ input: 0, output: 0 }),
    budget: () => {},
    log: () => {},
  };
  const pending = {},
    events = [];
  const developer = async (files, input, emit) =>
    new Promise((done) => {
      pending[JSON.parse(input).role] = { emit, done };
    });
  const options = {
    db,
    org,
    event: (...e) => events.push(e),
    base: dir,
    previewBase: join(dir, "copies"),
    developer,
    reviewer: async ({ input }) => {
      const packet = JSON.parse(input);
      assert.equal(packet.decision.version, 1);
      assert(packet.patch.includes("decision.test.mjs"));
      return JSON.stringify({ pass: true, summary: "Test review", flow: [] });
    },
  };
  const room = repository(options);
  for (const id of ["first", "second"]) {
    const cwd = join(dir, id);
    mkdirSync(cwd);
    const git = (...a) => execFileSync("git", a, { cwd, stdio: "pipe" });
    git("init", "-b", branch);
    writeFileSync(join(cwd, "app.rb"), "# start\n");
    symlinkSync("app.rb", join(cwd, "link.rb"));
    git("add", "app.rb", "link.rb");
    git(
      "-c",
      "user.name=Studio",
      "-c",
      "user.email=local@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "fixture",
    );
    git("remote", "add", "origin", "https://github.com/example/" + id + ".git");
    db.prepare("insert into repo_sources values(?,?,?)").run(
      id,
      "https://github.com/example/" + id,
      "trunk",
    );
    assert.throws(() => source(cwd, "link.rb"));
    assert.throws(() => assertNew(cwd, "link.rb/path"));
  }
  const actor = { name: "host", role: "owner" };
  const request = (op, x = {}) =>
    room.action(actor, { op, repo: "first", version: 1, ...x });
  const spec = {
    graph: {
      app: {
        title: "Totals",
        rules: [{ field: "count", op: ">", value: 0, result: "Show" }],
        fallback: "Hide",
      },
      nodes: [
        { id: "D1", paths: ["app.rb", "src/view.js"] },
        { id: "D2", paths: ["app.rb"] },
      ],
      checks: [{ input: { count: 1 }, expected: "Show" }],
    },
    intent: "Get totals",
    contract: "GET /api/totals",
    API: { task: "route", paths: ["app.rb"] },
    Interface: { task: "read", paths: ["src/view.js"] },
    created: ["src/view.js"],
  };
  await assert.rejects(
    room.action({ role: "builder" }, { op: "import", url: "example/demo" }),
    /Host/,
  );
  const { id } = await request("draft", { spec, parent: null });
  await assert.rejects(request("state", { repo: "second", id }), /Unknown run/);
  assert.equal((await request("state", { repo: "second" })).history.length, 0);
  await request("prepare", { id });
  await request("launch", { id });
  assert.deepEqual(Object.keys(pending), ["API", "Interface"]);
  pending.API.emit("file", "app.rb", 'app.get("/api/totals")\n');
  pending.Interface.emit("file", "src/view.js", 'fetch("/api/totals")\n');
  let s = await request("state");
  assert.equal(s.run.files["app.rb"], "# start\n");
  assert.equal(s.observation.copy.rev, 0);
  assert.throws(
    () => pending.API.emit("file", "src/view.js", "invalid"),
    /out-of-scope/,
  );
  pending.API.done();
  pending.Interface.done();
  await new Promise((resolve) => setImmediate(resolve));
  s = await request("state");
  const api = { id, role: "API", ticket: s.run.agents.API.pendingTool.id };
  const ui = {
    id,
    role: "Interface",
    ticket: s.run.agents.Interface.pendingTool.id,
  };
  assert.match(s.run.agents.API.pendingTool.changes[0].patch, /totals/);
  assert.equal(s.run.files["app.rb"], "# start\n");
  assert.equal(s.observation.copy.rev, 0);
  await assert.rejects(request("review", { id }), /completed change/);
  await assert.rejects(
    request("edit", {
      ...api,
      path: "app.rb",
      before: "# start\n",
      value: "blocked",
    }),
    /pending/,
  );
  await assert.rejects(
    room.action(
      { role: "builder" },
      { op: "allowEdits", repo: "first", version: 1, ...api },
    ),
    /host/,
  );
  await assert.rejects(
    request("allowEdits", { ...api, version: 2 }),
    /graph changed/,
  );
  await assert.rejects(
    request("allowEdits", { ...api, ticket: ui.ticket }),
    /stale/,
  );
  writeFileSync(join(dir, "first/app.rb"), "# outside\n");
  await assert.rejects(request("allowEdits", api), /External edit/);
  writeFileSync(join(dir, "first/app.rb"), "# start\n");
  await request("allowEdits", { ...api, value: "client override" });
  await assert.rejects(request("allowEdits", api), /stale/);
  await request("denyEdits", ui);
  assert.equal((await request("state")).run.files["src/view.js"], "");
  await assert.rejects(request("allowEdits", ui), /stale/);
  await request("retry", { id, role: "Interface", task: "read again" });
  pending.Interface.emit("file", "src/view.js", 'fetch("/api/totals")\n');
  pending.Interface.done();
  await new Promise((resolve) => setImmediate(resolve));
  const fresh = (await request("state")).run.agents.Interface.pendingTool.id;
  await request("allowEdits", { ...ui, ticket: fresh });
  s = await request("state");
  assert.equal(
    s.impact.filter((x) => x.changes[0].value === "/api/totals").length,
    2,
  );
  assert.equal(s.observation.copy.rev, 2);
  assert.equal(
    readFileSync(join(s.observation.copy.path, "src/view.js"), "utf8"),
    'fetch("/api/totals")\n',
  );
  assert.equal(readFileSync(join(dir, "first/app.rb"), "utf8"), "# start\n");
  const change = (before, value) =>
    request("edit", { id, role: "API", path: "app.rb", before, value });
  await change(s.run.files["app.rb"], 'app.get("/api/report")\n');
  s = await request("state");
  assert.equal(s.run.agents.Interface.status, "ready");
  assert.equal(s.impact[0].by, "host");
  assert(s.impact[0].changes.some((x) => x.state === "removed" && x.previous));
  assert.equal(s.observation.copy.rev, 3);
  const file = join(s.observation.copy.path, "app.rb");
  writeFileSync(file, "external change");
  await change(s.run.files["app.rb"], 'app.get("/api/final")\n');
  assert.match((await request("state")).observation.copy.error, /paused/);
  assert.equal(readFileSync(file, "utf8"), "external change");
  const { token } = await request("connectSpans", { id });
  assert(!room.ingest("wrong", { resourceSpans: [] }));
  assert(room.ingest(token, { resourceSpans: [] }));
  await request("stopSpans", { id });
  assert(!room.ingest(token, { resourceSpans: [] }));
  assert.ok(events.filter((e) => e[0] === "repo").length >= 8);
  assert.equal(
    (await repository(options).action(actor, { op: "state", repo: "first" }))
      .run.id,
    id,
  );
  await assert.rejects(request("review", { id }), /approval/);
  const { digest } = await request("submitContract", {
    id,
    previous: null,
    pending: null,
    reason: "Check API requirements",
    contract: proposedContract(s.run.graph),
  });
  await assert.rejects(request("approveContract", { id, digest }), /separate/);
  await room.action(
    { name: "peer", role: "reviewer" },
    { op: "approveContract", id, version: 1, repo: "first", digest },
  );
  await request("review", { id });
  const reviewed = structuredClone(await request("state"));
  assert.equal(reviewed.run.review.pass, true);
  const bad = structuredClone(spec.graph);
  bad.app.rules[0].value = 10;
  const revise = {
    id,
    intent: spec.intent,
    contract: spec.contract,
    graph: bad,
  };
  await request("revise", revise);
  const revised = await request("state");
  assert.equal(revised.run.graph.version, 2);
  assert.equal(revised.run.review, null);
  assert.equal(revised.run.agents.Interface.status, "waiting");
  await assert.rejects(
    request("apply", { id, digest: reviewed.run.review.digest }),
    /exact diff/,
  );
  await assert.rejects(request("revise", revise), /graph changed/);
  await assert.rejects(request("launch", { id, version: 2 }), /failing/);
  await request("revise", { ...revise, version: 2, graph: spec.graph });
  await request("launch", { id, version: 3 });
  const old = pending.API;
  await assert.rejects(
    request("revise", { ...revise, version: 3 }),
    /Stop active/,
  );
  await request("revise", { ...revise, version: 3, stop: true });
  old.emit("file", "app.rb", "outdated");
  old.done();
  pending.Interface.done();
  await new Promise((resolve) => setImmediate(resolve));
  const interrupted = await request("state");
  assert.equal(interrupted.run.graph.version, 4);
  assert.notEqual(interrupted.run.files["app.rb"], "outdated");
  assert.equal(interrupted.run.agents.API.status, "waiting");
  await request("revise", { ...revise, version: 4, graph: spec.graph });
  await request("launch", { id, version: 5, follow: true });
  pending.API.emit("file", "app.rb", "updated draft");
  pending.API.done();
  pending.Interface.done();
  await new Promise((resolve) => setImmediate(resolve));
  const followed = await request("state");
  assert.equal(followed.run.files["app.rb"], "updated draft");
  assert.equal(followed.run.agents.API.pendingTool, undefined);
  assert.equal(followed.run.review, null);
  assert(
    followed.run.events.some(
      (e) => e.file === "app.rb" && e.nodes.includes("D1"),
    ),
  );
  assert.equal(readFileSync(join(dir, "first/app.rb"), "utf8"), "# start\n");
  assert(!existsSync(join(dir, "first/src/view.js")));
  execFileSync("git", ["apply", "--check", "-"], {
    input: diff("src/view.js", "", "export {}\n", true),
    cwd: join(dir, "first"),
  });
});
