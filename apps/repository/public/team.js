import { choice, modelPicker, authorize } from "./model-picker.js";
const $ = (id) => document.getElementById(id),
  html = (id, s) => ($(id).innerHTML = s);
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const pretty = (x) => "<pre>" + esc(JSON.stringify(x, null, 2)) + "</pre>";
const notice = (s, error = false) => {
  $("notice").textContent = s;
  $("notice").className = error ? "error" : "";
};
const click = (id, fn) => {
  if ($(id))
    $(id).onclick = async () => {
      try {
        await fn();
      } catch (e) {
        notice(e.message, true);
        $("notice").scrollIntoView({ block: "nearest" });
      }
    };
};
const fmt = (n) => Number(n || 0).toLocaleString();
const stamp = (t) => new Date(t).toLocaleTimeString();
const input = (id, label, val, type = "text") =>
  "<label>" +
  label +
  '<input type="' +
  type +
  '" id="' +
  id +
  '" value="' +
  esc(val) +
  '"></label>';
const opts = (values, v) =>
  values
    .map(
      (k) =>
        "<option " + (k === v ? "selected" : "") + ">" + esc(k) + "</option>",
    )
    .join("");
const checks = (c) =>
  '<div class="checks">' +
  c
    .map(
      (x) =>
        '<span class="' +
        (x.passed ? "" : "error") +
        '">' +
        (x.passed ? "✓ " : "✕ ") +
        esc(x.label) +
        "</span>",
    )
    .join("") +
  "</div>";
const details = (label, body) =>
  "<details><summary>" + esc(label) + "</summary>" + body + "</details>";
const sample = [
  {
    id: "A-101",
    resource: "Analytics",
    status: "approved",
    reason: "Weekly report",
  },
  {
    id: "A-102",
    resource: "Warehouse",
    status: "pending",
    reason: "Inventory",
  },
  { id: "A-103", resource: "Billing", status: "approved", reason: "Renewals" },
];
let state,
  view = "pipeline",
  policyId,
  planId,
  plan,
  source = "",
  inline = JSON.stringify(sample, null, 2),
  running = false;
