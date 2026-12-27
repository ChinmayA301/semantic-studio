import { test } from "node:test";
import assert from "node:assert/strict";
import { discover } from "../lib/discovery.mjs";
import { revision } from "../lib/decisions.mjs";
import { results } from "../public/decision-model.js";
import { discoveryView } from "../public/discovery-view.js";
const build = (files) =>
  discover("", Object.keys(files), "sha", (_, p) => files[p]);
test("extracts a decision and cross-module HTTP links from JS, recomputes edits and flags lost edges", () => {
  const files = {
    "src/server.ts":
      'import {db} from "./store"; router.post("/invoices", requireLogin, (req,res)=>{if(!req.body.reference) return res.sendStatus(400); db.invoice.create(req.body)})',
    "src/store.ts": "export const db = {}",
    "client.ts": 'fetch("/invoices",{method:"POST"})',
    "decoy.ts": 'fetch("/invoices")',
    "tests/mock.ts": 'router.post("/other",()=>{})',
  };
  const map = build(files),
    first = map.inspect(null);
  assert.equal(first.totalRoutes, 1);
  assert.equal(first.totalEdges, 2);
  const spec = map.options[0].spec;
  assert.deepEqual(spec.Interface.paths, ["client.ts"]);
  const graph = revision(
    spec.graph,
    [...spec.API.paths, ...spec.Interface.paths],
    null,
    "host",
  );
  assert(results(graph).every((r) => r.passed));
  const edited = map.inspect({
    graph,
    id: "a",
    files: {
      "src/server.ts": files["src/server.ts"].replace(
        "reference)",
        "reference.trim())",
      ),
      "client.ts": 'fetch("/other")',
    },
  });
  assert.equal(edited.handlers[0].guardChanged, true);
  assert(edited.edges.some((e) => e.removed && e.kind === "requests"));
  assert.equal(first.handlers[0].guards[0].trim, false);
  assert.equal(edited.handlers[0].stores[0][1], "invoice");
});
test("Python discovery reads syntax, guards, access and SQL without evaluating source", () => {
  const map = build({
    "pkg/controllers.py": `raise RuntimeError("must not execute")
from .store import connection
bp=Blueprint('x',__name__,url_prefix='/api')
@bp.route('/submit',methods=['POST'])
@login_required
def submit():
    number=request.form['number']
    if not number:
        error="Number required"
    db.execute("INSERT INTO invoice VALUES (?)",(number,))
    return render_template('submit.html')`,
    "pkg/store.py": "connection=None",
    "pkg/templates/submit.html": '<input name="number" required>',
    ".env": "ignore",
  });
  const result = map.inspect(null);
  assert.equal(result.scanned, 3);
  assert.equal(result.handlers[0].path, "/api/submit");
  assert.equal(result.handlers[0].stores[0][1], "invoice");
  assert.equal(result.handlers[0].access[0][0], "login_required");
  assert.equal(result.options[0].field, "number");
  assert.equal(result.totalEdges, 2);
  assert.match(
    discoveryView(result, null, null, result.options[0], result.options),
    /INSERT invoice/,
  );
});
test("no invented rules for imports alone or unrelated clients and no script execution from labels", () => {
  const result = build({
    "a.js": "import './b.js';",
    "b.js": "throw Error('never')",
    "v.js": 'fetch("/a")',
    "x.js": 'app.get("/b",req=>{})',
  }).inspect(null);
  assert.equal(result.totalEdges, 1);
  assert.deepEqual(result.options, []);
  result.handlers[0].handler = "<img onerror=test>";
  assert(!discoveryView(result, null, null).includes("<img"));
});
test("a library guard produces a typed boundary and traces indirect consumers without an HTTP route", () => {
  const files = {
    "src/grade.ts":
      'export function grade(count:number){if(count>=3)return "escalate";return "monitor";}',
    "src/jobs.ts": 'import {grade} from "./grade"; export {grade}',
    "screen.ts": 'import {grade} from "./src/jobs"',
    "tests/screen.ts": 'import "../screen"',
  };
  const scan = build(files);
  const { graph } = scan.options[0].spec;
  assert.equal(graph.app.rules[0].value, 3);
  assert.deepEqual(
    graph.checks.map((x) => x.expected),
    ["monitor", "escalate", "escalate"],
  );
  const x = scan.inspect({
    files: {
      "src/grade.ts": files["src/grade.ts"],
      "src/jobs.ts": files["src/jobs.ts"],
    },
    graph,
  });
  assert.equal(x.dependents.find((d) => d.file === "tests/screen.ts").depth, 2);
  assert(x.dependents.find((d) => d.file === "tests/screen.ts").test);
  const py = build({
    "cost.py":
      'def price(amount):\n    if amount < 10:\n        return "small"\n    return "large"',
    "test_cost.py": "from cost import price",
  });
  assert.equal(py.options[0].spec.graph.app.rules[0].op, "<");
});
test("redisplay dependencies warn on truthiness fallback but preserve explicit empty values", () => {
  const files = {
    "entry.py": `@app.post('/inbox')
def receive():
    content=request.form['content']
    if not content:
        error="Missing"
    return render_template("inbox.html")`,
    "templates/inbox.html": `<textarea name="content">{{ request.form['content'] or item['content'] }}</textarea>`,
  };
  const scan = build(files),
    first = scan.inspect(null);
  assert.match(discoveryView(first, null, null, scan.options[0]), /Clearing/);
  const changed = scan.inspect({
    files: {
      "templates/inbox.html": `<textarea name="content">{{ request.form.get("content",item["content"]) }}</textarea>`,
    },
  });
  assert.doesNotMatch(
    discoveryView(changed, null, null, scan.options[0]),
    /Clearing/,
  );
});
test("do not attach one client to two same-verb routes across unrelated services", () => {
  const route =
    'app.post("/tasks", (req,res)=>{if(!req.body.name) return res.sendStatus(400)})';
  const m = build({
    "a.js": route,
    "b.js": route,
    "client.js": 'fetch("/tasks",{method:"POST"})',
  });
  assert.equal(m.inspect(null).totalEdges, 0);
  assert.equal(m.options.length, 0);
});
test("a missing guard cannot silently keep an inferred relationship current", () => {
  const files = {
    "api.ts":
      'router.post("/tasks", (req,res)=>{if(!req.body.name) return res.sendStatus(400)})',
    "view.ts": 'fetch("/tasks",{method:"POST"})',
  };
  const m = build(files);
  const run = {
    id: "1",
    inferred: m.options[0],
    graph: m.options[0].spec.graph,
    files: {
      ...files,
      "api.ts": 'router.post("/tasks", (req,res)=>res.sendStatus(201))',
    },
    events: [],
  };
  assert.equal(m.inspect(run).lostDecision, true);
  assert.match(discoveryView(m.inspect(run), run), /no longer be inferred/);
});
import { normalizeSpans } from "../lib/spans.mjs";
test("prefixed route spans link to source scope without retaining IDs or query strings", () => {
  const run = {
    at: 1,
    files: { "main.py": "@bp.post('/pay/<int:id>')" },
    inferred: { routes: [{ path: "/api/pay/:id", file: "main.py" }] },
    events: [
      {
        at: 1,
        definition: { version: 1, nodes: [{ id: "D1", paths: ["main.py"] }] },
      },
    ],
  };
  const [span] = normalizeSpans(
    {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  traceId: "1".repeat(32),
                  spanId: "2".repeat(16),
                  startTimeUnixNano: 5000000,
                  attributes: [
                    {
                      key: "http.route",
                      value: { stringValue: "/api/pay/982?x=abc" },
                    },
                    {
                      key: "http.request.method",
                      value: { stringValue: "POST" },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    run,
  );
  assert.deepEqual(span.nodes, ["D1"]);
  assert.equal(span.target, "POST /api/pay/:id");
});

test("mounted routers and aliased callers link only the collection form, and warn on draft drift", () => {
  const files = {
    "server/app.ts": `import { apiRouter as api } from './router.js'; app.use('/v1', requireAuth, api);`,
    "server/router.ts": `const router=Router(); export { router as apiRouter };
       const rules=z.object({name:z.string().trim().min(1).max(80)});
       router.patch('/groups/:slug', requireRole('editor'), (req,res)=>{rules.parse(req.body);return res.sendStatus(200)});`,
    "client/http.ts":
      "export async function requestJson(input, init){return fetch(input,init)}",
    "client/api.ts":
      "import {requestJson as send} from './http'; export function rename(id,name){return send(`/v1/groups/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify({name})})}",
    "client/store.ts":
      "import {rename as requestRename} from './api'; export const store={changeName(id,name){return requestRename(id,name)}};",
    "client/Group.vue": `<template><input v-model="editName" maxlength="80"></template>
      <script setup lang="ts">import {store} from './store'; function save(){store.changeName(id,editName)}</script>`,
    "client/Settings.vue": `<template><input v-model="userName" maxlength="25"></template>
      <script setup lang="ts">import {store} from './store'; function save(){store.changeOtherSetting(userName)}</script>`,
  };
  const map = build(files);
  const suggestion = map.options[0];
  assert.deepEqual(suggestion.spec.Interface.paths, ["client/Group.vue"]);
  assert.equal(suggestion.limit.max, 80);
  const route = map
    .inspect(null)
    .handlers.find((r) => r.methods.includes("PATCH"));
  assert.equal(route.path, "/v1/groups/:id");
  assert.equal(route.mount.file, "server/app.ts");
  assert.deepEqual(
    route.access.map((a) => a[0]),
    ["requireAuth", "requireRole(editor)"],
  );
  assert.equal(route.views[0].action, "changeName");
  const changed = map.inspect({
    id: "r",
    inferred: suggestion,
    graph: suggestion.spec.graph,
    files: {
      "client/Group.vue": files["client/Group.vue"].replace('"80"', '"120"'),
    },
  });
  assert.deepEqual(
    changed.conflicts.map((c) => [c.ui, c.server]),
    [[120, 80]],
  );
  assert.match(
    discoveryView(changed, null, null, suggestion),
    /Input limit mismatch/,
  );
});
