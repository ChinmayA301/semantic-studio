import { renderAssurance, temporalView } from "./assurance-view.js";
import { choice, modelPicker, authorize } from "./model-picker.js";
import { designer, decisionView } from "./graph-editor.js";
import { starter, linked, results } from "./decision-model.js";
import { discoveryView } from "./discovery-view.js";
let newGraph, proposal, inference;
function showDiscovery(data = state) {
  const root = $("discovery");
  const map = (editing && data.baselineDiscovery) || data.discovery;
  root.hidden = !map;
  if (!map) return;
  const options = data.suggestions || [];
  const selected = editing ? options.find((o) => o.id === inference?.id) : null;
  const open = root.querySelector("details[open]") != null;
  root.innerHTML = discoveryView(
    map,
    editing ? null : data.run,
    data.observation,
    selected,
    editing ? options : [],
    open,
  );
  if (
    data.actor.role === "owner" &&
    !editing &&
    data.run?.id &&
    data.run.id === data.latest &&
    data.run.status !== "applied" &&
    /^[0-9a-f-]{36}$/.test(repoId) &&
    data.repo.paths.includes("package.json")
  ) {
    const cmd =
      localCommand(data.localTools, "trace") + " --repo=" +
      repoId +
      " --run=" +
      data.run.id +
      " --follow";
    const header = root.querySelector(".scanHeader");
    header.insertAdjacentHTML(
      "beforeend",
      '<button id="autoTrace">Trace Node app</button>',
    );
    click("autoTrace", () =>
      modal(
        "Trace this draft locally",
        "<p>Paste this command into Terminal and confirm only for a trusted project. Studio prepares a separate copy, installs locked dependencies and runs the build and server under your account. Follow mode rebuilds after new edits. Remove --follow to keep a single revision. Stop with Control-C.</p><pre>" +
          esc(cmd) +
          "</pre>",
        "Copy launch command",
        () => navigator.clipboard.writeText(cmd),
      ),
    );
  }
  if (editing && selected?.limit) {
    root
      .querySelector(".suggested")
      .insertAdjacentHTML(
        "afterend",
        '<div class="row"><button type="button" id="lengthTarget">Set target length</button><small>Start with the source rule, then set the required limit and boundary checks before launching.</small></div>',
      );
    click("lengthTarget", () => {
      const { limit } = selected;
      modal(
        "Set target length",
        "<p>Current source limit is " +
          limit.max +
          '. The draft’s numeric rule and examples will reflect your target.</p><label>Maximum characters <input id="maxLength" type="number" step="1" value="' +
          limit.max +
          '"></label>',
        "Update draft rule",
        () =>
          newGraph.setLengthLimit(
            limit,
            document.getElementById("maxLength").valueAsNumber,
          ),
      );
    });
  }
  for (const b of root.querySelectorAll("[data-map-file]"))
    b.onclick = () => {
      const row = data.impact.find((x) => x.path === b.dataset.mapFile);
      if (row) openSource(row, Number(b.dataset.mapLine));
    };
  for (const btn of root.querySelectorAll("[data-suggestion]"))
    btn.onclick = () => {
      const pick = options.find((o) => o.id === btn.dataset.suggestion);
      if (pick && pick.id !== inference?.id) setup(undefined, pick);
    };
}
function localCommand(tools, script) {
  const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
  if (tools) return quote(tools.node) + " " + quote(tools[script]);
  return 'node "$HOME/Library/Application Support/Semantic Studio/runtime/scripts/studio-' + script + '.mjs"';
}
const $ = (id) => document.getElementById(id);
const html = (id, v) => ($(id).innerHTML = v);
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const time = (t) => new Date(t).toLocaleTimeString();
const pretty = (x) => "<pre>" + esc(JSON.stringify(x, null, 2)) + "</pre>";
const note = (s, bad = false) => {
  $("notice").textContent = s;
  $("notice").className = bad ? "error" : "";
};
const params = new URLSearchParams(location.search);
let repoId = params.get("repo") || "visual";
const requestedRun = params.get("run");
const requestedImport = params.get("import");
let showAll = false;
const roles = ["API", "Interface"];
let state,
  run,
  host,
  active,
  tab = "mapTab",
  selected = /^[a-f0-9-]{36}$/.test(requestedRun || "") ? requestedRun : "",
  count = 0,
  latestTrace = "",
  editing = false;
async function api(op, data = {}) {
  const llm = choice(),
    id = run?.id,
    repo = repoId,
    version = run?.graph?.version;
  const approval = await authorize(op, llm);
  const r = await fetch("/api/repo-room", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id,
      repo,
      version,
      op,
      ...data,
      llm,
      ...approval,
    }),
  });
  if (r.status === 401) location.replace("/join");
  const result = await r.json();
  if (!r.ok) throw Error(result.error);
  return result;
}
function click(id, fn) {
  const b = $(id);
  if (!b) return;
  b.onclick = async () => {
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      note(e.message, true);
    } finally {
      b.disabled = false;
    }
  };
}
const lines = (p) =>
  "<pre>" +
  p
    .split("\n")
    .map(
      (l) =>
        '<span class="' +
        (l.startsWith("+") ? "add" : l.startsWith("-") ? "sub" : "") +
        '">' +
        esc(l) +
        "</span>",
    )
    .join("\n") +
  "</pre>";
const detail = (title, body, open = false) =>
  "<details " +
  (open ? "open" : "") +
  "><summary>" +
  esc(title) +
  "</summary>" +
  body +
  "</details>";