const tabs = ["pipeline", "reviews", "deliveries", "policy", "people", "usage"];
async function api(op, data = {}) {
  const llm = choice(),
    approval = op === "ai" ? await authorize(data.kind, llm) : undefined;
  const response = await fetch("/org", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op, ...data, llm, ...approval }),
  });
  if (response.status === 401) location.replace("/join");
  const d = await response.json();
  if (!response.ok) throw Error(d.error);
  return d;
}
function activity() {
  modelPicker(state.models);
  const { usage: u, rules: r, audit } = state;
  $("who").textContent = state.actor.name + " · " + state.actor.role;
  $("reviews").textContent =
    "Reviews (" +
    state.proposals.filter((x) => x.status === "pending").length +
    ")";
  $("meter").textContent =
    fmt(u.input + u.output) + " / " + fmt(r.maxTokens) + " tokens today · UTC";
  const last = audit.find((x) => x.run);
  html(
    "flow",
    last
      ? audit
          .filter((x) => x.run === last.run)
          .reverse()
          .map(
            (e) =>
              "<div><b>" +
              esc(e.stage) +
              "</b><small>" +
              esc(
                e.usage
                  ? fmt(e.usage.input_tokens + e.usage.output_tokens) +
                      " tokens"
                  : e.detail,
              ) +
              "</small></div>",
          )
          .join("")
      : "<p>Run Design & evaluate to see the agent handoff here.</p>",
  );
  html(
    "audit",
    audit
      .slice(0, 40)
      .map(
        (e) =>
          "<li><small>" +
          stamp(e.stamp) +
          " · " +
          esc(e.actor) +
          "</small><b>" +
          esc(e.stage) +
          "</b>" +
          esc(e.detail) +
          "</li>",
      )
      .join(""),
  );
}
async function refresh(redraw = false) {
  state = await api("state");
  activity();
  if (redraw) render();
}
function mapRow(f) {
  return (
    '<div class="map field"><input aria-label="Source field" value="' +
    esc(f.source) +
    '"><input aria-label="Destination field" value="' +
    esc(f.target) +
    '"><select aria-label="Type">' +
    opts(["string", "number", "boolean"], f.type) +
    '</select><select aria-label="Transform">' +
    opts(
      ["copy", "trim", "upper", "lower", "trim+upper", "trim+lower", "redact"],
      f.transform,
    ) +
    '</select><button aria-label="Remove field">×</button></div>'
  );
}
function readPlan() {
  return {
    ...Object.fromEntries(
      ["intent", "from", "to", "filter", "equals"].map((k) => [k, $(k).value]),
    ),
    fields: [...document.querySelectorAll(".field")].map((el) => {
      const [source, target, type, transform] = [
        ...el.querySelectorAll("input,select"),
      ].map((x) => x.value);
      return { source, target, type, transform };
    }),
  };
}
function payload() {
  source = $("source").value;
  inline = $("records").value;
  let rows = [];
  if (!source) {
    try {
      rows = JSON.parse(inline);
    } catch {
      rows = inline
        .trim()
        .split(/\r?\n/)
        .map((x) => JSON.parse(x));
    }
    if (!Array.isArray(rows)) rows = [rows];
  }
  return { plan: readPlan(), source, rows, planId, policyId };
}
function graph(result) {
  const p = readPlan();
  const nodes = [
    ["from", p.from, result ? result.count + " input rows" : "Source team"],
    ["fields", "Transform", p.fields.length + " fields"],
    ["filter", "Decision", p.filter ? p.filter + " = " + p.equals : "All rows"],
    [
      "result",
      "Evaluation",
      result ? (result.allowed ? "Passed" : "Blocked") : "Run checks",
    ],
    [
      "to",
      p.to,
      state.rules.human || state.rules.independent
        ? "Human review"
        : "Auto release",
    ],
  ];
  html(
    "graph",
    nodes
      .map(
        ([id, title, sub]) =>
          '<button data-go="' +
          id +
          '">' +
          esc(title) +
          "<small>" +
          esc(sub) +
          "</small></button>",
      )
      .join("<span>→</span>"),
  );
  document.querySelectorAll("[data-go]").forEach(
    (b) =>
      (b.onclick = () => {
        const e = $(b.dataset.go);
        e.scrollIntoView({ block: "center" });
        e.focus();
      }),
  );
}
function aiBox(kind) {
  if (
    state.actor.role === "reviewer" ||
    (kind === "policy" && state.actor.role !== "owner")
  )
    return "";
  return (
    '<div class="box"><h2>Design with AI</h2><textarea id="prompt" aria-label="Prompt" placeholder="' +
    (kind === "pipeline"
      ? "Uppercase asset names and keep the approval filter."
      : "Require independent sign-off and limit transfers to 20 rows.") +
    '"></textarea><div class="row"><button class="primary" id="ask">Design &amp; evaluate</button><small>Two calls using the host account. No input rows sent.</small></div><div id="agentResult"></div></div>'
  );
}
function bindAI(kind) {
  click("ask", async () => {
    if (running) return;
    running = true;
    const button = $("ask");
    button.disabled = true;
    button.textContent = "Designing…";
    try {
      const request = {
        ...(kind === "pipeline" ? payload() : { rows: [], policyId }),
        kind,
        prompt: $("prompt").value,
      };
      const d = await api("ai", request);
      if (button !== $("ask")) return;
      html(
        "agentResult",
        '<p class="' +
          (d.review.pass ? "" : "error") +
          '">' +
          (d.review.pass ? "Advisory pass · " : "Advisory flag · ") +
          esc(d.review.reason) +
          "</p>" +
          checks(d.checks) +
          details("Inspect proposed definition", pretty(d.proposal)) +
          '<button id="stage">Stage for editing</button>',
      );
      click("stage", () => {
        if (kind === "pipeline") {
          plan = d.proposal;
          pipeline();
        } else policy(d.proposal);
        notice("Staged locally. Review the changes before saving.");
      });
    } finally {
      running = false;
      button.disabled = false;
      button.textContent = "Design & evaluate";
    }
  });
}
function pipeline() {
  const p = plan;
  html(
    "panel",
    '<div class="row"><h1>Data handoffs</h1><small>Mapping v' +
      planId +
      " · Policy v" +
      policyId +
      '</small></div><div class="graph" id="graph"></div>' +
      '<div class="box">' +
      input("intent", "Intent", p.intent) +
      '<div class="split">' +
      input("from", "Source team", p.from) +
      input("to", "Receiving team", p.to) +
      "</div>" +
      '<label>Input<select id="source"><option value="">Inline JSON or NDJSON</option>' +
      state.apps
        .map(
          (a) =>
            '<option value="' +
            esc(a.project) +
            '">' +
            esc(a.label) +
            " · SQLite r" +
            a.id +
            "</option>",
        )
        .join("") +
      state.batches
        .map(
          (b) =>
            '<option value="batch:' +
            b.id +
            '">Batch #' +
            b.id +
            " · " +
            esc(b.destination) +
            "</option>",
        )
        .join("") +
      '</select></label><details id="raw"><summary>View or replace records</summary><textarea id="records" aria-label="Records">' +
      esc(inline) +
      "</textarea></details>" +
      '<div class="split">' +
      input("filter", "Filter field · blank selects all", p.filter) +
      input("equals", "Equals", p.equals) +
      '</div><h3>Field mapping</h3><div class="map head"><small>Source</small><small>Destination</small><small>Type</small><small>Transform</small></div><div id="fields">' +
      p.fields.map(mapRow).join("") +
      '</div><button id="add">+ Field</button></div>' +
      '<div class="row"><button id="preview">Preview & evaluate</button>' +
      (state.actor.role === "reviewer"
        ? ""
        : '<button id="save">Save mapping</button><button class="primary" id="submit">' +
          (state.rules.human || state.rules.independent
            ? "Submit for review"
            : "Evaluate & release") +
          "</button>") +
      '</div><div id="result" tabindex="-1"></div>' +
      aiBox("pipeline"),
  );
  if (source && ![...$("source").options].some((o) => o.value === source)) {
    $("source").add(new Option("Previous source · " + source, source));
  }
  $("source").value = source;
  const reset = () => {
    html("result", "");
    $("raw").hidden = !!$("source").value;
    graph();
  };
  $("source").onchange = () => {
    source = $("source").value;
    const row = state.batches.find((b) => "batch:" + b.id === source);
    if (row) $("from").value = row.destination;
    reset();
  };
  $("fields").onclick = (e) => {
    if (e.target.tagName === "BUTTON") {
      e.target.parentElement.remove();
      reset();
    }
  };
  $("panel").oninput = (e) => {
    if (e.target.id !== "prompt") reset();
  };
  click("add", () => {
    $("fields").insertAdjacentHTML("beforeend", mapRow({}));
    reset();
  });
  async function preview() {
    const data = payload(),
      r = await api("preview", data);
    if (!$("result") || JSON.stringify(data) !== JSON.stringify(payload()))
      return;
    graph(r);
    html(
      "result",
      '<div class="box"><h2>' +
        r.selected +
        " of " +
        r.count +
        " rows selected</h2>" +
        checks(r.checks) +
        details("Transformed records", pretty(r.output)) +
        "</div>",
    );
  }
  click("preview", preview);
  for (const [id, op] of [
    ["save", "plan"],
    ["submit", "submit"],
  ])
    click(id, async () => {
      const data = payload(),
        result = await api(op, data);
      plan = data.plan;
      await refresh();
      planId = state.planId;
      pipeline();
      notice(
        result.id
          ? "Transfer #" + result.id + " · " + result.status
          : "Mapping saved.",
        result.status === "blocked",
      );
      await preview();
    });
  bindAI("pipeline");
  reset();
}
const labels = {
  human: "Require a human before releasing code or data",
  independent: "Require another person to approve",
  ai: "Allow model calls",
  maxTokens: "Daily token admission limit · UTC",
  maxRows: "Maximum output rows per batch",
  blocked: "Restricted field names · comma separated",
  requireKey: "Require a unique first output column",
  protectApprovals: "Test member denial on approval routes",
  codeReview: "Require a passing AI code review before human release",
};
function policy(p = state.rules) {
  html(
    "panel",
    "<h1>Organization policy</h1><p>Version " +
      policyId +
      ' applies to every app revision and data handoff in this workspace. A change invalidates pending approvals.</p><div class="box">' +
      Object.entries(labels)
        .map(([k, l]) =>
          typeof p[k] === "boolean"
            ? '<label><input id="' +
              k +
              '" type="checkbox" ' +
              (p[k] ? "checked" : "") +
              "> " +
              l +
              "</label>"
            : input(k, l, p[k], typeof p[k] === "number" ? "number" : "text"),
        )
        .join("") +
      (state.actor.role === "owner"
        ? '<button id="publish" class="primary">Publish policy</button>'
        : "<p>Only the owner can publish policy.</p>") +
      "</div>" +
      aiBox("policy"),
  );
  click("publish", async () => {
    const rules = Object.fromEntries(
      Object.keys(labels).map((k) => [
        k,
        $(k).type === "checkbox"
          ? $(k).checked
          : $(k).type === "number"
            ? Number($(k).value)
            : $(k).value,
      ]),
    );
    await api("policy", { rules, policyId });
    await refresh(true);
    notice("Published policy v" + state.policyId);
  });
  bindAI("policy");
}
function reviews() {
  html(
    "panel",
    '<div class="row"><h1>Review queue</h1><button id="refresh">Refresh</button></div>' +
      state.proposals
        .map((r) => {
          const stale = r.policyId !== state.policyId,
            review = r.status === "pending" && state.actor.role !== "builder";
          const needsAI =
            r.kind === "app" && state.rules.codeReview && !r.review?.pass;
          const disabled =
            needsAI ||
            stale ||
            (state.rules.independent && r.author === state.actor.name);
          const desc =
            r.kind === "app"
              ? Object.keys(r.files)
                  .filter((k) => r.previous?.[k] !== r.files[k])
                  .map((k) =>
                    details(
                      k,
                      (r.previous?.[k]
                        ? "<h3>Before</h3><pre>" + esc(r.previous[k]) + "</pre>"
                        : "") +
                        "<h3>Proposed</h3><pre>" +
                        esc(r.files[k]) +
                        "</pre>",
                    ),
                  )
                  .join("")
              : details("Intent and mapping", pretty(r.plan)) +
                (r.output
                  ? details("Output snapshot", pretty(r.output))
                  : "<p>Blocked output withheld.</p>");
          return (
            '<div class="box"><div class="row"><h2>#' +
            r.id +
            " · " +
            esc(r.kind === "app" ? r.label : r.plan.from + " → " + r.plan.to) +
            "</h2><b>" +
            r.status +
            "</b></div><p>" +
            esc(r.author) +
            " · policy v" +
            r.policyId +
            (r.reviewer ? " · reviewed by " + esc(r.reviewer) : "") +
            "</p>" +
            checks(r.checks) +
            desc +
            (r.review
              ? "<p id='report" +
                r.id +
                "'>" +
                (r.review.pass ? "Pass · " : "Flag · ") +
                esc(r.review.reason) +
                "</p>"
              : "") +
            (r.kind === "app" && state.actor.role === "owner"
              ? '<button data-code="' +
                r.id +
                '">Review both revisions with AI</button>'
              : "") +
            (review
              ? "<p>" +
                (stale
                  ? "Policy changed. Reject and resubmit."
                  : needsAI
                    ? "The host must obtain a passing code review."
                    : disabled
                      ? "Requires another reviewer."
                      : "") +
                '</p><button data-answer="yes" data-id="' +
                r.id +
                '" class="primary" ' +
                (disabled ? "disabled" : "") +
                '>Approve & release</button> <button data-answer="no" data-id="' +
                r.id +
                '">Reject</button>'
              : "") +
            "</div>"
          );
        })
        .join("") +
      (!state.proposals.length
        ? "<p>Submit a pipeline or app change to start a review.</p>"
        : ""),
  );
  click("refresh", () => refresh(true));
  document.querySelectorAll("[data-code]").forEach((b) =>
    clickButton(b, async () => {
      if (running) return;
      running = true;
      b.disabled = true;
      b.textContent = "Reviewing…";
      try {
        const d = await api("ai", {
          kind: "code",
          id: Number(b.dataset.code),
          prompt: "Review this application change",
          policyId,
        });
        await refresh(true);
      } finally {
        running = false;
        b.disabled = false;
        b.textContent = "Repeat review";
      }
    }),
  );
  document.querySelectorAll("[data-answer]").forEach((b) =>
    clickButton(b, async () => {
      await api("decide", {
        approve: b.dataset.answer === "yes",
        id: Number(b.dataset.id),
      });
      await refresh(true);
      notice("Review recorded.");
    }),
  );
}
function clickButton(b, fn) {
  b.onclick = async () => {
    try {
      await fn();
    } catch (e) {
      notice(e.message, true);
    }
  };
}
function deliveries() {
  html(
    "panel",
    "<h1>Released batches</h1><p>Shared local SQLite inbox. Download JSON to use a batch with another service.</p>" +
      state.batches
        .map(
          (b) =>
            '<div class="box"><div class="row"><h2>' +
            esc(b.destination) +
            " · #" +
            b.id +
            '</h2><button data-download="' +
            b.id +
            '">Export JSON</button><button data-next="' +
            b.id +
            '">Start next handoff</button></div>' +
            "<p>" +
            esc(b.sender) +
            " → " +
            esc(b.destination) +
            " · " +
            esc(b.source) +
            " · policy v" +
            b.policyId +
            " · approved by " +
            esc(b.reviewer) +
            "</p><p>" +
            esc(b.intent) +
            "</p>" +
            pretty(b.batch) +
            "</div>",
        )
        .join(""),
  );
  document.querySelectorAll("[data-next]").forEach((btn) =>
    clickButton(btn, () => {
      const batch = state.batches.find(
        (b) => b.id === Number(btn.dataset.next),
      );
      source = "batch:" + batch.id;
      plan = {
        intent: "Forward approved records from batch #" + batch.id,
        from: batch.destination,
        to: "",
        filter: "",
        equals: "",
        fields: Object.entries(batch.batch[0]).map(([key, v]) => ({
          source: key,
          target: key,
          type: typeof v,
          transform: "copy",
        })),
      };
      planId = state.planId;
      policyId = state.policyId;
      view = "pipeline";
      for (const k of tabs) $(k).classList.toggle("active", k === view);
      pipeline();
      notice(
        "Using released batch #" +
          batch.id +
          ". Choose the next receiving team and adjust its mapping.",
      );
      $("to").focus();
    }),
  );
  document.querySelectorAll("[data-download]").forEach((b) =>
    clickButton(b, () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify(
              state.batches.find((x) => x.id === Number(b.dataset.download))
                .batch,
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
      );
      a.download = "batch-" + b.dataset.download + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }),
  );
}
function people() {
  const owner = state.actor.role === "owner";
  html(
    "panel",
    "<h1>Team access</h1><p>" +
      esc(
        state.gate
          ? "GitHub membership required · " + state.gate
          : "Invite-only local demo. Names are labels. Anyone with an unused link can claim that seat.",
      ) +
      '</p><div class="box"><h2>Active seats</h2>' +
      state.members
        .map(
          (m) =>
            '<div class="row item"><b>' +
            esc(m.name) +
            "</b>" +
            esc(m.role) +
            (owner && m.role !== "owner"
              ? '<button data-revoke="' + esc(m.name) + '">Revoke</button>'
              : "") +
            "</div>",
        )
        .join("") +
      "</div>" +
      (owner
        ? '<div class="box"><h2>Invite a teammate</h2>' +
          input("login", "GitHub login or demo name", "") +
          '<label>Role<select id="role"><option>builder</option><option>reviewer</option></select></label><p>Builders can submit changes and run the design agents. Reviewers can approve or reject. Both see workspace data.</p><button class="primary" id="invite">Create single-use link</button><div id="link"></div></div>'
        : ""),
  );
  click("invite", async () => {
    const { link } = await api("invite", {
      name: $("login").value,
      role: $("role").value,
    });
    html(
      "link",
      '<p>Valid for 30 minutes. Open in a separate browser profile on this machine.</p><input id="url" readonly value="' +
        esc(link) +
        '"><button id="copy">Copy link</button>',
    );
    click("copy", async () => {
      await navigator.clipboard.writeText(link);
      $("copy").textContent = "Copied";
    });
  });
  document.querySelectorAll("[data-revoke]").forEach((b) =>
    clickButton(b, async () => {
      await api("revoke", { name: b.dataset.revoke });
      await refresh(true);
    }),
  );
}
function usage() {
  const u = state.usage;
  const runs = [...new Set(state.audit.map((e) => e.run).filter(Boolean))];
  html(
    "panel",
    '<h1>Agent runs</h1><p>Today · UTC. Model usage when reported. Cached input is included in input. AI budget shows reservations and start limits. External calls are excluded.</p><div class="box"><div class="row"><h2>' +
      fmt(u.input) +
      " input</h2><h2>" +
      fmt(u.output) +
      " output</h2><h2>" +
      fmt(u.cached) +
      ' cached</h2></div></div><div id="runs">' +
      runs
        .map(
          (run) =>
            '<button data-run="' +
            run +
            '">' +
            esc(run.slice(0, 6)) +
            "</button>",
        )
        .join(" ") +
      '</div><div id="inspect"></div><div class="scroll"><table><thead><tr><th>Run</th><th>Actor</th><th>Stage</th><th>Event</th><th>In</th><th>Out</th></tr></thead><tbody>' +
      state.audit
        .filter((e) => e.run)
        .map(
          (e) =>
            "<tr><td>" +
            esc(e.run.slice(0, 6)) +
            "</td><td>" +
            esc(e.actor) +
            "</td><td>" +
            esc(e.stage) +
            "</td><td>" +
            esc(e.detail) +
            "</td><td>" +
            (e.usage ? fmt(e.usage.input_tokens) : "—") +
            "</td><td>" +
            (e.usage ? fmt(e.usage.output_tokens) : "—") +
            "</td></tr>",
        )
        .join("") +
      "</tbody></table></div>",
  );
  async function inspect(id) {
    const events = state.audit.filter((e) => e.run === id).reverse();
    const artifact = await api("artifact", { run: id });
    if (!$("inspect")) return;
    const stages = events.filter((e) => !e.usage);
    html(
      "inspect",
      '<div class="box"><h2>Handoff · ' +
        esc(id.slice(0, 6)) +
        '</h2><div class="graph">' +
        stages
          .map(
            (e, i) =>
              '<button data-step="' +
              i +
              '">' +
              esc(e.stage) +
              "<small>" +
              stamp(e.stamp) +
              "</small></button>",
          )
          .join("<span>→</span>") +
        '</div><p id="stageDetails"></p>' +
        details(
          "Inspect transferred definition and evaluation",
          pretty(artifact),
        ) +
        "</div>",
    );
    document.querySelectorAll("[data-step]").forEach(
      (b) =>
        (b.onclick = () => {
          $("stageDetails").textContent = stages[b.dataset.step].detail;
        }),
    );
    $("stageDetails").textContent = stages.at(-1)?.detail || "";
  }
  document
    .querySelectorAll("[data-run]")
    .forEach((b) => clickButton(b, () => inspect(b.dataset.run)));
  if (runs.length) inspect(runs[0]);
}
function render() {
  $("panel").oninput = null;
  for (const k of tabs) $(k).classList.toggle("active", k === view);
  plan = state.plan;
  source = plan.connection || "";
  policyId = state.policyId;
  planId = state.planId;
  ({ pipeline, reviews, people, policy, usage, deliveries })[view]();
}
for (const k of tabs)
  click(k, async () => {
    if (running) return;
    view = k;
    notice("");
    $("panel").inert = true;
    try {
      await refresh(true);
    } finally {
      $("panel").inert = false;
    }
  });
