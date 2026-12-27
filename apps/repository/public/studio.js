import { signals } from "./signals.js";
import { validate, run, operators, form } from "./engine.js";
const $ = (id) => document.getElementById(id);
const escape = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const json = JSON.stringify;
const html = (id, s) => ($(id).innerHTML = s);
const click = (id, fn) => ($(id).onclick = fn);
const example = {
  title: "Review router",
  rules: [
    {
      field: "Permissions changed",
      op: "==",
      value: true,
      result: "Security review",
    },
    { field: "Files changed", op: ">=", value: 10, result: "Team review" },
  ],
  fallback: "Standard review",
};
const sample =
  "Build a review router. Use the exact field and outcome labels below. If Permissions changed is true, require Security review. Otherwise if Files changed >= 10, require Team review. Default to Standard review.";
$("prompt").value = sample;
let app = null,
  checks = [],
  input = { "Files changed": 8 },
  base = null,
  versions = [],
  past = [],
  future = [],
  tab = "flow",
  source = "",
  busy = false,
  output,
  config,
  serial = 0;
function status(message, error = false) {
  $("status").textContent = message;
  $("status").className = error ? "error" : "";
}
async function api(path, body) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: json(body),
        }
      : {},
  );
  const result = await res.json();
  if (!res.ok) throw Error(result.error);
  return result;
}
function log(label, detail = "") {
  const item = document.createElement("li");
  item.innerHTML = "<b>" + escape(label) + "</b>" + escape(detail);
  $("activity").prepend(item);
  if ($("activity").children.length > 60) $("activity").lastChild.remove();
}
function dialog(title, content) {
  $("heading").textContent = title;
  html("body", content);
  document.querySelector("dialog").showModal();
}
const close = () => document.querySelector("dialog").close();
click("close", close);
const snapshot = () => structuredClone({ app, checks, source });
function restore(state) {
  ({ app, checks, source } = state);
  tab = "flow";
  render();
}
function change(next, label, tests = checks) {
  if (next) validate(next);
  past.push(snapshot());
  future = [];
  log(label, next?.title);
  status("Draft updated. Review the result before saving.");
  restore({ app: next, checks: tests, source: next === app ? source : label });
}
click("undo", () => {
  future.push(snapshot());
  restore(past.pop());
  log("Undid edit");
});
click("redo", () => {
  past.push(snapshot());
  restore(future.pop());
  log("Restored edit");
});
function dirty() {
  return json([app, checks]) !== json([base?.app || null, base?.checks || []]);
}
function open(version) {
  if (dirty() && !confirm("Leave this unsaved draft?")) return;
  following = false;
  base = version;
  past = [];
  future = [];
  input = { "Files changed": 8 };
  $("prompt").value = base ? "" : sample;
  close();
  restore(version || { app: null, checks: [], source: "" });
  status("");
}
click("new", () => open(null));
click("example", () => {
  input = { "Files changed": 8 };
  change(example, "Loaded local example");
  $("prompt").value = "";
});
const describe = (r) =>
  r ? r.field + " " + r.op + " " + r.value + " → " + r.result : "—";
const pair = (before, after) =>
  "<p>" + escape(before) + " → <b>" + escape(after) + "</b></p>";
