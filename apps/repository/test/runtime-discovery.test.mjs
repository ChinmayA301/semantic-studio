import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { spans } from "../lib/spans.mjs";

test("runtime module resolutions are allowlisted and past app traffic keeps its build revision", () => {
  const file = "server/src/router.ts",
    dep = "server/src/runtime-chosen.ts";
  const definition = (version) => ({
    version,
    nodes: [{ id: "D1", paths: [file] }],
  });
  const run = {
    id: "r",
    at: 1,
    files: { [file]: "mounted router" },
    events: [
      { at: 1, definition: definition(1) },
      { at: 4, definition: definition(2) },
      { at: 5, file },
    ],
    graph: definition(2),
    inferred: { routes: [{ path: "/api/groups/:id", file }] },
  };
  const tracer = spans(() => {});
  const old = tracer.start(run, { rev: 0, version: 1 }, [file, dep]);
  const hash = (name) =>
    createHash("sha256").update(name).digest("hex").slice(0, 20);
  const attrs = Object.entries({
    "http.route": "/api/groups/:id",
    "http.request.method": "PATCH",
    "http.response.status_code": 200,
  }).map(([key, value]) => ({ key, value: { stringValue: String(value) } }));
  const batch = {
    resourceSpans: [
      {
        scopeSpans: [
          {
            spans: [
              {
                traceId: "a".repeat(32),
                spanId: "b".repeat(16),
                startTimeUnixNano: 9000000,
                attributes: attrs,
              },
            ],
          },
        ],
      },
    ],
    studioModules: [
      hash("server/dist/router.js") + hash("server/dist/runtime-chosen.js"),
      hash("server/dist/router.js") + hash("server/dist/untracked.js"),
    ],
  };
  assert(tracer.ingest(old, batch));
  const observed = tracer.state("r");
  assert.deepEqual(observed.modules, [{ from: file, to: dep }]);
  assert.deepEqual(
    observed.spans.map((s) => [s.target, s.rev, s.graph, s.nodes]),
    [["PATCH /api/groups/:id", 0, 1, ["D1"]]],
  );
  tracer.start(run, { rev: 1, version: 2 }, [file, dep]);
  assert.equal(tracer.ingest(old, batch), false);
});

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test(
  "preload observes a computed module load and a SQLite write in the real request",
  {
    skip: !process.env.SS_TEST_TEMPORAL_BROWSER,
    timeout: 10000,
  },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), "studio-dynamic-"));
    await writeFile(
      join(scratch, "entry.mjs"),
      `
    import {createServer} from 'node:http';
    const choice=process.argv[2];
    const app=createServer(async (_req,res)=>{
      const support=await import('./'+choice+'.mjs');
      support.record();
      res.end('ok');
    });
    app.listen(0,()=>console.log(app.address().port));
  `,
    );
    await writeFile(
      join(scratch, "worker.mjs"),
      `
    import {DatabaseSync} from 'node:sqlite';
    const db=new DatabaseSync(':memory:');
    db.exec('CREATE TABLE jobs (status text)');
    const write=db.prepare('INSERT INTO jobs VALUES (?)');
    export const record=()=>write.run('metadata excluded');
  `,
    );
    let batchResolve;
    const captured = new Promise((resolve) => (batchResolve = resolve));
    const sink = createServer(async (req, res) => {
      const buffers = [];
      for await (const part of req) buffers.push(part);
      batchResolve(JSON.parse(Buffer.concat(buffers)));
      res.end("accepted");
    });
    sink.listen(0, "127.0.0.1");
    await once(sink, "listening");
    const child = spawn(
      process.execPath,
      [
        "--require",
        fileURLToPath(
          new URL("../../../scripts/studio-node.cjs", import.meta.url),
        ),
        join(scratch, "entry.mjs"),
        "worker",
      ],
      {
        env: {
          SS_TRACE_KEY: "f".repeat(64),
          SS_TRACE_PATHS: '["/jobs"]',
          SS_TRACE_ROOT: scratch,
          SS_TRACE_PORT: String(sink.address().port),
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    try {
      const result = await Promise.race([
        once(child.stdout, "data").then(([buf]) => Number(String(buf).trim())),
        once(child, "exit").then(() => 0),
      ]);
      assert(result > 1023);
      const response = await fetch(
        "http://127.0.0.1:" + result + "/jobs?test=excluded",
      );
      assert.equal(await response.text(), "ok");
      const batch = await Promise.race([
        captured,
        new Promise((resolve) => setTimeout(resolve, 3000, undefined).unref()),
      ]);
      assert(batch);
      const mod = (name) =>
        createHash("sha256").update(name).digest("hex").slice(0, 20);
      assert(
        batch.studioModules.includes(mod("entry.mjs") + mod("worker.mjs")),
      );
      const [request, ...children] = batch.resourceSpans[0].scopeSpans[0].spans;
      const write = children.find((span) =>
        span.attributes.some(
          (a) =>
            a.key === "db.operation.name" && a.value.stringValue === "INSERT",
        ),
      );
      assert(write);
      assert.equal(write.parentSpanId, request.spanId);
      assert(!JSON.stringify(batch).includes("excluded"));
    } finally {
      child.kill("SIGTERM");
      sink.closeAllConnections();
      sink.close();
      await rm(scratch, { recursive: true, force: true });
    }
  },
);