function selections() {
  return roles.flatMap((role) =>
    [...paths(role), $("newFile" + role)?.value.trim()].filter(Boolean),
  );
}
function setup(seed, pick = state.suggestions?.[0]) {
  proposal = null;
  $("briefInput").value = "";
  $("briefDetails").textContent = "";
  editing = true;
  $("current").hidden = true;
  $("setup").hidden = false;
  const s = pick?.spec || state.initial;
  inference =
    !seed && pick ? { id: pick.id, stamp: state.discovery.stamp } : null;
  showDiscovery();
  $("suggest").hidden = state.repo.error || !state.repo.paths.length;
  html("suggestions", "");
  click("suggest", async () => {
    html("suggestions", "Scanning likely source files…");
    try {
      const result = await api("discover");
      html(
        "suggestions",
        "<small>Scanned " +
          result.scanned +
          " source files. " +
          (result.pairs.length
            ? "Select a route to replace both scopes with its matching files."
            : "No matching literal route pairs found. Assign files below.") +
          "</small>" +
          result.pairs
            .map(
              (x, i) =>
                '<button id="pair' +
                i +
                '"><code>' +
                esc(x.route) +
                "</code> · " +
                esc(x.kind + " · " + x.source) +
                "</button>",
            )
            .join(""),
      );
      result.pairs.forEach((x, i) =>
        click("pair" + i, () => {
          for (const [r, file] of [
            ["API", x.handler],
            ["Interface", x.caller],
          ]) {
            $("scope" + r).nextElementSibling.dispatchEvent(
              new CustomEvent("selectFiles", { detail: [file] }),
            );
            $("newFile" + r).value = "";
            $("newFile" + r).dispatchEvent(new Event("input"));
          }
          newGraph?.refresh();
          note(
            "Both scopes now follow " +
              x.route +
              ". Review the intent, contract and tasks before starting.",
          );
        }),
      );
    } catch (e) {
      html("suggestions", "");
      throw e;
    }
  });
  $("intent").value = s.intent;
  $("contract").value = s.contract;
  html(
    "assign",
    roles
      .map(
        (role) =>
          "<div><h3>" +
          role +
          ' developer</h3><textarea id="task' +
          role +
          '" aria-label="' +
          role +
          ' task">' +
          esc(s[role].task) +
          '</textarea><details><summary id="scope' +
          role +
          '"></summary><div>' +
          "</div></details></div>",
      )
      .join(""),
  );
  for (const role of roles) {
    const filter = document.createElement("input");
    filter.type = "search";
    filter.className = "scopeSearch";
    filter.placeholder = "Find a file";
    filter.setAttribute("aria-label", "Filter " + role + " files");
    const panel = $("scope" + role).nextElementSibling;
    panel.before(filter);
    const add = document.createElement("input");
    add.type = "text";
    add.className = "scopeSearch";
    add.placeholder = "New file path (optional)";
    add.setAttribute("aria-label", "New " + role + " file");
    add.id = "newFile" + role;
    panel.after(add);
    add.oninput = () => label();
    add.onchange = () => newGraph?.refresh();
    const chosen = new Set(s[role].paths);
    const label = () => {
      $("scope" + role).textContent =
        "Edit scope · " + (chosen.size + (add.value.trim() ? 1 : 0)) + " files";
    };
    const draw = () => {
      const term = filter.value.toLowerCase();
      const matching = state.repo.paths.filter(
        (p) => !chosen.has(p) && p.toLowerCase().includes(term),
      );
      panel.innerHTML =
        [...chosen, ...matching.slice(0, 180)]
          .map(
            (p) =>
              '<label><input type="checkbox" name="' +
              role +
              '" value="' +
              esc(p) +
              '" ' +
              (chosen.has(p) ? "checked" : "") +
              ">" +
              esc(p) +
              "</label>",
          )
          .join("") +
        (matching.length > 180
          ? "<small>Showing the first 180 matches. Search to narrow the list.</small>"
          : "");
      label();
    };
    panel.onchange = (e) => {
      if (e.target.checked) chosen.add(e.target.value);
      else chosen.delete(e.target.value);
      newGraph?.refresh();
      label();
    };
    filter.oninput = draw;
    filter.addEventListener("selectFiles", (e) => {
      chosen.clear();
      for (const name of e.detail) chosen.add(name);
      draw();
    });
    draw();
  }
  newGraph = designer($("graphDraft"), {
    api,
    initial: seed || s.graph || (repoId === "visual" ? starter() : null),
    getPaths: selections,
    request: () => $("intent").value,
  });
}
const paths = (r) =>
  [...document.querySelectorAll("[name=" + r + "]:checked")].map(
    (b) => b.value,
  );
