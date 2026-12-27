import test from "node:test";
import assert from "node:assert/strict";
import { timeline } from "../lib/temporal.mjs";
import { stateLinks } from "../lib/state-links.mjs";
import { temporalView } from "../public/assurance-view.js";
import { evidence } from "../lib/evidence.mjs";
const marker = (role, value, region = 1, family = "page") => ({
  role,
  index: 1,
  slot: 1,
  region,
  family,
  value,
});
const pair = (v, r) => [marker("context", v), marker("output", r)];
function learned() {
  const t = timeline();
  t.sample(pair(7, 7), 0);
  t.sample(pair(7, 7), 400);
  assert.equal(t.state().relations.length, 1);
  return t;
}
test("a learned dependency goes stale once, resolves, and keeps history", () => {
  const t = learned();
  t.sample(pair(8, 7), 500);
  t.sample(pair(8, 7), 1000);
  assert.equal(t.state().events.length, 1);
  t.sample(pair(8, 7), 1450);
  t.sample(pair(8, 7), 1760);
  assert.equal(t.state().events.length, 2);
  assert.equal(t.state().events[0].state, "stale");
  assert.match(temporalView({ temporal: t.state() }), /role="alert"/);
  const r = evidence(
    { events: [], agents: {}, files: {}, original: {} },
    { observation: { temporal: t.state() } },
  );
  assert(r.relationships.some((x) => x.kind === "Stale"));
  assert.deepEqual(r.failures, []);
  t.sample(pair(8, 8), 1800);
  assert.equal(t.state().events[0].state, "recovered");
  assert.doesNotMatch(temporalView({ temporal: t.state() }), /role="alert"/);
});
test("no warning for quick refresh, removal, context reset or sample interruption", () => {
  for (const event of ["refresh", "remove", "reset", "pause"]) {
    const t = learned();
    t.sample(pair(8, 7), 500);
    if (event === "refresh") t.sample(pair(8, 8), 850);
    if (event === "remove") t.sample([], 800);
    if (event === "reset") t.reset();
    t.sample(
      pair(8, event === "refresh" ? 8 : 7),
      event === "pause" ? 3500 : 1600,
    );
    assert(!t.state().events.some((x) => x.state === "stale"));
  }
});
test("different regions, ambiguous duplicates and unrelated state never establish a link", () => {
  for (const f of [
    [marker("action", 1), marker("column", 1, 2)],
    pair(3, 4),
    [...pair(1, 1), marker("column", 1)],
    [marker("action", 2), marker("output", 2, 1, "epoch")],
  ]) {
    const t = timeline();
    t.sample(f, 0);
    t.sample(f, 500);
    t.sample(f, 1500);
    assert.deepEqual(t.state().events, []);
  }
});
test("per-session hints omit unrelated fields, contents and off-origin response information", () => {
  const t = timeline(),
    frame = pair(2, 2);
  t.response({ to: "Other origin", status: 200, path: "/bad" }, { page: 2 });
  t.response(
    { to: "App", status: 200, path: "/list" },
    { current_page: 2, secret_page: 2, auth_page: 2, email: "private" },
  );
  t.sample(frame);
  t.sample(frame, Date.now() + 400);
  const s = JSON.stringify(t.state());
  assert.match(s, /current_page/);
  assert.doesNotMatch(s, /secret|private|auth|bad/);
});
test("React hints relate rendered props to retained async state, with source lines, without running code", () => {
  const src =
    "function Inbox({folder}){const [items,store]=useState(null);async function load(){store(await fetchItems())} return <section>{folder} {items?.size}</section>}";
  const hints = stateLinks("inbox.tsx", src);
  assert.equal(hints.length, 1);
  assert.equal(hints[0].prop, "folder");
  assert.equal(hints[0].loader, "fetchItems");
  assert.deepEqual(hints[0].fields, ["size"]);
  assert.deepEqual(
    stateLinks(
      "a.tsx",
      src.replace("return <", "useEffect(()=>store(null),[folder]);return <"),
    ),
    [],
  );
  assert.deepEqual(
    stateLinks("a.tsx", src.replace("{folder} {items", "{items")),
    [],
  );
});
