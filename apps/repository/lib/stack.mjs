import { catalog, selection, modelLabel } from "./models.mjs";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { worker, names, sample } from "./stack-worker.mjs";
import { validate, execute } from "./runtime.mjs";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
const encode = JSON.stringify;
const db = new DatabaseSync(
  process.env.STACK_DB ||
    fileURLToPath(new URL("../stack.sqlite", import.meta.url)),
);
db.exec(
  "CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,rows TEXT);CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY, project TEXT, files TEXT, label TEXT, at INTEGER); CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, project TEXT, payload TEXT)",
);
const query = (s) => db.prepare(s);
const latest = (project) =>
  query("SELECT * FROM revisions WHERE project=? ORDER BY id DESC LIMIT 1").get(
    project,
  );
const list = () =>
  query("SELECT id,project,label,at FROM revisions ORDER BY id DESC").all();
const version = (r) => r && { ...r, files: JSON.parse(r.files) };
const seed = new URL("../keydesk.json", import.meta.url);
function commit(project, files, label) {
  validate(files);
  const id = query(
    "INSERT INTO revisions(project,files,label,at) VALUES(?,?,?,?)",
  ).run(project, encode(files), label, Date.now()).lastInsertRowid;
  return id;
}
function record(project, item) {
  query("INSERT INTO activity(project,payload) VALUES(?,?)").run(
    project,
    encode(item),
  );
  query(
    "DELETE FROM activity WHERE project=? AND id NOT IN (SELECT id FROM activity WHERE project=? ORDER BY id DESC LIMIT 100)",
  ).run(project, project);
}
if (!list().length && existsSync(seed)) {
  const { files, events, prompt } = JSON.parse(readFileSync(seed));
  const project = randomUUID();
  query("INSERT INTO projects VALUES(?,'[]')").run(project);
  commit(project, files, "Keydesk · Codex");
  record(project, { type: "request", label: prompt, at: events[0].at });
  for (const e of events) record(project, e);
}
export const store = { db, commit, latest, version };
let job = null;
const previewBridge = (role) => `<!doctype html><meta charset="utf-8"><script>
const pending=new Map();let n=0;
window.studio={role:"${role}",call(route,input={}){
return new Promise(resolve=>{const id=++n;pending.set(id,resolve);parent.postMessage({type:"call",route,input,id},"*")})
}};
addEventListener("message",e=>{if(e.source!==parent)return;const m=e.data;if(m?.type==="reply"){pending.get(m.id)?.(m.result);pending.delete(m.id)}})
addEventListener("error",e=>parent.postMessage({type:"ui-error",message:e.message},"*"))
</script>`;
export async function stack({
  request: req,
  response: res,
  url,
  event,
  json,
  body,
  actor,
  org,
}) {
  const path = url.pathname,
    method = req.method,
    reply = (value, status = 200) => json(res, status, value);
  const announce = (project, item) => {
    const data = { at: Date.now(), ...item };
    record(project, data);
    event("stack", data.label, "", null, { project, item: data });
  };
  if (path === "/api/stack" && method === "GET") {
    const revisions = list();
    const project =
      url.searchParams.get("project") ||
      job?.project ||
      revisions[0]?.project ||
      "";
    const head = version(latest(project));
    const events = query(
      "SELECT payload FROM activity WHERE project=? ORDER BY id DESC LIMIT 60",
    )
      .all(project)
      .reverse()
      .map((x) => JSON.parse(x.payload));
    return reply({
      project,
      head,
      events,
      revisions,
      sample,
      names,
      running: job?.project === project,
      teamRole: actor?.role,
      models: !actor || actor.role === "owner" ? catalog() : undefined,
      canBuild:
        (!actor || actor.role === "owner") && catalog().some((x) => x.enabled),
    });
  }
  if (path === "/api/stack/revision" && method === "GET")
    return reply(
      version(
        query("SELECT * FROM revisions WHERE id=?").get(
          url.searchParams.get("id"),
        ),
      ) || null,
    );
  const preview = path.match(/^\/mini-preview\/(\d+)\/(member|reviewer)$/);
  if (preview && method === "GET") {
    const rev = version(
      query("SELECT * FROM revisions WHERE id=?").get(preview[1]),
    );
    if (!rev) return reply({ error: "Unknown preview" }, 404);
    res.writeHead(200, {
      "content-type": "text/html;charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    });
    return res.end(
      previewBridge(preview[2]) +
        rev.files["ui.html"].replace(/^\s*<!doctype html>/i, ""),
    );
  }
  const call = path.match(/^\/mini\/(\d+)(\/[a-z-]+)$/);
  if (call && ["GET", "POST"].includes(method)) {
    const rev = version(
      query("SELECT * FROM revisions WHERE id=?").get(call[1]),
    );
    if (!rev || latest(rev.project).id !== rev.id)
      return reply({ error: "Stale app. Reload Studio." }, 409);
    const role = req.headers["x-studio-role"];
    if (!["member", "reviewer"].includes(role))
      return reply({ error: "Select a simulation role" }, 400);
    const input = method === "POST" ? await body(req) : {};
    if (latest(rev.project).id !== rev.id)
      return reply({ error: "Stale app. Reload Studio." }, 409);
    const route = method + " " + call[2],
      steps = [];
    let out;
    try {
      out = execute(
        rev.files,
        route,
        role,
        input,
        () =>
          JSON.parse(
            query("SELECT rows FROM projects WHERE id=?").get(rev.project).rows,
          ),
        (rows) =>
          query("UPDATE projects SET rows=? WHERE id=?").run(
            encode(rows),
            rev.project,
          ),
        steps,
      );
    } catch (e) {
      out = { status: 500, body: { error: e.message } };
    }
    steps.push({
      layer: "ui.html",
      message: "Response " + out.status,
      data: out.body,
    });
    for (const step of steps)
      if (encode(step.data || "").length > 4000)
        step.data = encode(step.data).slice(0, 4000) + "…";
    announce(rev.project, {
      type: "trace",
      label: route + " · " + out.status,
      role,
      steps,
      revision: rev.id,
      status: out.status,
    });
    return reply(out.body, out.status);
  }
  if (method !== "POST") return reply({ error: "Unknown operation" }, 404);
  const data = await body(req);
  if (path === "/api/stack/stop") {
    if (job && job.project === data.project) job.controller.abort();
    return reply({});
  }
  if (path === "/api/stack/new") {
    const project = randomUUID();
    query("INSERT INTO projects VALUES(?,'[]')").run(project);
    return reply({ project });
  }
  const project = data.project;
  if (
    typeof project !== "string" ||
    !query("SELECT id FROM projects WHERE id=?").get(project)
  )
    throw Error("Start a new app first.");
  const current = version(latest(project));
  if ((current?.id || 0) !== data.base)
    throw Error("Revision changed. Reload before editing.");
  if (path === "/api/stack/check") {
    const { route, role, input, files } = data;
    if (
      !["member", "reviewer"].includes(role) ||
      typeof route !== "string" ||
      !/^(GET|POST) \/[a-z-]+$/.test(route) ||
      !input ||
      typeof input !== "object" ||
      Array.isArray(input)
    )
      throw Error("Choose a role, route and JSON input object.");
    validate(files);
    const rows = query("SELECT rows FROM projects WHERE id=?").get(
      project,
    ).rows;
    function test(definition) {
      const steps = [];
      const out = execute(
        definition,
        route,
        role,
        route.startsWith("GET") ? {} : input,
        () => JSON.parse(rows),
        () => {},
        steps,
      );
      for (const step of steps)
        step.message = step.message.replace(/^Committed /, "Would write ");
      return { status: out.status, steps, body: out.body };
    }
    return reply({
      running: current ? test(current.files) : null,
      draft: test(files),
    });
  }
  if (job?.project === project)
    throw Error("Wait for the active worker or stop it first.");
  if (path === "/api/stack/discard") {
    announce(project, { type: "discard", label: "Discarded draft" });
    return reply({});
  }
  if (path === "/api/stack/save") {
    const files = Object.fromEntries(names.map((k) => [k, data.files?.[k]]));
    if (org) {
      const pending = org.stackSave(actor, {
        project,
        base: data.base,
        files,
        label: String(data.label || "App edit").slice(0, 90),
      });
      return reply({ pending });
    }
    const id = commit(
      project,
      files,
      String(data.label || "Manual edit").slice(0, 90),
    );
    announce(project, {
      type: "saved",
      label: "Activated revision " + id,
      revision: id,
    });
    return reply({ id });
  }
  if (path === "/api/stack/build") {
    if (job) throw Error("A build is already running.");
    const llm = selection(data.llm);
    if (
      typeof data.prompt !== "string" ||
      !data.prompt.trim() ||
      data.prompt.length > 3000
    )
      throw Error("Enter a build request.");
    org?.budget();
    const charge = org?.spending?.reserve(actor, data, "build", llm);
    const controller = new AbortController();
    job = { project, controller };
    announce(project, {
      type: "request",
      label: modelLabel(llm) + " · " + data.prompt,
    });
    const run = randomUUID();
    org?.log(actor, "Development", modelLabel(llm) + " started", null, run);
    const emit = (type, label, content) => {
      if (org && ["usage", "file", "ready", "failure"].includes(type))
        org.log(
          actor,
          "Development",
          label,
          type === "usage" ? content : null,
          run,
        );
      if (type === "usage") charge?.reported(0, content);
      announce(project, { type, label, content });
    };
    worker(current?.files || {}, data.prompt, emit, controller.signal, {
      llm,
      execution: charge?.execution?.(0),
    })
      .then((files) => {
        validate(files);
        emit("ready", "Draft validated. Review and apply to run it.");
      })
      .catch((e) =>
        emit(
          "failure",
          controller.signal.aborted
            ? "Agent stopped. Partial files kept for review."
            : e.message,
        ),
      )
      .finally(() => {
        job = null;
        event("stack", "Idle", "", null, { project, item: { type: "idle" } });
      });
    return reply({ running: true });
  }
  return reply({ error: "Unknown operation" }, 404);
}