function modal(title, content, button, handler) {
  const openedOn = run?.id;
  const version = run?.graph?.version;
  const openedRepo = repoId;
  $("heading").textContent = title;
  html("editor", content);
  $("problem").textContent = "";
  $("confirm").textContent = button;
  const dlg = document.querySelector("dialog");
  dlg.showModal();
  click("confirm", async () => {
    try {
      if (
        openedOn !== run?.id ||
        openedRepo !== repoId ||
        version !== run?.graph?.version
      )
        throw Error("Workspace changed. Reopen this dialog.");
      await handler();
      await refresh();
      dlg.close();
    } catch (e) {
      $("problem").textContent = e.message;
    }
  });
}
click("close", () => document.querySelector("dialog").close());
async function refresh() {
  const n = ++count,
    s = await api("state", { id: selected });
  if (n !== count) return;
  state = s;
  showDiscovery(s);
  modelPicker(s.models);
  run = s.run;
  host = s.actor.role === "owner";
  active = run && run.id === s.latest;
  showQuality(s);
  $("who").textContent = s.actor.name + " · " + s.actor.role;
  html(
    "repoPicker",
    s.sources
      .map(
        (x) =>
          '<option value="' +
          x.id +
          '" ' +
          (x.id === repoId ? "selected" : "") +
          ">" +
          esc(x.github.slice(19)) +
          " / " +
          esc(x.ref) +
          (x.id === "visual" ? " · saved demo" : " · " + x.id.slice(0, 5)) +
          "</option>",
      )
      .join(""),
  );
  $("upstream").href = s.repo.github;
  $("importRepo").hidden = !host;
  $("importBlog").hidden = !host;
  renderBlogPreview(s.blogPreview);
  if (host && /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(params.get("import") || "")) {
    params.delete("import");
    history.replaceState(null, "", location.pathname + (params.size ? "?" + params : ""));
    $("importRepo").click();
    $("gitUrl").value = requestedImport;
  }
  $("runtime").hidden = !s.verified;
  $("remote").textContent = "Check " + s.repo.ref;
  $("branch").textContent = s.repo.branch + " / " + s.repo.head.slice(0, 8);
  if (s.repo.error) note(s.repo.error, true);
  $("remote").hidden = !host;
  $("new").hidden = !host;
  $("new").disabled = !!(
    active && ["running", "reviewing"].includes(run.status)
  );
  html(
    "history",
    s.history
      .map(
        (h, i) =>
          '<option value="' +
          h.id +
          '" ' +
          (h.id === run?.id ? "selected" : "") +
          ">" +
          (i ? "" : "Latest · ") +
          esc(h.intent) +
          "</option>",
      )
      .join(""),
  );
  $("history").hidden = !run;
  $("new").textContent = editing ? "Close setup" : "New run";
  $("current").hidden = !run || editing;
  if (
    $("notice").textContent.startsWith("Editable draft") &&
    run?.events?.length > 1
  )
    note("");
  if (
    run?.status !== "running" &&
    $("notice").textContent.startsWith("Workers started")
  )
    note("");
  if (!run) {
    html("feed", "");
    $("meter").textContent = s.repo.paths.length + " candidate files";

    if (host && !editing) {
      setup();
      $("new").textContent = "Close setup";
    } else if (!host) note("Waiting for the host to start a run.");
    return;
  }
  if (!editing) $("setup").hidden = true;
  html(
    "goal",
    "<p>" +
      esc(run.intent) +
      "</p>" +
      detail(
        "Shared data contract · " + run.head.slice(0, 8),
        "<p>" + esc(run.contract) + "</p>",
      ),
  );
  drawGraph();
  renderAssurance($("assurance"), s, { api, modal });
  if (run.origin)
    $("goal").insertAdjacentHTML(
      "beforeend",
      "<small>Imported draft · " +
        esc(run.origin.id) +
        " · draft only · " +
        esc(run.origin.digest.slice(0, 12)) +
        "</small>",
    );
  $("revSummary").textContent = run.graph
    ? "Generated module and tests · graph v" + run.graph.version
    : "Saved run · original implementation";
  const operating =
    !!run.graph &&
    active &&
    host &&
    !["applied", "reviewing"].includes(run.status);
  html(
    "workers",
    roles
      .map((role) => {
        const a = run.agents[role],
          ticket = a.pendingTool,
          live = ["running", "paused", "stopping"].includes(a.status);
        const action = (op, v) =>
          '<button id="' + role + op + '">' + v + "</button>";
        return (
          '<div class="box"><div class="row"><h2>' +
          role +
          " developer " +
          (run.graph
            ? "<small>" + linked(run.graph, a.paths).join(", ") + "</small>"
            : "") +
          '</h2><span class="state ' +
          a.status +
          '">' +
          a.status +
          "</span></div><p>" +
          esc(
            a.message || (a.status === "waiting" ? a.task : "Starting agent…"),
          ) +
          "</p><p>" +
          a.paths
            .map(
              (f) =>
                "<code>" + esc(f) + (run.patches[f] ? " *" : "") + "</code>",
            )
            .join("<br>") +
          "</p>" +
          (ticket
            ? detail(
                "Review draft edits · " +
                  ticket.changes.length +
                  " · expires " +
                  time(ticket.expires),
                "<p>Allow once to update the draft and any linked live copy. Checkout approval is separate.</p>" +
                  ticket.changes
                    .map((c) => "<pre>" + esc(c.patch) + "</pre>")
                    .join("") +
                  (operating
                    ? '<div class="row">' +
                      action("allowEdits", "Allow once") +
                      action("denyEdits", "Decline") +
                      "</div>"
                    : ""),
                true,
              )
            : "") +
          '<div class="row">' +
          (operating && !ticket
            ? live
              ? (a.llm && a.llm.provider !== "codex"
                  ? ""
                  : a.status === "paused"
                    ? action("resume", "Resume")
                    : action("pause", "Pause")) + action("stop", "Stop")
              : action("retry", "Redirect / hand off")
            : "") +
          "<small>" +
          (a.llm ? esc(a.llm.provider + " · " + a.llm.model) + " · " : "") +
          (a.started ? time(a.started) : "") +
          (a.ended ? " – " + time(a.ended) : "") +
          "</small></div></div>"
        );
      })
      .join(""),
  );
  for (const role of roles) {
    const ticket = run.agents[role].pendingTool?.id;
    for (const op of ["allowEdits", "denyEdits"])
      click(role + op, async () => {
        await api(op, { role, ticket });
        await refresh();
      });
    for (const op of ["pause", "resume", "stop"])
      click(role + op, async () => {
        await api(op, { role });
        await refresh();
      });
    click(role + "retry", () =>
      modal(
        "Redirect " + role,
        '<p>Restart from the latest draft in this scope.</p><textarea id="redirect">' +
          esc(run.agents[role].task) +
          '</textarea><label><input id="handoff" type="checkbox"> Include the other developer’s current diff</label>',
        "Run developer",
        () =>
          api("retry", {
            role,
            task: $("redirect").value,
            handoff: $("handoff").checked,
          }),
      ),
    );
  }
  const ready = roles.every((r) => run.agents[r].status === "ready");
  const canApply =
    !run.origin &&
    active &&
    run.status === "draft" &&
    run.review?.pass &&
    !s.blockers.length &&
    s.actor.role !== "builder" &&
    (!s.policy.independent || s.actor.name !== run.actor);
  html(
    "gate",
    '<div class="row"><b>' +
      esc(
        run.status === "applied"
          ? "Applied locally by " + run.approvedBy
          : run.status === "reviewing"
            ? "Reviewing both diffs…"
            : run.review
              ? run.review.pass
                ? s.blockers.length
                  ? "Prior static review passed · blocked"
                  : "Review passed"
                : "Review flagged issues"
              : roles.some((r) => run.agents[r].pendingTool)
                ? "Draft edits need host approval"
                : run.status === "running"
                  ? "Preparing scoped proposals"
                  : "Awaiting handoff",
      ) +
      "</b>" +
      (operating &&
      roles.every(
        (role) =>
          (!run.agents[role].started ||
            run.agents[role].graph !== run.graph?.version) &&
          run.agents[role].task,
      )
        ? '<button class="primary" id="launch">Start both agents</button>'
        : "") +
      (operating && ready && !s.blockers.length
        ? '<button id="review">Send both diffs to review</button>'
        : "") +
      (canApply
        ? '<button id="apply" class="primary">Apply to local branch</button>'
        : "") +
      "</div>" +
      (run.review
        ? "<p>" +
          (run.review.llm
            ? esc(run.review.llm.provider + " · " + run.review.llm.model) +
              " · "
            : "") +
          esc(run.review.summary) +
          "</p>" +
          detail("Reviewer’s inferred flow", pretty(run.review.flow))
        : "") +
      (run.review?.pass &&
      s.policy.independent &&
      s.actor.name === run.actor &&
      run.status === "draft"
        ? "<p>A separate reviewer must apply this patch.</p>"
        : ""),
  );
  if (s.blockers.length)
    $("gate").insertAdjacentHTML(
      "beforeend",
      '<p class="bad">' + esc(s.blockers.join(" ")) + "</p>",
    );
  click("launch", async () => {
    await api("launch");
    await refresh();
  });
  click("review", async () => {
    await api("review");
    await refresh();
  });
  click("apply", async () => {
    await api("apply", { digest: run.review.digest });
    await refresh();
  });
  if (s.verified?.evidence)
    $("gate").insertAdjacentHTML(
      "beforeend",
      '<p class="proof">' + esc(s.verified.evidence) + "</p>",
    );
  const tokens = run.events.reduce(
    (sum, e) =>
      sum + (e.usage?.input_tokens || 0) + (e.usage?.output_tokens || 0),
    0,
  );
  $("meter").textContent =
    tokens.toLocaleString() +
    " reported tokens · " +
    Object.values(run.patches).filter(Boolean).length +
    " changed files · " +
    Math.max(
      0,
      s.policy.maxTokens - s.usage.input - s.usage.output,
    ).toLocaleString() +
    " organization tokens before reservations (UTC)";
  html(
    "feed",
    [...run.events]
      .reverse()
      .map(
        (e) =>
          "<li><small>" +
          time(e.at) +
          (e.graph ? " · v" + e.graph + " " + esc(e.nodes?.join(", ")) : "") +
          "</small><b>" +
          esc(e.role) +
          "</b>" +
          esc(e.detail) +
          (e.usage
            ? "<small>" +
              e.usage.input_tokens +
              " in / " +
              e.usage.output_tokens +
              " out</small>"
            : "") +
          "</li>",
      )
      .join(""),
  );
  inspect();
}
function showQuality(data) {
  const panel = $("quality");
  const { qualityPlan: plan, checks } = data;
  panel.hidden = !plan;
  if (data.run) $("decisions").after(panel);
  else $("discovery").after(panel);
  if (!plan) return;
  const open = panel.querySelector("details[open]") !== null;
  const byId = new Map();
  for (const result of checks?.results || [])
    if (!byId.has(result.id)) byId.set(result.id, result);
  const current = (r) =>
    r.graph === checks.graph && r.revision === checks.revision;
  const blocks = plan.checks
    .filter((c) => !c.covered)
    .map((check) => {
      const prior = byId.get(check.id);
      const running = checks?.executing?.id === check.id;
      const status = running ? "running" : prior?.status || "waiting";
      const counts = prior
        ? Object.entries(prior.counts)
            .map(([name, n]) => n + " " + name)
            .join(" · ")
        : "";
      const age = prior
        ? " · r" +
          prior.revision +
          " / graph " +
          prior.graph +
          (current(prior) ? "" : " · older draft")
        : "";
      return `<li><b>${esc(check.kind)}</b> · <code>${esc(check.file)} · ${esc(check.name)}</code> <span class="checkState ${esc(status)}">${esc(status)}</span>${running ? " · r" + checks.executing.revision : age}${counts ? " · " + esc(counts) : ""}
      ${check.extended ? "<small> · extended</small>" : ""}
      ${prior?.findings?.length ? "<ul>" + prior.findings.map((row) => finding(row, current(prior))).join("") + "</ul>" : ""}</li>`;
    })
    .join("");
  function finding(row, fresh) {
    const text = esc(row.file) + ":" + row.line;
    const source = data.impact.find((x) => x.path === row.file);
    const link =
      source && fresh
        ? `<button type="button" class="checkSource" data-file="${esc(row.file)}" data-line="${row.line}">${text}</button>`
        : text;
    const nodes = row.nodes
      .map((id) =>
        fresh
          ? `<button class="checkDecision" type="button" data-node="${esc(id)}">${esc(id)}</button>`
          : esc(id),
      )
      .join(" ");
    return `<li>${link}${row.code ? " · " + esc(row.code) : ""}${row.rule ? " · " + esc(row.rule) : ""}${nodes ? " · " + nodes + " · " + esc(row.match) : " · repository level"}</li>`;
  }
  const rules = plan.rules
    .map(
      (r) => `<li><code>${esc(r.file)}:${r.line}</code> · ${esc(r.text)}</li>`,
    )
    .join("");
  const canStart =
    data.actor.role === "owner" &&
    active &&
    run?.graph &&
    run.status !== "applied" &&
    plan.manager &&
    plan.checks.length;
  panel.innerHTML = `<div class="row"><h2>Repository checks</h2><small>${checks?.active ? "Following draft r" + checks.revision : checks ? "Draft r" + checks.revision : "Discovered on import"}</small>${canStart ? '<button id="launchChecks">Run repo checks</button>' : ""}</div>
    ${!plan.checks.some((c) => c.kind === "Lint") ? "<p>No configured lint command was found. Naming guidance is listed below.</p>" : ""}
    <ul>${blocks || "<li>No supported local check command found.</li>"}</ul>
    ${checks?.naming.length ? "<b>Documented naming convention</b><ul>" + checks.naming.map((r) => finding(r, true)).join("") + "</ul>" : ""}
    <details ${open ? "open" : ""}><summary>Conventions and CI sources</summary>
      <ul>${rules || "<li>No documented naming rule recognized.</li>"}</ul>
      <p>${[...plan.configs, ...plan.workflow].map(esc).join(" · ") || "No recognized configuration files."}</p>
      <small>Local draft checks are feedback. GitHub CI and merge rules still apply.</small>
    </details>`;
  if (canStart) {
    const command =
      localCommand(data.localTools, "checks") + " --repo=" +
      repoId +
      " --run=" +
      run.id;
    click("launchChecks", () =>
      modal(
        "Follow repository checks",
        "<p>Run this command in Terminal for a trusted project. It installs locked dependencies in a separate copy. Add --extended for browser and docs checks.</p><pre>" +
          esc(command) +
          "</pre>",
        "Copy launch command",
        () => navigator.clipboard.writeText(command),
      ),
    );
  }
  for (const el of panel.querySelectorAll(".checkSource"))
    el.onclick = () =>
      openSource(
        data.impact.find((x) => x.path === el.dataset.file),
        Number(el.dataset.line),
      );
  for (const el of panel.querySelectorAll(".checkDecision"))
    el.onclick = () => {
      const branch = [...$("decisions").querySelectorAll("[data-branch]")].find(
        (e) => e.dataset.branch === el.dataset.node,
      );
      branch?.click();
      $("decisions").scrollIntoView({ block: "start" });
    };
}
function drawGraph() {
  if (!run) return;
  decisionView($("decisions"), {
    state,
    host,
    active,
    api,
    modal,
    open: openSource,
    begin: (g) => {
      setup(g);
      $("new").textContent = "Close setup";
      $("setup").scrollIntoView({ block: "start" });
    },
    go: (t) => {
      tab = t;
      inspect();
      $("tabs").scrollIntoView({ block: "start" });
    },
  });
}
let clock;
function replayEvents() {
  clearInterval(clock);
  const events = run.events,
    origin = events[0].at,
    finish = events.at(-1).at;
  const ms = Math.max(1, finish - origin);
  html(
    "inspect",
    '<div class="box"><div class="row"><h2>Recorded events</h2><button id="play">Play at 2×</button><code id="elapsed"></code></div><input id="cursor" aria-label="Recording time" type="range" min="0" max="' +
      ms +
      '" value="0"><div id="timeline"></div><div id="moment"></div></div>',
  );
  const tracks = roles.concat("Review");
  html(
    "timeline",
    tracks
      .map((role) => {
        const group = events.filter((e) =>
          role === "Review" ? e.role.includes("Review") : e.role === role,
        );
        if (!group.length) return "";
        const pauses = events
          .flatMap((e, i) => {
            if (e.detail !== "pause · " + role) return [];
            const end =
              events
                .slice(i + 1)
                .find((other) =>
                  ["resume · " + role, "stop · " + role].includes(other.detail),
                )?.at || finish;
            return [
              '<em title="Paused" style="left:' +
                ((e.at - origin) * 100) / ms +
                "%;width:" +
                ((end - e.at) * 100) / ms +
                '%"></em>',
            ];
          })
          .join("");
        const x = ((group[0].at - origin) * 100) / ms,
          y = ((group.at(-1).at - group[0].at) * 100) / ms;
        return (
          '<div class="track"><b>' +
          role +
          '</b><div><span style="margin-left:' +
          x +
          "%;width:" +
          y +
          '%"></span>' +
          pauses +
          "<i></i></div></div>"
        );
      })
      .join(""),
  );
  function seek() {
    const t = Number($("cursor").value),
      past = events.filter((e) => e.at <= origin + t);
    $("elapsed").textContent =
      (t / 1000).toFixed(1) + " / " + (ms / 1000).toFixed(1) + " s";
    document
      .querySelectorAll(".track i")
      .forEach((i) => (i.style.left = (t / ms) * 100 + "%"));
    html(
      "moment",
      past
        .reverse()
        .map(
          (e) =>
            '<div class="item"><small>+' +
            ((e.at - origin) / 1000).toFixed(2) +
            "s · " +
            esc(e.role) +
            "</small><div>" +
            esc(e.detail) +
            "</div>" +
            (e.file
              ? detail(
                  "View file diff",
                  lines(e.patch || run.patches[e.file] || ""),
                )
              : "") +
            "</div>",
        )
        .join(""),
    );
  }
  $("cursor").oninput = seek;
  click("play", () => {
    if (clock) {
      clearInterval(clock);
      clock = null;
      $("play").textContent = "Play at 2×";
      return;
    }
    if (Number($("cursor").value) >= ms) $("cursor").value = 0;
    $("play").textContent = "Pause replay";
    clock = setInterval(() => {
      if (!$("cursor")) {
        clearInterval(clock);
        clock = null;
        return;
      }
      $("cursor").value = Math.min(ms, Number($("cursor").value) + 200);
      seek();
      if (Number($("cursor").value) >= ms) {
        clearInterval(clock);
        clock = null;
        $("play").textContent = "Play at 2×";
      }
    }, 100);
  });
  seek();
}
function inspect() {
  clearInterval(clock);
  clock = null;
  for (const t of ["mapTab", "changes", "exchange", "runtime", "recording"])
    $(t).classList.toggle("active", tab === t);
  if (tab === "mapTab") {
    renderMap();
    return;
  }
  if (tab === "recording") {
    replayEvents();
    return;
  }
  if (tab === "runtime" && !state.verified) {
    html(
      "inspect",
      "<p>No runtime linked to this exact patch. Review and verify this revision before running its code.</p>",
    );
    return;
  }
  if (tab === "runtime" && $("runtimeList")) return;
  if (tab === "runtime") {
    html(
      "inspect",
      '<div class="row"><p>Observed Visual OS requests · local synthetic data</p><a href="http://127.0.0.1:8012/capability/cap.freight.exception.documentation_late" target="_blank" rel="noreferrer">Open Visual OS ↗</a></div><div class="row" id="replayControls"><label>Escalation threshold<input id="threshold" type="number" min=".50" max=".80" step=".01" value=".55"></label><button class="primary" id="replay">Replay against 0.70</button><small id="summary"></small></div><div id="runtimeList"></div>',
    );
    latestTrace = "";
    $("replayControls").hidden = !host;
    click("replay", async () => {
      const r = await api("replay", {
        threshold: Number($("threshold").value),
      });
      $("summary").textContent =
        r.changed + " of " + r.total + " metrics changed";
      await trace();
    });
    trace();
    return;
  }
  if (tab === "exchange") {
    html(
      "inspect",
      run.events
        .filter((e) => e.input || e.received || e.role.includes("→"))
        .map((e) =>
          detail(
            time(e.at) + " · " + e.role,
            "<p>" +
              esc(e.detail) +
              "</p>" +
              (e.input || e.received ? pretty(e.input || e.received) : ""),
          ),
        )
        .join(""),
    );
    return;
  }
  html(
    "inspect",
    roles
      .flatMap((role) =>
        run.agents[role].paths.map((path) => {
          const available =
            !!run.graph &&
            active &&
            host &&
            !["reviewing", "applied"].includes(run.status) &&
            !["running", "paused", "stopping", "proposed"].includes(
              run.agents[role].status,
            );
          return detail(
            role +
              " · " +
              linked(run.graph, [path]).join(", ") +
              " · " +
              path +
              (run.patches[path] ? " · changed" : ""),
            (available
              ? '<button data-edit="' +
                esc(path) +
                '" data-role="' +
                role +
                '">Edit draft</button>'
              : "") +
              (run.patches[path]
                ? lines(run.patches[path])
                : "<p>No changes observed.</p>"),
            !!run.patches[path],
          );
        }),
      )
      .join(""),
  );
  if (run.graph)
    $("inspect").insertAdjacentHTML(
      "afterbegin",
      detail(
        "Graph history",
        run.events
          .filter((e) => e.definition)
          .map((e) =>
            detail(
              "v" +
                e.graph +
                " · " +
                e.definition.app.title +
                " · " +
                time(e.at),
              pretty({
                intent: e.intent,
                contract: e.contract,
                ...e.definition,
              }),
            ),
          )
          .join(""),
      ) +
        detail(
          "Compiled files · v" + run.graph.version,
          Object.entries(run.generated)
            .map(([path, p]) => detail(path, lines(p)))
            .join(""),
        ),
    );
  document.querySelectorAll("[data-edit]").forEach(
    (b) =>
      (b.onclick = () => {
        const { role, path } = b.dataset,
          before = run.files[path];
        modal(
          path,
          '<p>Saving clears the existing review. The checkout stays unchanged.</p><textarea id="text" spellcheck="false">' +
            esc(before) +
            "</textarea>",
          "Save draft",
          () => api("edit", { role, path, before, value: $("text").value }),
        );
      }),
  );
}
async function trace() {
  if (tab !== "runtime" || !$("runtimeList")) return;
  try {
    const data = await api("trace");
    if (!$("runtimeList") || JSON.stringify(data) === latestTrace) return;
    latestTrace = JSON.stringify(data);
    const last = data.find((e) => e.summary);
    const map = last
      ? '<div class="graph">' +
        [
          ["Seed", last.basis],
          ["Simulator", "v" + last.versions.join(" → v")],
          ["Delta API", last.summary.total + " metrics"],
          ["review_summary", last.summary.changed + " changed"],
        ]
          .map(
            ([k, v]) =>
              "<button data-jump>" +
              esc(k) +
              "<small>" +
              esc(v) +
              "</small></button>",
          )
          .join("<span>→</span>") +
        '</div><button id="send">Use these metrics in Pipeline</button><div class="scroll"><table><thead><tr><th>Observed metric</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>' +
        last.metrics
          .map(
            (m) =>
              "<tr><td>" +
              esc(m.metric) +
              "</td><td>" +
              esc(m.before) +
              "</td><td>" +
              esc(m.after) +
              "</td><td><b>" +
              esc(m.change) +
              "</b></td></tr>",
          )
          .join("") +
        "</tbody></table></div>"
      : "";
    html(
      "runtimeList",
      map +
        (data.length
          ? data
              .map((e) =>
                detail(
                  time(e.at) +
                    " · " +
                    e.method +
                    " " +
                    e.path +
                    " · " +
                    e.status +
                    " · " +
                    e.ms +
                    " ms",
                  pretty(e),
                  !!e.summary,
                ),
              )
              .join("")
          : "<p>No requests recorded for this run. Start the runtime launcher for the verified patch.</p>"),
    );
    document.querySelectorAll("[data-jump]").forEach(
      (b) =>
        (b.onclick = () => {
          const raw = $("runtimeList").querySelector("details[open]");
          if (raw) raw.scrollIntoView({ behavior: "smooth" });
        }),
    );
    click("send", () => {
      sessionStorage.setItem(
        "repo-handoff",
        JSON.stringify({ run: run.id, id: last.id, metrics: last.metrics }),
      );
      location.assign("/?from=replay");
    });
  } catch (e) {
    note(e.message, true);
  }
}
for (const t of ["mapTab", "changes", "exchange", "runtime", "recording"])
  click(t, () => {
    tab = t;
    inspect();
  });