click("logout", async () => {
  await fetch("/logout", { method: "POST" });
  location.replace("/join");
});
try {
  await refresh(true);
  if (
    location.search === "?from=replay" &&
    sessionStorage.getItem("repo-handoff")
  ) {
    const packet = JSON.parse(sessionStorage.getItem("repo-handoff"));
    sessionStorage.removeItem("repo-handoff");
    history.replaceState(null, "", "/");
    source = "";
    inline = JSON.stringify(packet.metrics, null, 2);
    plan = {
      from: "Visual OS",
      to: "Operations",
      intent:
        "Review simulated metric changes from replay " +
        packet.id +
        " · run " +
        packet.run,
      filter: "",
      equals: "",
      fields: ["metric", "before", "after", "change"].map((k) => ({
        source: k,
        target: k,
        type: k === "metric" ? "string" : "number",
        transform: "copy",
      })),
    };
    pipeline();
    notice(
      "Staged an editable snapshot of the observed API metrics. Nothing has been transferred to another team.",
    );
  }
  $("preview").click();
  setInterval(async () => {
    try {
      const before = state.audit[0]?.id;
      await refresh();
      if (
        !running &&
        before !== state.audit[0]?.id &&
        ["reviews", "usage", "deliveries"].includes(view)
      )
        render();
      if (running && $("ask"))
        $("ask").textContent = state.audit[0]?.stage.includes("Evaluation")
          ? "Evaluating…"
          : "Designing…";
    } catch (e) {
      notice(e.message, true);
    }
  }, 2000);
} catch (e) {
  notice(e.message, true);
}
