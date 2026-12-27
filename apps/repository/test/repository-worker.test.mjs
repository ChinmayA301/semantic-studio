import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { repositoryWorker, replacements } from "../lib/repository-worker.mjs";

const slots = [
  { slot: "file0", path: "api.js", source: "let a=1; let b=1;" },
  { slot: "file1", path: "ui.js", source: "" },
];
const edit = { slot: "file0", before: "a=1", after: "a=2" };
const run = (edits) => replacements(slots, { summary: "D1", edits });

test("only ordered, literal edits with unique anchors in assigned slots are accepted", () => {
  assert.deepEqual(
    run([
      edit,
      { ...edit, before: "a=2", after: "a='$&'" },
      { slot: "file1", before: "", after: "show()" },
    ]),
    [
      { path: "api.js", value: "let a='$&'; let b=1;" },
      { path: "ui.js", value: "show()" },
    ],
  );
  for (const invalid of [
    { slot: "file2" },
    { slot: "__proto__" },
    { before: "1" },
    { before: "" },
    { before: "missing" },
    { after: "\0" },
    { after: "x".repeat(46000) },
    { command: "test" },
    { path: "other" },
  ])
    assert.throws(() => run([{ ...edit, ...invalid }]));
  assert.throws(() => run(Array(25).fill(edit)));
  assert.deepEqual(run([]), []);
});

test("one scoped call, usage recorded, no partial file events for invalid or stopped batches", async () => {
  const options = {
    scope: ["api.js"],
    llm: { provider: "ollama", model: "fixture" },
  };
  for (const stop of [false, true]) {
    const c = new AbortController(),
      events = [];
    let calls = 0;
    await assert.rejects(
      repositoryWorker(
        { "api.js": slots[0].source, other: "private" },
        '{"role":"API"}',
        (type) => events.push(type),
        c.signal,
        options,
        async (req) => {
          calls++;
          assert(!req.input.includes("private"));
          req.onUsage({ input_tokens: 7 });
          if (stop) c.abort();
          return JSON.stringify({
            summary: "D1",
            edits: stop ? [edit] : [edit, { ...edit, slot: "file3" }],
          });
        },
      ),
      stop ? /abort/i : /assigned slots/,
    );
    assert.deepEqual(events, ["worker", "usage"]);
    assert.equal(calls, 1);
  }
});

test("Codex adapter requests read-only mode, reports usage and discards native tool turns", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-cli-fixture-"));
  const saved = { ...process.env };
  t.after(() => {
    process.env.PATH = saved.PATH;
    if (saved.SS_CODEX === undefined) delete process.env.SS_CODEX;
    else process.env.SS_CODEX = saved.SS_CODEX;
    rmSync(dir, { recursive: true, force: true });
  });
  // Only the fake executable can resolve in this process.
  process.env.PATH = dir;
  process.env.SS_CODEX = "1";
  writeFileSync(
    join(dir, "codex"),
    `#!${process.execPath}
const args=process.argv.slice(2).join(" ");
if (!["--sandbox read-only","--disable shell_tool","--disable unified_exec","--ignore-user-config",'web_search="disabled"',"--output-schema"].every(x=>args.includes(x)))process.exit(2);
let input="";
process.stdin.on("data",chunk=>input+=chunk);
process.stdin.on("end",()=>{
 const write=x=>console.log(JSON.stringify(x));
 const diagnostic={type:"item.completed",item:{type:"error",message:"Code Mode is unavailable because code-mode host is disabled. Code mode will fail closed; enable \`features.code_mode_host\` and install \`codex-code-mode-host\`."}};
 write(diagnostic);
 write({type:"turn.started"});
 if(input.includes("late-event"))write(diagnostic);
 if(input.includes("unknown"))write({type:"item.completed",item:{type:"error",message:"unrecognized"}});
 if(input.includes("forbidden"))write({type:"item.started",item:{type:"command_execution"}});
 write({type:"item.completed",item:{type:"agent_message",text:JSON.stringify({summary:"D1",edits:[{slot:"file0",before:"a=1",after:"a=2"}]})}});
 write({type:"turn.completed",usage:{input_tokens:5,output_tokens:3}});
});
`,
    { mode: 0o700 },
  );
  for (const task of ["approved", "forbidden", "late-event", "unknown"]) {
    const events = [],
      pids = [];
    const result = repositoryWorker(
      { "api.js": slots[0].source },
      JSON.stringify({ task }),
      (type, name, body) => events.push({ type, name, body }),
      new AbortController().signal,
      {
        scope: ["api.js"],
        llm: { provider: "codex", model: "default" },
        control: (pid) => pids.push(pid),
      },
    );
    if (task !== "approved") {
      await assert.rejects(result, /Native tools/);
      assert(!events.some((x) => x.type === "file"));
    } else {
      await result;
      assert.equal(events.find((x) => x.type === "usage").body.input_tokens, 5);
      assert.equal(
        events.find((x) => x.type === "file").body,
        "let a=2; let b=1;",
      );
    }
    assert(pids[0] > 0);
    assert.equal(pids.at(-1), null);
  }
});