click("new", () => {
  if (editing) {
    editing = false;
    $("setup").hidden = true;
    $("current").hidden = !run;
    showDiscovery();
  } else setup();
  $("new").textContent = editing ? "Close setup" : "New run";
});
for (const op of ["start", "draft"])
  click(op, async () => {
    const spec = { intent: $("intent").value, contract: $("contract").value };
    spec.created = [];
    for (const r of roles) {
      spec[r] = { task: $("task" + r).value, paths: paths(r) };
      const newPath = $("newFile" + r).value.trim();
      if (newPath) {
        spec[r].paths.push(newPath);
        spec.created.push(newPath);
      }
    }
    spec.graph = newGraph.read();
    spec.proposal = proposal;
    spec.intent = spec.intent.trim() || spec.graph.app.title;
    spec.contract =
      spec.contract.trim() ||
      "Implement the ordered decision graph and return its first matching outcome. Keep the default result and pinned checks consistent.";
    spec.API.task =
      spec.API.task.trim() ||
      "Implement the assigned decisions in this scope and preserve unrelated behavior.";
    spec.Interface.task =
      spec.Interface.task.trim() ||
      "Use the decision contract in the assigned files. Make the resulting behavior visible and preserve unrelated behavior.";
    const result = await api(op, {
      spec,
      discovery: inference,
      parent: state.latest || null,
    });
    selected = "";
    tab = "mapTab";
    editing = false;
    $("setup").hidden = true;
    note(
      op === "draft"
        ? "Editable draft opened. No model calls yet."
        : "Workers started. Stop a worker before redirecting its draft.",
    );
    await refresh();
  });