function result(a, i) {
  try {
    return run(a, i).result;
  } catch {
    return "Input missing or invalid";
  }
}
function flow() {
  if (!app) {
    html(
      "canvas",
      `<div class="empty">
    <svg viewBox="0 0 330 140" fill="none" stroke="#799c8d" stroke-width="2">
    <path d="M52 70H235Q244 70 244 61V32H280M244 65V108H280"/><rect x="15" y="49" width="54" height="42" rx="10" fill="white"/>
    <path d="M29 64H54M29 75H44"/><path fill="#175941" stroke="#175941" d="M162 30L202 70L162 110L122 70Z"/>
    <path stroke="white" d="M148 70L158 80L177 60"/><rect x="275" y="17" width="42" height="30" rx="8" fill="#d3efdf"/><rect x="275" y="93" width="42" height="30" rx="8" fill="white"/></svg>
    <h2>Start with a decision</h2><p>Send a build request or define the first rule yourself. Each rule becomes editable, executable logic.</p><button id="manual">Create first rule</button></div>`,
    );
    click("manual", () => edit(0));
    return;
  }
  html(
    "canvas",
    `<div class="row"><p>First match wins. Select a rule to edit it.</p><button id="title">Rename</button></div>
    <div class="node"><small>Inputs</small><strong>${validate(app)
      .map(([k, t]) => escape(k) + " <small>" + t + "</small>")
      .join(" &nbsp; ")}</strong></div>
    ${app.rules
      .map(
        (r, i) => `<div class="connector">${i ? "Otherwise" : "Evaluate"}</div>
    <div class="node" id="rule${i}"><div class="row"><small id="step${i}"></small><div>
    <button aria-label="Move rule ${i + 1} up" data-up="${i}" ${i ? "" : "disabled"}>↑</button>
    <button data-edit="${i}">Edit rule</button></div></div>
    <strong>${escape(r.field)} ${escape(r.op)} ${r.value}</strong>Then → ${escape(r.result)}</div>`,
      )
      .join("")}
    <div class="connector">If no rule matches</div><div class="node row" id="default"><strong>${escape(app.fallback)}</strong><button id="fallback">Edit default</button></div>
    <button id="add" class="wide">+ Add rule</button>`,
  );
  for (const key of ["title", "fallback"])
    click(key, () => {
      const v = prompt("Edit " + key, app[key]);
      if (v?.trim() && v.length <= 80)
        change({ ...app, [key]: v.trim() }, "Changed " + key);
    });
  click("add", () => edit(app.rules.length));
  document
    .querySelectorAll("[data-edit]")
    .forEach((b) => (b.onclick = () => edit(+b.dataset.edit)));
  document.querySelectorAll("[data-up]").forEach(
    (b) =>
      (b.onclick = () => {
        const i = +b.dataset.up,
          next = structuredClone(app);
        next.rules.splice(i - 1, 0, ...next.rules.splice(i, 1));
        change(next, "Moved " + next.rules[i - 1].field + " earlier");
      }),
  );
  trace();
}
function trace() {
  if (!$("default") || !$("step" + (app.rules.length - 1))) return;
  app.rules.forEach((r, i) => {
    const step = output?.trace[i];
    $("rule" + i).classList.toggle("hit", !!step?.hit);
    $("step" + i).textContent = !step
      ? "Skipped"
      : step.x +
        " " +
        step.op +
        " " +
        step.value +
        (step.hit ? " matched" : " did not match");
  });
  $("default").classList.toggle(
    "hit",
    !!output && !output.trace.some((s) => s.hit),
  );
}
function edit(i) {
  const r = app?.rules[i];
  const field = (id, label, v) =>
    "<label>" +
    label +
    '<input maxlength="80" required id="' +
    id +
    '" value="' +
    escape(v ?? "") +
    '"></label>';
  dialog(
    r ? "Edit rule" : "New rule",
    `<form id="editor">${app ? "" : field("appTitle", "App name", "") + field("otherwise", "Default result", "")}
  ${field("field", "Input name", r?.field)}
  <label>Comparison<select id="op">${operators.map((op) => "<option " + (r?.op === op ? "selected" : "") + ">" + escape(op) + "</option>").join("")}</select></label>
  ${field("value", "Number, true or false", r?.value)}${field("result", "Result when matched", r?.result)}
  <p id="warning" class="error"></p><button class="primary">Apply edit</button> ${r && app.rules.length > 1 ? '<button type="button" id="remove">Remove rule</button>' : ""}</form>`,
  );
  $("editor").onsubmit = (e) => {
    e.preventDefault();
    try {
      const next = structuredClone(app) || {
        title: $("appTitle").value,
        fallback: $("otherwise").value,
        rules: [],
      };
      const val = $("value").value.trim();
      next.rules[i] = {
        field: $("field").value.trim(),
        op: $("op").value,
        value: ["true", "false"].includes(val)
          ? val === "true"
          : val
            ? Number(val)
            : NaN,
        result: $("result").value.trim(),
      };
      change(next, "Edited " + next.rules[i].field);
      close();
    } catch (err) {
      $("warning").textContent = err.message;
    }
  };
  if ($("remove"))
    click("remove", () => {
      const next = structuredClone(app);
      next.rules.splice(i, 1);
      change(next, "Removed " + r.field);
      close();
    });
}
function compare() {
  const prev =
    base?.app || past.findLast((v) => json(v.app) !== json(app))?.app;
  let diff = "";
  for (const key of ["title", "fallback"])
    if (app[key] !== prev?.[key])
      diff += "<b>" + key + "</b>" + pair(prev?.[key] ?? "—", app[key]);
  for (
    let i = 0;
    i < Math.max(app.rules.length, prev?.rules.length || 0);
    i++
  ) {
    const a = describe(prev?.rules[i]),
      b = describe(app.rules[i]);
    if (a !== b) diff += "<b>Rule " + (i + 1) + "</b>" + pair(a, b);
  }
  html(
    "canvas",
    "<h2>Against " +
      (base ? "saved revision" : prev ? "previous draft" : "blank app") +
      "</h2><p>Current example</p>" +
      pair(prev ? result(prev, input) : "—", result(app, input)) +
      "<section>" +
      (diff || "No rule changes") +
      "</section>",
  );
}
async function files() {
  const request = ++serial;
  html("canvas", "Compiling…");
  try {
    const code = await api("build/files", {
      app,
      checks: checks.filter((c) => result(app, c.input) === c.expected),
    });
    if (request !== serial || tab !== "source") return;
    html(
      "canvas",
      '<p>Draft source includes passing examples. Failing checks block saving.</p><select aria-label="Source file" id="file">' +
        Object.keys(code)
          .map((k) => "<option>" + k + "</option>")
          .join("") +
        '</select><pre id="code"></pre><button id="download">Download file</button>',
    );
    $("file").onchange = () => ($("code").textContent = code[$("file").value]);
    $("file").onchange();
    click("download", () => {
      const a = document.createElement("a");
      a.download = $("file").value;
      a.href = URL.createObjectURL(new Blob([code[a.download]]));
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  } catch (e) {
    status(e.message, true);
  }
}
let following = false;
function updateGit() {
  const snap = config?.worktree;
  if (!snap) return;
  const { groups, values } = signals(snap.paths);
  const fields = app ? validate(app) : [];
  const supported =
    fields.length &&
    fields.every(
      ([k, t]) => Object.hasOwn(values, k) && typeof values[k] === t,
    ) &&
    !snap.truncated;
  if (!supported) following = false;
  if (following) input = values;
  $("git").hidden = false;
  const summary = Object.entries(groups)
    .filter(([, paths]) => paths.length)
    .map(([name, paths]) => name + " (" + paths.length + ")")
    .join(", ");
  html(
    "git",
    "<p><b>" +
      snap.paths.length +
      (snap.truncated ? "+" : "") +
      " visible Git changes</b><br>" +
      escape(summary || "No recognized areas") +
      "</p>" +
      "<details><summary>Inspect paths</summary><pre>" +
      escape(snap.paths.join("\n") || "Clean") +
      "</pre></details>" +
      "<p>File names suggest areas to inspect. Verify permission changes in the diff. Sensitive paths are filtered.</p>" +
      (supported
        ? '<button id="follow">' +
          (following ? "Pause Git inputs" : "Follow Git inputs") +
          "</button>"
        : "<p>Use the review router example to follow Git inputs.</p>"),
  );
  if (supported)
    click("follow", () => {
      following = !following;
      render();
    });
}
function render() {
  updateGit();
  serial++;
  $("name").textContent = app?.title || "Untitled app";
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  $("path").textContent = base
    ? "Last saved in " + config.folder.replace(/\/$/, "") + "/" + base.id
    : "";
  for (const id of ["flow", "changes", "source"]) {
    $(id).disabled = !app;
    $(id).classList.toggle("selected", tab === id);
    click(id, () => {
      tab = id;
      render();
    });
  }
  html(
    "preview",
    app
      ? "<h2>" +
          escape(app.title) +
          '</h2><div id="inputs"></div><output id="out"></output><p id="why"></p>'
      : "<p>Try the app here as soon as the first rule is ready.</p>",
  );
  if (app)
    form(app, $("inputs"), input, (values, out) => {
      input = values;
      output = out;
      $("out").textContent = out?.result ?? "Enter every input";
      $("why").textContent = !out
        ? ""
        : out.trace.at(-1).hit
          ? "Rule " + out.trace.length + " matched. Later rules were skipped."
          : "No rules matched. Using the default.";
      $("pin").disabled = !out;
      if (tab === "changes") compare();
      if (tab === "flow" && $("step" + (app.rules.length - 1))) trace();
    });
  else $("pin").disabled = true;
  if (following)
    document
      .querySelectorAll("#inputs input")
      .forEach((f) => (f.disabled = true));
  if (tab === "flow") flow();
  if (tab === "source") files();
  let failed = false;
  html(
    "checks",
    checks
      .map((c, i) => {
        let actual,
          pass = false;
        try {
          actual = run(app, c.input).result;
          pass = actual === c.expected;
        } catch {
          actual = "Incomplete inputs";
        }
        failed ||= !pass;
        return (
          '<p class="' +
          (pass ? "" : "error") +
          '"><b>' +
          escape(
            pass
              ? "Passed · " + actual
              : "Expected " + c.expected + ", got " + actual,
          ) +
          "</b><br>" +
          escape(
            Object.entries(c.input)
              .map(([k, v]) => k + " = " + v)
              .join(", "),
          ) +
          '</p><button data-run="' +
          i +
          '">Replay</button> <button data-drop="' +
          i +
          '">Unpin</button>'
        );
      })
      .join("") || "<p>Pin a result to protect it during future edits.</p>",
  );
  document.querySelectorAll("[data-run]").forEach(
    (b) =>
      (b.onclick = () => {
        following = false;
        input = checks[b.dataset.run].input;
        tab = "flow";
        render();
      }),
  );
  document.querySelectorAll("[data-drop]").forEach(
    (b) =>
      (b.onclick = () =>
        change(
          app,
          "Removed check",
          checks.filter((_, i) => i !== +b.dataset.drop),
        )),
  );
  $("save").disabled = !app || failed || busy || !dirty();
  $("save").textContent = failed
    ? "Resolve failed checks"
    : base
      ? "Save revision"
      : "Save runnable app";
}
click("pin", () =>
  change(app, "Pinned " + output.result, [
    ...checks,
    { input, expected: output.result },
  ]),
);
async function task(label, fn) {
  if (busy) return;
  busy = true;
  $("new").disabled = $("library").disabled = true;
  $("generate").disabled = $("save").disabled = true;
  status(label);
  log(label);
  try {
    await fn();
  } catch (e) {
    status(e.message, true);
    log("Stopped", e.message);
  } finally {
    busy = false;
    $("new").disabled = $("library").disabled = false;
    $("generate").disabled = !$("worker").value;
    render();
  }
}
click("generate", () =>
  task("Waiting for the worker…", async () => {
    const provider = $("worker").value,
      prompt = $("prompt").value;
    const before = app;
    const { app: next } = await api("build/propose", { app, provider, prompt });
    if (before !== app)
      throw Error(
        "Draft changed while waiting. Request again against the current rules.",
      );
    change(next, "Drafted by " + provider);
    log("Worker request", prompt);
    if ($("prompt").value === prompt) $("prompt").value = "";
  }),
);
click("save", () =>
  task("Writing source and checks…", async () => {
    const previous = base;
    const version = await api("build/save", {
      app,
      checks,
      source,
      project: base?.project,
      parent: base?.id,
    });
    versions.unshift(version);
    if (base === previous) base = version;
    status("Saved locally. Open index.html in the revision folder.");
  }),
);
click("library", async () => {
  try {
    versions = (await api("build")).versions;
    dialog(
      "Local revisions",
      versions
        .map(
          (v, i) =>
            '<button class="wide" data-version="' +
            i +
            '">' +
            escape(v.app.title) +
            " · " +
            new Date(Number(v.id.slice(0, 13))).toLocaleString() +
            "</button><small>" +
            escape(v.source) +
            "</small>",
        )
        .join("") || "<p>No saved apps yet.</p>",
    );
    document.querySelectorAll("[data-version]").forEach(
      (b) =>
        (b.onclick = () => {
          const version = versions[b.dataset.version];
          const latest = versions.find((v) => v.project === version.project);
          open(
            latest === version
              ? version
              : { ...version, project: null, id: version.id },
          );
        }),
    );
  } catch (e) {
    status(e.message, true);
  }
});
function stage(next) {
  validate(next);
  close();
  change(next, "Imported intent");
}
click("connections", () => {
  dialog(
    "Connections",
    `<h3>Local workers</h3><p>Launch with a Git folder to follow edits. Only path activity is reported. Stage intent.json separately to inspect its behavior.</p>
  ${config.watch ? '<button id="watch">Stage watched intent</button>' : ""}
  <label>Import intent.json<input id="import" type="file" accept=".json"></label>
  <h3>GitHub</h3><p>Browse the default branch tree. Repository contents are excluded from model requests.</p>
  <input id="repo" aria-label="Repository" placeholder="owner/repository"> <button id="load">Inspect</button><p id="problem" class="error"></p><div id="tree"></div>`,
  );
  const problem = (e) => ($("problem").textContent = e.message);
  if (config.watch)
    click("watch", () =>
      api("watch")
        .then((data) => stage(data.app))
        .catch(problem),
    );
  $("import").onchange = async () => {
    try {
      stage(JSON.parse(await $("import").files[0].text()));
    } catch (e) {
      problem(e);
    }
  };
  const tree = (r) =>
    html(
      "tree",
      "<b>" +
        escape(r.name) +
        " @ " +
        escape(r.sha.slice(0, 7)) +
        "</b><p>" +
        r.files.length +
        " of " +
        r.totalFiles +
        " files</p><pre>" +
        escape(r.files.join("\n")) +
        "</pre>",
    );
  if (config.repo) tree(config.repo);
  click("load", async () => {
    try {
      config.repo = (await api("repo", { url: $("repo").value })).repo;
      tree(config.repo);
    } catch (e) {
      problem(e);
    }
  });
});
try {
  config = await api("build");
  const workers = config.providers.filter((p) => p.configured);
  html(
    "worker",
    workers
      .map(
        (p) => '<option value="' + p.id + '">' + escape(p.label) + "</option>",
      )
      .join("") || '<option value="">No worker configured</option>',
  );
  $("generate").disabled = !workers.length;
  for (const e of config.events.slice(-12)) log(e.label, e.detail);
  const stream = new EventSource(
    "/api/events?after=" + (config.events.at(-1)?.id || 0),
  );
  stream.addEventListener("activity", (event) => {
    const e = JSON.parse(event.data);
    log(e.label, e.detail);
    if (e.snapshot) {
      config.worktree = e.snapshot;
      if (following) render();
      else updateGit();
    }
  });
  stream.onerror = () => status("Activity disconnected. Reconnecting…", true);
  render();
} catch (e) {
  status(e.message, true);
}
