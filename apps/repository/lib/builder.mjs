import { validate, run, operators, form } from "../public/engine.js";
import { structured } from "./providers.mjs";
import { mkdir, writeFile, readFile, readdir, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const obj = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const string = { type: "string" };
const schema = obj({
  title: string,
  rules: {
    type: "array",
    items: obj({
      field: string,
      op: { type: "string", enum: operators },
      value: { type: ["number", "boolean"] },
      result: string,
    }),
  },
  fallback: string,
});
const instructions =
  "Create or edit an executable routing app. Return the complete app. First matching rule wins, otherwise fallback. Use short human-readable field labels. Use == for booleans, numeric comparisons otherwise. Preserve existing field names, unrelated rules and outcomes when editing. Only model decisions. No external actions. Use 1–10 rules, labels under 80 characters. Do not use tools.";
export async function propose(payload, onActivity, onUsage) {
  const { provider, prompt, app } = payload;
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 2000)
    throw Error("Describe a decision in 1–2000 characters.");
  if (app) validate(app);
  const output = await structured({
    provider,
    model: payload.model,
    execution: payload.execution,
    instructions,
    schema,
    input: JSON.stringify({ request: prompt, current: app }),
    onActivity,
    onUsage,
  });
  const result = JSON.parse(output);
  validate(result);
  return result;
}
export function compileFiles(app, checks, { draft = false } = {}) {
  validate(app);
  if (!Array.isArray(checks) || checks.length > 100)
    throw Error("Use up to 100 checks.");
  for (const c of checks)
    if (!draft && run(app, c.input).result !== c.expected)
      throw Error("Resolve failed checks first.");
  const json = (x) => JSON.stringify(x, null, 2).replaceAll("<", "\\u003c");
  const engine =
    "const operators = " +
    json(operators) +
    "\n" +
    validate +
    "\n" +
    run +
    "\nconst app = " +
    json(app) +
    "\nfunction decide(input){return run(app,input)}\n";
  const script =
    engine +
    form +
    `
document.querySelector('h1').textContent=document.title=app.title
form(app,document.querySelector('main'),{},(_,out)=>{
  document.querySelector('output').textContent=out?.result??'Enter all inputs'
})`;
  return {
    "intent.json": json(app),
    "decision.mjs": engine + "export {decide}\n",
    "checks.json": json(checks),
    "decision.test.mjs": `import {test} from 'node:test'
import assert from 'node:assert/strict'
import {decide} from './decision.mjs'
import checks from './checks.json' with {type:'json'}
test('default inputs execute',()=>assert.equal(typeof decide(${json(Object.fromEntries(validate(app).map(([k, t]) => [k, t === "number" ? 0 : false]))).replaceAll('"__proto__":', '["__proto__"]:')}).result,'string'))
checks.forEach(({input,expected},i)=>test('Example '+(i+1),()=>assert.equal(decide(input).result,expected)))
`,
    "index.html": `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Decision</title>
<style>body{max-width:480px;margin:10vh auto;padding:24px;font:18px system-ui;color:#173c32;background:#edf4ef}label,output{display:flex;align-items:center;justify-content:space-between;background:white;padding:20px;margin:8px 0;border-radius:10px;overflow-wrap:anywhere}input{font:inherit;max-width:40%}output{background:#164f40;color:white;font-weight:bold}</style>
<h1></h1><main></main><output></output><script>${script.replaceAll("</", "<\\/")}</script>`,
  };
}
export const folder =
  process.env.STUDIO_PROJECTS ||
  fileURLToPath(new URL("../projects/", import.meta.url));
export async function history() {
  await mkdir(folder, { recursive: true });
  const names = (await readdir(folder))
    .filter((n) => /^\d{13}-[0-9a-f-]{36}$/.test(n))
    .sort()
    .reverse();
  return Promise.all(
    names.map(async (id) => ({
      ...JSON.parse(await readFile(join(folder, id, "revision.json"), "utf8")),
      id,
    })),
  );
}
let writing = false;
export async function save({ app, checks, project, parent, source }, activity) {
  if (writing) throw Error("Another build is saving. Retry shortly.");
  writing = true;
  try {
    const versions = await history();
    if (
      project &&
      (!parent || versions.find((v) => v.project === project)?.id !== parent)
    )
      throw Error("This app has a newer revision. Reopen it before saving.");
    const files = compileFiles(app, checks);
    const id = Date.now() + "-" + randomUUID();
    const dir = join(folder, "." + id);
    const record = {
      app,
      checks,
      source: String(source).slice(0, 120),
      parent: parent || null,
      project: project || randomUUID(),
    };
    await mkdir(dir);
    for (const [name, contents] of Object.entries(files)) {
      await writeFile(join(dir, name), contents);
      activity("Created " + name, app.title);
    }
    await writeFile(join(dir, "revision.json"), JSON.stringify(record));
    await rename(dir, join(folder, id));
    return { ...record, id };
  } finally {
    writing = false;
  }
}