click("remote", async () => {
  const { remote } = await api("remote");
  note(
    "GitHub " +
      state.repo.ref +
      " · " +
      remote.slice(0, 12) +
      (remote === state.repo.head
        ? " matches this checkout."
        : " differs from this checkout."),
  );
});
$("history").onchange = () => {
  selected = $("history").value;
  editing = false;
  tab = "mapTab";
  refresh();
};
$("briefInput").onchange = async () => {
  proposal = null;
  try {
    const f = $("briefInput").files[0];
    if (!f) return;
    if (f.size > 180000) throw Error("Select a proposal under 180 KB.");
    const input = JSON.parse(await f.text());
    const brief = await api("brief", { proposal: input });
    proposal = input;
    $("intent").value = brief.objective;
    $("briefDetails").textContent = brief.id + " · " + brief.policy;
  } catch (e) {
    $("briefDetails").textContent = e.message;
  }
};


const stream = new EventSource("/api/events");
stream.onopen = () => {
  $("connection").textContent = "Connected";
  refresh().catch((e) => note(e.message, true));
};
stream.onerror = () => ($("connection").textContent = "Reconnecting…");
let timer;
stream.addEventListener("activity", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.kind === "traffic" && msg.id === run?.id) {
    queueTraffic();
    return;
  }
  if (msg.kind === "repo" && (!msg.repo || msg.repo === repoId)) {
    timer ||= setTimeout(() => {
      timer = null;
      refresh().catch((e) => note(e.message, true));
    }, 100);
  }
});
setInterval(trace, 850);
// Observe edits from outside Studio as well as events emitted by workers.
// Refresh the whole workspace only if a gate changed, preserving focused controls.
let checking = false;
setInterval(async () => {
  if (checking || !active || !run?.graph || editing || document.hidden) return;
  const current = state;
  checking = true;
  try {
    const next = await api("assurance");
    if (state !== current) return;
    if (JSON.stringify(next.blockers) !== JSON.stringify(state.blockers))
      await refresh();
    else if (JSON.stringify(next.evidence) !== JSON.stringify(state.evidence)) {
      Object.assign(state, next);
      renderAssurance($("assurance"), state, { api, modal });
    }
  } catch (e) {
    note("Evidence check unavailable. " + e.message, true);
  } finally {
    checking = false;
  }
}, 5000);

