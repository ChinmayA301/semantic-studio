import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { observation } from "../lib/observe.mjs";

test(
  "observe a local screen without any graph, provided selectors, or API fields",
  { skip: !process.env.SS_TEST_TEMPORAL_BROWSER },
  async (t) => {
    const server = createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        '<main><section><h2>Page 7</h2><output>Page 7</output></section><section><button>Build 23</button></section><section><dd>Build 23</dd></section><input value="password"></main>',
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const observer = observation({ headless: true, event() {} });
    t.after(() => {
      observer.stop();
      server.close();
    });
    const run = { id: "example", events: [], files: {} };
    const page = await observer.watch(run, {
      url: "http://127.0.0.1:" + server.address().port + "/",
      mode: "local",
    });
    const state = () => observer.state(run, true).temporal;
    const wait = async (name) => {
      for (let i = 0; i < 50; i++) {
        if (state().events[0]?.state === name) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.fail(JSON.stringify(state()));
    };
    await wait("aligned");
    assert.equal(state().relations.length, 1);
    await page.locator("h2").evaluate((el) => (el.textContent = "Page 8"));
    await wait("stale");
    assert.equal(state().relations[0].left, 8);
    await page.locator("output").evaluate((el) => (el.textContent = "Page 8"));
    await wait("recovered");
    assert.doesNotMatch(JSON.stringify(state()), /password/);
    await page.reload();
    await wait("aligned");
    assert.equal(state().relations[0].left, 7);
  },
);

test(
  "passive peer revision warnings and protected browser evidence share a live source",
  { skip: !process.env.SS_TEST_TEMPORAL_BROWSER, timeout: 30000 },
  async (t) => {
    const { browserProposal, browserReport, recordBrowser } =
      await import("../lib/browser-contract.mjs");
    let revision = 2,
      reads = 0;
    const server = createServer((req, res) => {
      if (req.url === "/") {
        res.setHeader("Content-Type", "text/html");
        res.end(`<section><button>Run</button><output></output></section>
       <script>
       const button=document.querySelector("button"), out=document.querySelector("output");
       const get=async(path,method="GET")=>(await fetch("/items/123"+path,{method})).json()
       async function replay(){
         const selected=(await get("")).revision;
         button.innerText="Run v"+selected;
         out.innerText="v"+(await get("/evaluate","POST")).result_version;
       }
       button.onclick=replay;replay()
       </script>`);
        return;
      }
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/items/123") reads++;
      if (req.url === "/items/123/save" && req.method === "POST") revision++;
      res.end(
        JSON.stringify(
          req.url === "/items/123/evaluate"
            ? { result_version: revision }
            : { revision },
        ),
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const observer = observation({
      headless: true,
      event() {},
      browserResult: recordBrowser,
    });
    t.after(() => {
      observer.stop();
      server.close();
    });
    const run = {
      id: "test",
      events: [],
      files: {},
      graph: { version: 1, digest: "g", nodes: [{ id: "D1" }] },
    };
    const url = "http://127.0.0.1:" + server.address().port + "/";
    const page = await observer.watch(run, { url, mode: "local" });
    const info = () => observer.state(run, true);
    const until = async (check) => {
      for (let i = 0; i < 70; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail(
        JSON.stringify({
          rows: info().temporal.revisions,
          browser: browserReport(run),
        }),
      );
    };
    await until(() => info().temporal.revisions[0]?.state === "aligned");
    assert.equal(reads, 1);
    const peer = await page.context().newPage();
    await peer.goto(url);
    const save = () =>
      peer.evaluate(() =>
        fetch("/items/123/save", { method: "POST" }).then((r) => r.json()),
      );
    await save();
    await page.bringToFront();
    await until(() => info().temporal.revisions[0]?.state === "stale");
    assert.equal(reads, 2);
    assert.deepEqual(browserReport(run), []);
    await page.locator("button").click();
    await until(() =>
      info().temporal.relations.some((x) => x.authority && x.left === 3),
    );
    const { screen, relations } = info().temporal;
    const rules = browserProposal(
      run,
      { browser: { node: "D1", screen, id: relations[0].id } },
      info(),
    );
    assert.equal(rules[0].authority.field, "revision");
    run.protection = {
      approved: { browser: rules, graph: "g", digest: "reviewed" },
    };
    const state = () => browserReport(run)[0]?.state;
    await until(() => state() === "baseline");
    await save();
    await page.locator("button").click();
    await until(() => state() === "passed");
    run.review = { pass: true };
    await save();
    await observer.verify(run);
    assert.equal(state(), "stale");
    assert.equal(run.review, null);
    assert.equal(browserReport(run)[0].seen.latest, 5);
    assert.equal(browserReport(run)[0].seen.left, 4);
  },
);
