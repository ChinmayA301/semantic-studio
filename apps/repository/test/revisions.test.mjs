import test from "node:test";
import assert from "node:assert/strict";
import { revisionSources } from "../lib/revisions.mjs";
import {
  browserMonitor,
  recordBrowser,
  browserReport,
  failures,
  invalidateBrowser,
} from "../lib/browser-contract.mjs";
const origin = "http://127.0.0.1:9222",
  path = origin + "/orders/private-record";
const pair = {
  id: "1|1:action:1:1:revision|1:output:1:1:revision",
  left: 3,
  right: 3,
  family: "revision",
  region: 1,
  from: "action",
  to: "output",
};
const frame = (n) =>
  ["action", "output"].map((role) => ({
    role,
    index: 1,
    region: 1,
    slot: 1,
    family: "revision",
    value: n,
  }));
function setup(read) {
  const registry = revisionSources(origin, read);
  registry.observe(
    path,
    "GET",
    "/:part/:part",
    { revision: 3, private_version: 3 },
    "main",
  );
  registry.observe(
    path + "/run",
    "POST",
    "/:part/:part/:part",
    { candidate_version: 3, token: "private" },
    "main",
  );
  return registry;
}
test("a real peer save can be followed without making any extra requests or granting approval", () => {
  let calls = 0;
  const s = setup(() => calls++);
  const trace = () => s.trace([pair], frame(3), "main")[0];
  assert.equal(trace().state, "aligned");
  for (const url of [
    path + "-other/save",
    path + "/edit?secret=1",
    "http://localhost:9222/orders/private-record/edit",
  ])
    s.receipt(url, "POST", { revision: 4 });
  assert.equal(trace().state, "aligned");
  s.receipt(path + "/edit", "POST", { revision: 4 });
  assert.equal(trace().state, "stale");
  assert.equal(trace().latest, 4);
  assert.equal(calls, 0);
  assert.doesNotMatch(
    JSON.stringify([trace(), s.suggest(pair, "main")]),
    /private|secret|token/,
  );
});
test("only a unique observed same-screen read may be checked and no stale cache survives a failed refresh", async () => {
  let latest = 3;
  const s = setup(async (url) => {
    assert.equal(url, path);
    if (!latest) throw Error("offline");
    return { revision: latest };
  });
  const binding = s.suggest(pair, "main");
  assert.equal((await s.snapshot(binding, "main")).latest, 3);
  latest = 4;
  s.dirty(path + "/save", "PATCH");
  assert.equal((await s.snapshot(binding, "main")).latest, 4);
  assert.equal((await s.snapshot(binding, "other")).latest, undefined);
  latest = null;
  assert.equal((await s.snapshot(binding, "main", true)).latest, undefined);
  s.observe(
    path + "/second",
    "POST",
    "/other",
    { candidate_version: 3 },
    "main",
  );
  assert.equal(s.suggest(pair, "main"), undefined);
  s.clear();
  assert.deepEqual(await s.snapshot(binding, "main"), {});
});
function monitor() {
  const [, left, right] = pair.id.split("|");
  const rule = {
    key: "r",
    node: "D1",
    screen: "main",
    left,
    right,
    graceMs: 850,
    authority: { field: "revision" },
  };
  const run = {
    id: "test",
    events: [],
    graph: { version: 1, digest: "g" },
    protection: { approved: { browser: [rule], graph: "g", digest: "a" } },
  };
  const sample = browserMonitor(recordBrowser);
  const check = (n, latest, result, at, view = frame(n)) => {
    sample(run, "main", view, at, new Map([["r", { latest, result }]]));
    return browserReport(run)[0].state;
  };
  check(2, 2, 2, 0);
  assert.equal(check(2, 2, 2, 400), "baseline");
  check(3, 3, 3, 500);
  assert.equal(check(3, 3, 3, 900), "passed");
  run.review = { pass: true };
  return { run, check };
}
test("a matching stale pair invalidates review immediately, including after a response hides the table", () => {
  const { run, check } = monitor();
  assert.equal(check(3, 4, 3, 1000), "stale");
  assert.equal(run.review, null);
  assert.match(failures(run)[0], /Server revision 4/);
  assert.equal(check(3, 4, 4, 1300, frame(3).slice(0, 1)), "stale");
  check(4, 4, 4, 1500);
  assert.equal(check(4, 4, 4, 1900), "passed");
  assert.equal(run.review, null);
  assert.deepEqual(failures(run), []);
});
test("lost observation, missing authoritative read, response drift and matching transitions all retire the old approval", () => {
  for (const change of [
    (r, f) => invalidateBrowser(r),
    (r, f) => f(3, undefined, 3, 1100),
    (r, f) => f(3, 3, 2, 1100),
    (r, f) => f(4, 4, 4, 1100),
    (r, f) => f(3, 3, 3, 4100),
  ]) {
    const { run, check } = monitor();
    change(run, check);
    assert.equal(run.review, null);
    assert.ok(failures(run).length);
  }
});