function renderBlogPreview(preview) {
  const panel = $("blogPreview");
  panel.hidden = !preview;
  if (!preview) return;
  const local = /^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(preview.url || "");
  const current = run && active && run.status === "draft" && !editing;
  html("blogPreview",
    '<div class="row"><h2>Live blog preview</h2>' +
    (local ? '<a target="_blank" rel="noopener" href="' + esc(preview.url) + '">Open blog</a>' : '') +
    (local || preview.starting
      ? '<button id="stopBlogPreview">Stop preview</button>'
      : current && preview.configured
        ? '<button id="startBlogPreview">Start preview</button>' : '') + '</div>' +
    '<p>' + (local
      ? 'Running draft r' + esc(preview.rev) + ' · graph v' + esc(preview.version) + '. Register a throwaway account in the blog. Stop and start a new preview after changes.'
      : preview.starting ? 'Starting the disposable Flask database…'
      : !preview.configured ? 'Configure a local Python environment with Flask to enable previews.'
      : 'Compile a draft, then open the blog and follow requests on the intent graph. The preview uses a disposable database.') +
      '</p>');
  click("startBlogPreview", () => modal(
    "Start the Flask tutorial",
    "<p>Run this draft locally in a disposable working copy. Start only if you trust the code in the current revision.</p>",
    "Run trusted draft",
    async () => { await api("startBlogPreview"); await refresh(); },
  ));
  click("stopBlogPreview", async () => { await api("stopBlogPreview"); await refresh(); });
}
click("importBlog", () => modal(
  "New live blog demo",
  '<p>Import a clean copy of the pinned Flask tutorial. Use the same intent, graph and worker controls as any repository.</p><p id="blogPending" role="status"></p>',
  "Import Flask tutorial",
  async () => {
    $("blogPending").textContent = "Cloning the tutorial…";
    const { repo } = await api("importBlog");
    selectRepo(repo);
  },
));

function selectRepo(id) {
  location.assign("/repo?repo=" + encodeURIComponent(id));
}
$("repoPicker").onchange = () => selectRepo($("repoPicker").value);
click("importRepo", () =>
  modal(
    "Import from GitHub",
    '<label>GitHub URL or owner/repository<input id="gitUrl" autocomplete="off" placeholder="owner/repository"></label><label>Branch (optional)<input id="gitRef" placeholder="Default branch"></label><p>Studio makes a separate local checkout. This workspace shares file names and selected drafts with team members. Import only repositories they can access. Private imports use your Git credentials.</p><p id="pending" role="status"></p>',
    "Import repository",
    async () => {
      $("pending").textContent = "Cloning the selected branch…";
      try {
        const r = await api("import", {
          url: $("gitUrl").value,
          ref: $("gitRef").value.trim(),
        });
        selectRepo(r.repo);
      } finally {
        $("pending").textContent = "";
      }
    },
  ),
);

