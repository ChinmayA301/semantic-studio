import { choice, modelPicker, authorize } from "./model-picker.js";
const $ = (id) => document.getElementById(id);
const html = (id, v) => ($(id).innerHTML = v);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const click = (id, fn) =>
  ($(id).onclick = async () => {
    try {
      await fn();
    } catch (e) {
      status(e.message, true);
    }
  });
const status = (s, bad = false) => {
  $("status").textContent = s;
  $("status").className = bad ? "error" : "";
};
const time = (e) => new Date(e.at).toLocaleTimeString();
let project = "",
  head,
  names = [],
  draft = {},
  log = [],
  calls = [],
  selected,
  tab = "trace",
  file = "ui.html",
  busy = false,
  saving = false,
  frame,
  example,
  enabled;
let managed = false;
let touched = new Set(),
  conflicts = new Map();
const dirty = () =>
  names.some((k) => (draft[k] || "") !== (head?.files[k] || ""));
const base = () => head?.id || 0;
async function api(path = "", data) {
  const llm = choice(),
    approval =
      managed && path === "/build" ? await authorize("build", llm) : undefined;
  const r = await fetch(
    "/api/stack" + path,
    data
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...data, llm, ...approval }),
        }
      : {},
  );
  const result = await r.json();
  if (!r.ok) throw Error(result.error);
  return result;
}
function controls() {
  $("build").textContent = busy
    ? "Stop agent"
    : head
      ? "Ask the agent to edit"
      : "Build from scratch";
  $("build").disabled = !enabled || saving || (!busy && dirty());
  $("sample").hidden = !!head;
  $("apply").disabled = busy || saving || !dirty() || !!conflicts.size;
  $("discard").disabled = busy || saving || !dirty();
  $("actions").hidden = !dirty() && !conflicts.size;
  $("new").disabled = $("history").disabled = busy || saving;
  $("version").textContent = head ? "Revision " + head.id : "No revision";
  $("role").disabled = !head || saving;
  $("prompt").disabled = busy || saving;
}
function feed() {
  html(
    "feed",
    log
      .map(
        (e, i) =>
          "<li><time>" +
          time(e) +
          "</time>" +
          (e.type === "file"
            ? '<button data-fileevent="' +
              i +
              '">' +
              esc(e.label) +
              " · " +
              e.content.split("\n").length +
              " lines</button>"
            : (e.type === "request" ? "<b>Build request</b>" : "") +
              esc(e.label)) +
          "</li>",
      )
      .join("") ||
      "<p>File edits will appear here as the agent writes them.</p>",
  );
  document.querySelectorAll("[data-fileevent]").forEach(
    (b) =>
      (b.onclick = () => {
        const e = log[b.dataset.fileevent];
        file = e.label;
        if (e.content === draft[file]) show("source");
        else {
          show("diff");
          html(
            "view",
            "<h2>" +
              esc(file) +
              " at " +
              time(e) +
              "</h2><p>Historical file snapshot</p><pre>" +
              esc(e.content) +
              "</pre>",
          );
        }
      }),
  );
}
function requests() {
  html(
    "calls",
    calls
      .map(
        (c, i) =>
          '<button class="' +
          (selected === c ? "active" : "") +
          '" data-call="' +
          i +
          '"><span class="' +
          (c.status >= 400 ? "error" : "") +
          '">' +
          esc(c.label) +
          "</span><small>" +
          c.role +
          " · r" +
          c.revision +
          "</small><time>" +
          time(c) +
          "</time></button>",
      )
      .join("") || "<p>Use the app to trace a request.</p>",
  );
  document.querySelectorAll("[data-call]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = calls[b.dataset.call];
        requests();
        show("trace");
      }),
  );
}
function testView() {
  let routes;
  try {
    routes = Object.keys(JSON.parse(draft["api.json"]));
  } catch {
    return html("view", "<p>Complete api.json before testing.</p>");
  }
  const route = selected?.label.split(" · ")[0];
  if (route && !routes.includes(route)) routes.push(route);
  html(
    "view",
    '<h2>Compare request behavior</h2><p>Both versions use the same current SQLite records. No writes are saved.</p><label>HTTP route<select id="testRoute">' +
      routes.map((k) => "<option>" + esc(k) + "</option>").join("") +
      '</select></label><label>Role<select id="testRole"><option>member</option><option>reviewer</option></select></label><label>JSON input<textarea id="input"></textarea></label><button class="primary wide" id="runCheck">Compare without saving</button><div id="comparison"></div>',
  );
  if (route) $("testRoute").value = route;
  $("testRole").value = selected?.role || $("role").value;
  $("input").value = JSON.stringify(selected?.steps[0]?.data || {}, null, 2);
  const reset = () => html("comparison", "");
  for (const id of ["testRole", "input", "testRoute"]) $(id).oninput = reset;
  click("runCheck", async () => {
    reset();
    const data = await api("/check", {
      project,
      base: base(),
      route: $("testRoute").value,
      role: $("testRole").value,
      input: JSON.parse($("input").value),
      files: draft,
    });
    if (!$("comparison")) return;
    html(
      "comparison",
      Object.entries(data)
        .filter(([, v]) => v)
        .map(
          ([key, v]) =>
            "<section><h2>" +
            esc(key === "running" ? "Running" : "Draft") +
            " · " +
            v.status +
            "</h2>" +
            v.steps
              .map(
                (s) =>
                  "<p>" + esc(s.layer) + " · <b>" + esc(s.message) + "</b></p>",
              )
              .join("") +
            "<details><summary>Response</summary><pre>" +
            esc(JSON.stringify(v.body, null, 2)) +
            "</pre></details></section>",
        )
        .join(""),
    );
  });
}
function show(next) {
  tab = next;
  for (const key of ["trace", "source", "diff", "test"])
    $(key).classList.toggle("selected", tab === key);
  if (tab === "test") return testView();
  if (tab === "trace") {
    if (!selected)
      return html(
        "view",
        "<h2>Follow a request</h2><p>Submit the form, then try approving as a member. Select any request to inspect its inputs, permission check and database activity.</p>",
      );
    html(
      "view",
      "<h2>" +
        esc(selected.label) +
        "</h2><p>Test role · " +
        selected.role +
        " &nbsp; Revision " +
        selected.revision +
        " &nbsp; " +
        time(selected) +
        "</p>" +
        selected.steps
          .map(
            (s, i) =>
              '<div class="step ' +
              (/Denied|[45]\d\d/.test(s.message) ? "error" : "") +
              '">' +
              (names.includes(s.layer)
                ? '<button data-layer="' +
                  s.layer +
                  '">' +
                  s.layer +
                  "</button>"
                : "<small>" + s.layer + "</small>") +
              "<b>" +
              esc(s.message) +
              "</b>" +
              (typeof s.data === "string"
                ? "<small>" + esc(s.data) + "</small>"
                : "<details><summary>Inspect data</summary><pre>" +
                  esc(JSON.stringify(s.data, null, 2)) +
                  "</pre></details>") +
              "</div>",
          )
          .join("") +
        "<p>Select a file to edit the current draft. This trace stays tied to the revision that ran.</p>",
    );
    document.querySelectorAll("[data-layer]").forEach(
      (b) =>
        (b.onclick = () => {
          file = b.dataset.layer;
          show("source");
        }),
    );
    return;
  }
  const tabs =
    '<div class="files">' +
    names
      .map(
        (k) =>
          '<button data-file="' +
          k +
          '" class="' +
          (file === k ? "active" : "") +
          '">' +
          k +
          (conflicts.has(k) ? " !" : draft[k] !== head?.files[k] ? " *" : "") +
          "</button>",
      )
      .join("") +
    "</div>";
  let content = "";
  if (conflicts.has(file))
    content =
      '<p class="error">The agent also edited this file.</p><details><summary>Inspect worker version</summary><pre>' +
      esc(conflicts.get(file)) +
      '</pre></details><button id="mine">Keep mine</button> <button id="theirs">Use agent version</button>';
  if (tab === "source") {
    if (file === "api.json") {
      try {
        const routes = JSON.parse(draft[file]);
        content +=
          "<details><summary>Edit route and matching UI calls</summary><p>Change a path in both files. Review the diff for callers that construct routes dynamically.</p>" +
          Object.keys(routes)
            .map(
              (r, i) =>
                "<label>" +
                esc(routes[r]) +
                '<input id="route' +
                i +
                '" value="' +
                esc(r) +
                '"></label>',
            )
            .join("") +
          '<button id="rename">Update routes</button></details>';
      } catch {}
    }
    content +=
      '<textarea id="editor" spellcheck="false" aria-label="Edit ' +
      file +
      '"></textarea><p>Edits stay in the draft until you apply them. Stored records persist across revisions.</p>';
  } else {
    content +=
      '<div class="changes">' +
      names
        .filter((k) => draft[k] !== head?.files[k])
        .map((k) => {
          const a = (head?.files[k] || "").split("\n"),
            b = (draft[k] || "").split("\n");
          let start = 0,
            end = 0;
          while (start < Math.min(a.length, b.length) && a[start] === b[start])
            start++;
          while (
            end < Math.min(a.length, b.length) - start &&
            a.at(-1 - end) === b.at(-1 - end)
          )
            end++;
          return (
            "<h2>" +
            k +
            "</h2><small>Changed block from line " +
            (start + 1) +
            "</small><pre><del>" +
            esc(a.slice(start, a.length - end).join("\n")) +
            "</del><ins>" +
            esc(b.slice(start, b.length - end).join("\n")) +
            "</ins></pre>"
          );
        })
        .join("") +
      "</div>" +
      (dirty() ? "" : "<p>No changes against the running revision.</p>");
  }
  html("view", tabs + content);
  document.querySelectorAll("[data-file]").forEach(
    (b) =>
      (b.onclick = () => {
        file = b.dataset.file;
        show("source");
      }),
  );
  if ($("rename"))
    click("rename", () => {
      const routes = JSON.parse(draft[file]),
        keys = Object.keys(routes);
      const pairs = keys.map((r, i) => [r, $("route" + i).value.trim()]);
      if (
        pairs.some(([, v]) => !/^(GET|POST) \/[a-z-]+$/.test(v)) ||
        new Set(pairs.map((p) => p[1])).size !== pairs.length
      )
        throw Error("Choose unique GET or POST paths.");
      const names = new Map(pairs);
      draft[file] = JSON.stringify(
        Object.fromEntries(pairs.map(([r, v]) => [v, routes[r]])),
        null,
        2,
      );
      draft["ui.html"] = (draft["ui.html"] || "").replace(
        /(?:GET|POST) \/[a-z-]+/g,
        (m) => names.get(m) || m,
      );
      touched.add(file);
      touched.add("ui.html");
      controls();
      show("diff");
    });
  if ($("editor")) {
    $("editor").value = draft[file] || "";
    $("editor").readOnly = saving;
    $("editor").oninput = () => {
      if ($("rename")) $("rename").disabled = true;
      touched.add(file);
      draft[file] = $("editor").value;
      controls();
    };
  }
  if ($("mine"))
    for (const k of ["mine", "theirs"])
      click(k, () => {
        if (k === "theirs") {
          draft[file] = conflicts.get(file);
          touched.delete(file);
        }
        conflicts.delete(file);
        controls();
        show("source");
      });
}
function preview() {
  frame = null;
  if (!head)
    return html(
      "screen",
      '<div class="blank"><h1>Start from a blank app</h1><p>Describe what a member and a reviewer should be able to do. The agent will write four editable files.</p><section><b>ui.html</b><p>Interface and requests</p><b>api.json</b><p>HTTP routes</p><b>permissions.js</b><p>Access checks</p><b>backend.js</b><p>Validation and SQLite updates</p></section></div>',
    );
  frame = document.createElement("iframe");
  frame.title = "Running mini app";
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.dataset.revision = base();
  frame.dataset.role = $("role").value;
  frame.src = "/mini-preview/" + base() + "/" + $("role").value;
  $("screen").replaceChildren(frame);
}
window.addEventListener("message", async (e) => {
  if (!frame || e.source !== frame.contentWindow || e.origin !== "null") return;
  const m = e.data;
  if (m?.type === "ui-error") return status("UI · " + m.message, true);
  if (
    m?.type !== "call" ||
    typeof m.route !== "string" ||
    !/^(GET|POST) \/[a-z-]+$/.test(m.route)
  )
    return;
  const [method, path] = m.route.split(" "),
    target = frame;
  let result;
  try {
    const r = await fetch("/mini/" + target.dataset.revision + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Studio-Role": target.dataset.role,
      },
      body: method === "POST" ? JSON.stringify(m.input) : undefined,
    });
    result = { status: r.status, body: await r.json() };
  } catch (err) {
    result = { status: 500, body: { error: err.message } };
  }
  if (frame === target)
    e.source.postMessage({ type: "reply", id: m.id, result }, "*");
});
function receive(e) {
  if (e.type === "trace") {
    calls.unshift(e);
    calls = calls.slice(0, 40);
    if (
      !selected ||
      !e.label.startsWith("GET") ||
      selected.label.startsWith("GET") ||
      selected.revision !== e.revision
    )
      selected = e;
    requests();
    if (tab === "trace") show("trace");
    return;
  }
  if (e.type === "idle") {
    busy = false;
    controls();
    if (conflicts.size) {
      file = conflicts.keys().next().value;
      show("source");
      status("Resolve competing edits before applying.", true);
    }
    return;
  }
  if (e.type === "request") {
    busy = true;
    if (!dirty()) touched.clear();
  }
  if (e.type === "file") {
    if ($("comparison")) html("comparison", "");
    if (touched.has(e.label)) {
      conflicts.set(e.label, e.content);
      status(
        "Conflicting edits in " + e.label + ". Select the file to resolve.",
        true,
      );
    } else {
      draft[e.label] = e.content;
      if (tab === "source" && file === e.label && $("editor"))
        $("editor").value = e.content;
    }
    if (
      tab !== "test" &&
      (tab !== "source" || document.activeElement !== $("editor"))
    ) {
      if (tab !== "source") file = e.label;
      show(tab === "source" ? "source" : "diff");
    }
  }
  if (["failure", "ready"].includes(e.type))
    status(e.label, e.type === "failure");
  log.unshift(e);
  log = log.slice(0, 60);
  feed();
  controls();
}
async function load(id = "", recover = true) {
  const s = await api(id ? "?project=" + encodeURIComponent(id) : "");
  project = s.project;
  head = s.head;
  names = s.names;
  example = s.sample;
  managed = !!s.teamRole;
  modelPicker(s.models, managed);
  enabled = s.canBuild;
  if (s.teamRole) {
    $("apply").textContent = "Submit for policy checks";
    if (s.teamRole === "reviewer") {
      $("apply").hidden = true;
      $("new").hidden = true;
    }
  }
  if (!project) return load((await api("/new", {})).project);
  history.replaceState(null, "", "/stack?project=" + project);
  draft = { ...head?.files };
  touched.clear();
  conflicts.clear();
  busy = s.running;
  const last = s.events.findLastIndex((e) =>
    ["request", "saved", "discard"].includes(e.type),
  );
  if (recover && s.events[last]?.type === "request")
    for (const e of s.events.slice(last))
      if (e.type === "file") draft[e.label] = e.content;
  log = s.events.filter((e) => e.type !== "trace").reverse();
  calls = s.events.filter((e) => e.type === "trace").reverse();
  selected = calls[0];
  file = "ui.html";
  $("prompt").value = head ? "" : example;
  status(
    busy
      ? "Agent is working…"
      : dirty()
        ? "Review the recovered draft."
        : head
          ? "Running locally. Edit a file or ask the agent for a change."
          : "Ready for a new build.",
  );
  controls();
  feed();
  requests();
  show(dirty() ? "diff" : "trace");
  preview();
}
click("build", async () => {
  if (busy) {
    await api("/stop", { project });
    return;
  }
  busy = true;
  controls();
  status("Waiting for the agent…");
  try {
    await api("/build", { project, base: base(), prompt: $("prompt").value });
  } catch (e) {
    busy = false;
    controls();
    throw e;
  }
});
click("apply", async () => {
  saving = true;
  $("view").inert = true;
  controls();
  try {
    const r = await api("/save", {
      project,
      base: base(),
      files: draft,
      label: touched.size ? "Manual edit" : $("prompt").value || "Agent build",
    });
    if (r.pending) {
      status(
        "Change #" +
          r.pending.id +
          " · " +
          r.pending.status +
          ". See Team workspace → Reviews.",
        r.pending.status === "blocked",
      );
      if (r.pending.status === "released") await load(project, false);
      return;
    }
    await load(project, false);
    status("Running revision " + r.id);
  } finally {
    saving = false;
    $("view").inert = false;
    controls();
  }
});
click("discard", async () => {
  await api("/discard", { project, base: base() });
  await load(project, false);
});
click("new", async () => {
  if (!dirty() || confirm("Leave this draft?"))
    await load((await api("/new", {})).project);
});
click("sample", () => ($("prompt").value = example));
$("role").onchange = () => {
  selected = null;
  show("trace");
  preview();
};
for (const k of ["trace", "source", "diff", "test"]) click(k, () => show(k));
click("close", () => document.querySelector("dialog").close());
click("history", async () => {
  const { revisions } = await api();
  html(
    "versions",
    revisions
      .map(
        (r) =>
          '<button data-id="' +
          r.id +
          '">r' +
          r.id +
          " · " +
          esc(r.label) +
          "<br><small>" +
          new Date(r.at).toLocaleString() +
          "</small></button>",
      )
      .join(""),
  );
  document.querySelector("dialog").showModal();
  document.querySelectorAll("[data-id]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (dirty() && !confirm("Leave the current draft?")) return;
        const r = await api("/revision?id=" + b.dataset.id);
        document.querySelector("dialog").close();
        await load(r.project, false);
        if (r.id !== base()) {
          draft = r.files;
          touched = new Set(names);
          show("diff");
          controls();
          status("Staged code from revision " + r.id);
        }
      }),
  );
});
window.onbeforeunload = (e) => {
  if (dirty()) {
    e.preventDefault();
    e.returnValue = "";
  }
};
try {
  const stream = new EventSource("/api/events");
  stream.onopen = () => ($("live").textContent = "Connected");
  stream.onerror = () => ($("live").textContent = "Reconnecting");
  stream.addEventListener("activity", (event) => {
    const d = JSON.parse(event.data);
    if (d.kind === "stack" && d.project === project) receive(d.item);
  });
  await load(new URLSearchParams(location.search).get("project"));
} catch (e) {
  status(e.message, true);
}