function openSource(row, line, removed = false) {
  const path = row.path,
    role = row.role;
  const before = run.files[path];
  const editable =
    !!run.graph &&
    !removed &&
    host &&
    active &&
    !["running", "paused", "stopping", "proposed"].includes(
      run.agents[role].status,
    ) &&
    !["applied", "reviewing"].includes(run.status);
  const body =
    removed === "previous"
      ? run.previous[path]
      : removed
        ? run.original[path]
        : before;
  modal(
    path +
      (removed === "previous"
        ? " · previous draft"
        : removed
          ? " · original"
          : ""),
    "<p>" +
      (editable
        ? "Saving updates the flow and clears any previous review."
        : "Read only. Stop an active worker before editing its draft.") +
      '</p><textarea aria-label="Source" id="text" spellcheck="false" ' +
      (editable ? "" : "readonly") +
      "></textarea>",
    editable ? "Save draft" : "Done",
    async () => {
      if (editable && before !== $("text").value)
        await api("edit", { role, path, before, value: $("text").value });
    },
  );
  const el = $("text");
  el.value = body;
  if (line) {
    const parts = el.value.split("\n");
    const offset = parts
      .slice(0, line - 1)
      .reduce((a, b) => a + b.length + 1, 0);
    el.focus();
    el.setSelectionRange(offset, offset + (parts[line - 1]?.length || 0));
    el.scrollTop = Math.max(
      0,
      (line - 4) * parseFloat(getComputedStyle(el).lineHeight),
    );
  }
}
const captions = {
  request: "Calls",
  handler: "Handles",
  storage: "Storage",
  access: "Access",
  field: "Field",
  dependency: "Imports",
};
function renderMap() {
  const info = state.observation;
  const rev = run.events.filter((e) => e.file).length;
  const items = state.impact;
  const facts = items.flatMap((row, i) =>
    row.changes.map((x) => ({ ...x, i })),
  );
  const added = facts.filter((f) => f.state === "added").length;
  const removed = facts.filter((f) => f.state === "removed").length;
  const modified = facts.filter((f) => f.state === "modified").length;
  let links = [];
  for (const f of facts.filter(
    (f) => f.type === "request" && f.state !== "removed",
  )) {
    const other = facts.filter(
      (x) =>
        x.type === "handler" && x.state !== "removed" && x.value === f.value,
    );
    for (const x of other) links.push([f, x]);
  }
  const link = (f, label) =>
    '<button data-src="' +
    f.i +
    '" data-line="' +
    f.line +
    '">' +
    esc(label) +
    "</button>";
  const paths = links
    .slice(0, 8)
    .map(
      ([f, x]) =>
        '<div class="route">' +
        link(f, items[f.i].path) +
        "<span>→</span><code>" +
        esc(f.value) +
        "</code><span>→</span>" +
        link(x, items[x.i].path) +
        "</div>",
    )
    .join("");
  const rows = items
    .map((row, i) => {
      const changes = row.changes;
      const contents = changes
        .slice(0, showAll ? 160 : 6)
        .map(
          (x) =>
            '<button class="fact ' +
            x.state +
            '" data-src="' +
            i +
            '" data-line="' +
            x.line +
            '" data-old="' +
            (x.previous ? "previous" : x.state === "removed") +
            '"><small>' +
            { same: "", added: "+ ", removed: "− ", modified: "Δ " }[x.state] +
            captions[x.type] +
            "</small> " +
            esc(x.value) +
            " <small>L" +
            x.line +
            "</small></button>",
        )
        .join("");
      return (
        '<div class="strand"><div><small>' +
        esc(row.role) +
        (row.nodes?.length ? " · " + esc(row.nodes.join(", ")) : "") +
        (row.by ? " · last edit by " + esc(row.by) : "") +
        '</small><button class="source ' +
        (row.changed ? "edited" : "") +
        '" data-src="' +
        i +
        '">' +
        esc(row.path) +
        '</button></div><span aria-hidden="true">→</span><div class="facts">' +
        (contents || "<small>No recognized signals in this file</small>") +
        "</div></div>"
      );
    })
    .join("");
  const last = run.events.findLast((e) => e.file);
  html(
    "inspect",
    '<div id="sourceMap"><div class="row"><h3>Inferred from selected files</h3><small>Revision ' +
      rev +
      " · " +
      added +
      " added · " +
      modified +
      " updated · " +
      removed +
      ' removed</small><button id="expand">' +
      (showAll ? "Show fewer" : "All signals") +
      "</button></div>" +
      (last
        ? '<p class="lastEdit">' +
          esc(last.by || last.role) +
          " changed " +
          esc(last.file) +
          " at " +
          time(last.at) +
          "</p>"
        : "") +
      (paths
        ? "<small>Inferred from matching route patterns</small>" + paths
        : "") +
      rows +
      '<small>Select a file to inspect or edit it. Select a signal to jump to the matching line. Removed signals open the original or preceding draft.</small></div><div id="observed"></div>',
  );
  click("expand", () => {
    showAll = !showAll;
    renderMap();
  });
  for (const el of document.querySelectorAll("[data-src]"))
    el.onclick = () =>
      openSource(
        items[el.dataset.src],
        Number(el.dataset.line),
        el.dataset.old === "previous" ? "previous" : el.dataset.old === "true",
      );
  renderTraffic(info);
}
function renderTraffic(info) {
  if (!$("observed") || !info) return;
  const entries = Object.keys(run.files).filter((name) =>
    /\.html?$/i.test(name),
  );
  const controls =
    host && active
      ? '<button id="prepare">Prepare live copy</button><button id="watch">Observe local app</button>' +
        (entries.length ? '<button id="static">Preview HTML</button>' : "") +
        (info.active ? '<button id="disconnect">Stop observing</button>' : "")
      : "";
  const data = info.records;
  const current = run.events.filter((e) => e.file).length;
  const copy = info.copy;
  const rows = data
    .map(
      (x, i) =>
        '<tr class="' +
        (x.rev === current &&
        x.graph === run.graph?.version &&
        x.approval === run.protection?.approved?.digest
          ? ""
          : "past") +
        '"><td>' +
        time(x.at) +
        "<small> · r" +
        x.rev +
        "</small></td><td>" +
        esc(x.method) +
        " <code>" +
        esc(x.path) +
        "</code><small> " +
        esc(x.to) +
        (x.graph
          ? " · v" +
            x.graph +
            (x.outcome
              ? " · " + esc(x.outcome.node) + " " + esc(x.outcome.reason)
              : "")
          : "") +
        "</small></td><td>" +
        esc(x.status) +
        " " +
        (x.ms != null ? x.ms + " ms" : "") +
        "</td><td>" +
        esc(x.fields.join(", ") || "—") +
        "</td></tr>",
    )
    .join("");
  html(
    "observed",
    '<div class="row"><h3>Observed browser traffic</h3><small>' +
      (info.active
        ? info.mode === "static"
          ? "HTML preview connected"
          : "Local app connected"
        : "Disconnected") +
      "</small>" +
      controls +
      "</div>" +
      (copy
        ? '<p class="copy">' +
          (copy.error
            ? esc(copy.error)
            : "Live copy synced to r" +
              copy.rev +
              (copy.version ? " · graph v" + copy.version : "") +
              " · " +
              copy.skipped +
              " files skipped. Start your trusted dev server here with hot reload.") +
          "<code>" +
          esc(copy.path) +
          "</code></p>"
        : "") +
      '<div id="observedRoutes"></div>' +
      (data.length
        ? '<p><small>Revision at request start. A local server may still be rebuilding. Unrecognized paths are masked.</small></p><div class="scroll"><table><thead><tr><th>Time</th><th>Browser request</th><th>Response</th><th>JSON fields</th></tr></thead><tbody>' +
          rows +
          "</tbody></table></div>"
        : "<p>Observe a running local app to see browser requests and response fields here. A live copy receives draft edits while your dev server runs.</p>"),
  );
  const seen = new Set();
  const observedRoutes = [];
  for (const item of data) {
    if (item.rev !== current || seen.has(item.path) || item.to !== "App")
      continue;
    const matches = (type) =>
      state.impact.filter((row) =>
        row.changes.some(
          (x) =>
            x.type === type && x.value === item.path && x.state !== "removed",
        ),
      );
    const senders = matches("request"),
      handlers = matches("handler");
    if (!senders.length && !handlers.length) continue;
    seen.add(item.path);
    const names = (rows) =>
      rows.map((r) => esc(r.path) + " " + esc(r.nodes?.join(", "))).join(", ");
    observedRoutes.push(
      '<div class="route"><b>' +
        (names(senders) || "Browser") +
        "</b><span>→</span><code>" +
        esc(item.method) +
        " " +
        esc(item.path) +
        " · " +
        esc(item.status) +
        "</code><span>→</span><b>" +
        (names(handlers) || "Local app") +
        "</b></div>",
    );
  }
  if (observedRoutes.length)
    html(
      "observedRoutes",
      "<small>Latest requests matched by path to draft files</small>" +
        observedRoutes.slice(0, 6).join(""),
    );
  const spanNodes = new Map(info.spans.map((s) => [s.trace + s.id, s]));
  const hops = info.spans.map((s) => {
    const parent = spanNodes.get(s.trace + s.parent);
    return (
      "<tr><td><code>" +
      esc(s.trace) +
      "</code><br>" +
      time(s.at) +
      (s.rev == null ? "" : " · r" + s.rev) +
      "</td><td>" +
      esc(parent ? parent.service + " → " + s.service : s.service) +
      "</td><td>" +
      esc(s.target) +
      (s.graph ? " · v" + s.graph + " " + esc(s.nodes?.join(", ")) : "") +
      "</td><td>" +
      esc(s.status) +
      (s.ms != null ? " · " + s.ms + " ms" : "") +
      "</td></tr>"
    );
  });
  $("observed").insertAdjacentHTML(
    "beforeend",
    '<div class="row backend"><h3>Backend traces</h3><small>' +
      (info.collecting ? "Listening for OTLP/HTTP JSON" : "Disconnected") +
      "</small>" +
      (host && active
        ? '<button id="spans">' +
          (info.collecting ? "Copy configuration" : "Connect backend") +
          "</button>" +
          (info.collecting
            ? '<button id="stopSpans">Stop collection</button>'
            : "")
        : "") +
      "</div>" +
      (hops.length
        ? '<div class="scroll"><table><thead><tr><th>Trace</th><th>Service path</th><th>Operation</th><th>Result</th></tr></thead><tbody>' +
          hops.join("") +
          "</tbody></table></div>"
        : "<p>Connect an instrumented service to see reported API, database and queue operations.</p>"),
  );
  click("spans", () =>
    modal(
      "Connect backend telemetry",
      '<p>Copy local shell settings for a trusted service with an OpenTelemetry HTTP/JSON exporter. Apply them before starting it. The private trace key expires when you stop collection, start a new run or restart Studio.</p><p>Team members see service names, route patterns, parent relationships, status and duration. Studio discards raw span payloads.</p><p id="settings"></p>',
      "Enable and copy settings",
      async () => {
        const { token } = await api("connectSpans");
        const settings = [
          "export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=" +
            location.origin +
            "/v1/traces",
          "export OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/json",
          "export OTEL_EXPORTER_OTLP_TRACES_HEADERS=x-studio-token=" + token,
        ].join("\n");
        try {
          await navigator.clipboard.writeText(settings);
          note(
            "Trace settings copied. Paste into your development shell before starting the service.",
          );
        } catch {
          html(
            "settings",
            '<textarea readonly aria-label="Private settings">' +
              esc(settings) +
              "</textarea>",
          );
          throw Error(
            "Copy the private settings above, then close this dialog.",
          );
        }
      },
    ),
  );
  click("stopSpans", async () => {
    await api("stopSpans");
    await refresh();
  });
  click("prepare", () =>
    modal(
      "Prepare live copy",
      "<p>Studio copies regular tracked files, excluding .env files and symlinks, into a new folder. It syncs each draft edit, including unreviewed agent code. Only run a trusted project there in an isolated development environment without production secrets.</p>",
      "Prepare copy",
      () => api("prepare"),
    ),
  );
  click("watch", () =>
    modal(
      "Observe a local app",
      '<label>Trusted development server<input id="appUrl" value="http://localhost:3000/"></label><p>Interact in the separate Chromium window. The team can see request patterns, status, timing, selected JSON field names and numeric UI counters. Persistent mismatches and recoveries are logged in this draft. Keep production data out of this session.</p>',
      "Open browser",
      () => api("watch", { mode: "local", url: $("appUrl").value }),
    ),
  );
  click("static", () =>
    modal(
      "Preview selected HTML",
      '<label>Entry file<select id="entry">' +
        entries.map((x) => "<option>" + esc(x) + "</option>").join("") +
        "</select></label><p>Runs drafts in a separate browser and reloads on every edit. Only selected assets are served. Use trusted code.</p>",
      "Open preview",
      () => api("watch", { mode: "static", entry: $("entry").value }),
    ),
  );
  click("disconnect", async () => {
    await api("disconnect");
    await refresh();
  });
}
let trafficTimer;
function queueTraffic() {
  trafficTimer ||= setTimeout(async () => {
    trafficTimer = null;
    const id = run?.id;
    try {
      const info = await api("traffic");
      if (id === run?.id) {
        const panel = $("stateTrace");
        if (
          panel &&
          JSON.stringify(info.temporal) !==
            JSON.stringify(state.observation?.temporal)
        ) {
          const opened = !!panel.querySelector("details[open]");
          panel.innerHTML = temporalView(
            info,
            state.evidence?.stateLinks,
            active &&
              host &&
              run.status === "draft" &&
              !run.protection?.pending,
          );
          if (opened && panel.querySelector("details"))
            panel.querySelector("details").open = true;
        }
        state.observation = info;
        if (!editing) showDiscovery();
        renderTraffic(info);
        if (
          !document.getElementById("decisions").contains(document.activeElement)
        )
          drawGraph();
      }
    } catch (e) {
      note(e.message, true);
    }
  }, 120);
}
