import {
  assess,
  proposedContract,
  workerContract,
  domainErrors,
} from "./assurance.js";
import { results } from "./decision-model.js";

const escape = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const json = (x) => escape(JSON.stringify(x, null, 2));
const list = (a) =>
  a.length
    ? "<ul>" + a.map((v) => "<li>" + escape(v) + "</li>").join("") + "</ul>"
    : "";
const showInput = (x) =>
  Object.entries(x)
    .map(([k, v]) => escape(k) + " = " + escape(v))
    .join(" · ");
export function workerExample(g) {
  return (
    g?.app.title === "When should a developer step in?" &&
    g.app.rules.length === 2 &&
    g.app.rules[0].field === "idleSeconds" &&
    g.app.rules[1].field === "attempts" &&
    g.app.rules.every((r) => r.op === ">=") &&
    g.app.rules[0].value === 180 &&
    g.app.rules[1].value === 3 &&
    !assess(g, workerContract()).failures.length
  );
}
function metrics(report) {
  if (!report.samples) return "";
  return (
    '<div class="coverage">' +
    report.properties +
    " properties · " +
    report.samples +
    " tested inputs · " +
    report.boundWitnesses +
    (report.boundWitnesses === 1 ? " checked binding" : " checked bindings") +
    (report.uncovered
      ? " · " + report.uncovered + " sampled inputs without an expectation"
      : "") +
    (report.mutants
      ? "<br>" +
        report.killed +
        " of " +
        report.mutants +
        " rule mutations caught"
      : "") +
    (report.survivors.length
      ? "<br>Uncaught changes" + list(report.survivors)
      : "") +
    "</div>"
  );
}
function findings(r) {
  const f = r.findings?.[0];
  return (
    '<div class="verdict" data-failed="' +
    !!r.failures.length +
    '">' +
    (f
      ? "<strong>" +
        showInput(f.input) +
        "</strong><div>Expected <b>" +
        escape(f.expected) +
        "</b> · Got <b>" +
        escape(f.actual) +
        "</b></div>"
      : "") +
    (r.failures.length
      ? list(r.failures)
      : "<b>Sampled contract checks passed</b>") +
    metrics(r) +
    "</div>"
  );
}
function definitions(c) {
  return (
    '<div class="meaning">' +
    Object.entries(c.fields)
      .map(
        ([k, f]) =>
          "<div><b>" +
          escape(f.entity) +
          "." +
          escape(k) +
          "</b> · " +
          escape(f.type) +
          " · " +
          escape(f.unit) +
          (f.min != null ? " ≥ " + escape(f.min) : "") +
          (f.max != null ? " ≤ " + escape(f.max) : "") +
          "</div>",
      )
      .join("") +
    c.relationships
      .map(
        (x) =>
          "<div>" +
          escape(x.from) +
          " — " +
          escape(x.name) +
          " → " +
          escape(x.cardinality) +
          " " +
          escape(x.to) +
          "</div>",
      )
      .join("") +
    list(c.properties.map((p) => p.name + " → " + p.expected)) +
    "</div>"
  );
}
function compiler(result) {
  if (!result) return "";
  return (
    "<details><summary>Original compiler · " +
    result.constraints +
    " constraints · " +
    result.samples +
    " inputs" +
    (result.failures.length ? " · issue found" : " checked") +
    "</summary>" +
    list(result.failures) +
    (result.source
      ? '<a download="review.semantic" href="data:text/plain;charset=utf-8,' +
        escape(encodeURIComponent(result.source)) +
        '">Download .semantic</a>'
      : "") +
    "<pre>" +
    escape(result.source) +
    "</pre></details>"
  );
}
export function previewContract(element, graph, contract) {
  if (!element || !contract) return;
  element.innerHTML =
    "<strong>Approved contract</strong>" + findings(assess(graph, contract));
}
export function renderAssurance(root, s, { api, modal }) {
  const { run, actor, evidence: e, report } = s;
  if (!run.graph || !e) {
    root.replaceChildren();
    return;
  }
  const { approved, pending } = run.protection || {};
  const open = Array.from(
    root.querySelectorAll("details[open][data-view]"),
    (x) => x.dataset.view,
  );
  const editable = s.latest === run.id && run.status === "draft";
  const label = approved
    ? "Approved by " +
      escape(approved.reviewer) +
      " · " +
      approved.digest.slice(0, 10)
    : "No approved contract";
  const stats =
    e.verified.length +
    " template matches · " +
    e.unmapped.length +
    " unmapped · " +
    e.drift.length +
    " drifted · API " +
    escape(e.runtime);
  root.innerHTML = `<div class="row"><h3>Behavioral contract</h3><span>${label}${pending ? " · approval pending" : ""}</span>
    ${editable && actor.role === "owner" ? '<button id="proposeContract">' + (pending ? "Revise proposal" : approved ? "Propose amendment" : "Define contract") + "</button>" : ""}
    ${editable && pending && actor.role === "reviewer" ? '<button class="primary" id="approveContract">Review proposal</button>' : ""}</div>
    ${approved ? `<details data-view="approved"><summary>${escape(approved.contract.source)} · ${approved.contract.checks.length} protected examples</summary>${definitions(approved.contract)}${findings(report)}${compiler(report.compiler)}<pre>${json(approved.contract)}</pre></details>` : ""}
    ${pending && actor.role === "owner" ? "<p>Ask a separate reviewer to open this repository and choose Review proposal. The existing contract stays in force.</p>" : ""}
    ${pending ? '<details data-view="pending"><summary>Proposed by ' + escape(pending.author) + " · " + escape(pending.reason) + "</summary><pre>" + json(pending.contract) + "</pre></details>" : ""}
    ${e.failures.length ? '<div class="error">' + list(e.failures) + "</div>" : ""}
    ${actor.role === "owner" && s.latest === run.id ? '<div class="row"><button id="previewContext">Worker context</button><button id="classifyLocal">Classify intent locally</button></div><div id="scopedOutput" aria-live="polite"></div>' : ""}
    ${consistencyView(e.consistency)}
    ${(e.browser || [])
      .map(
        (
          x,
        ) => `<div class="verdict" data-failed="${x.state !== "passed"}"><strong>${escape(x.node)} browser check · ${escape(x.state)}</strong><p>${escape(x.from)} must match ${escape(x.to)} after ${x.graceMs} ms in region ${x.region}.</p>
    <p>${x.authority ? "Server " + escape(x.authority.field) + " = " + (x.seen?.latest ?? "unknown") + " · selected " + (x.seen?.left ?? "missing") + " · response " + (x.seen?.result ?? "missing") + " · displayed " + (x.seen?.right ?? "hidden") : "Page only · server freshness unchecked"}</p>
    <small>${x.state === "stale" ? "Server and page revisions differ. Refresh the page and rerun the action before review." : x.state === "unverified" ? "Reopen the observed page and verify the version source." : x.state === "failed" ? "Failure retained. Correct the draft and repeat the transition." : x.state === "passed" ? "Observed a fresh transition." : "Observe a settled match, change the context, then wait for the new result."}</small>
    ${editable && actor.role === "owner" && !pending ? '<button data-remove-check="' + escape(x.key) + '">Propose removal</button>' : ""}</div>`,
      )
      .join("")}
    <div id="stateTrace">${temporalView(s.observation, e.stateLinks, editable && actor.role === "owner" && !pending)}</div>
    <details data-view="evidence"><summary>Evidence · ${stats}</summary>
    <p>Saved draft and local checkout. The visible tab rechecks every five seconds.</p>
    <div class="proofList">${e.relationships.map((r) => "<div><b>" + escape(r.kind) + "</b><span>" + escape(r.from) + " → " + escape(r.to) + "<small>" + escape(r.source) + "</small></span></div>").join("")}</div>${list(e.limits)}</details>`;
  for (const d of root.querySelectorAll("details[data-view]"))
    d.open = d.open || open.includes(d.dataset.view);
  const preview = root.querySelector("#previewContext"),
    local = root.querySelector("#classifyLocal");
  for (const btn of [preview, local])
    if (btn)
      btn.onclick = async () => {
        const out = root.querySelector("#scopedOutput");
        btn.disabled = true;
        out.textContent = "Reading local context…";
        try {
          if (btn === preview) {
            const rows = await api("contextPreview");
            out.innerHTML = list(
              rows.map(
                (x) =>
                  x.role +
                  " · " +
                  x.decisions.join(", ") +
                  " · " +
                  x.checks +
                  " of " +
                  x.total +
                  " examples · " +
                  "Draft scope" +
                  " · " +
                  x.paths.join(", "),
              ),
            );
          } else {
            const hint = await api("classifyTask");
            out.textContent =
              hint.model +
              " · " +
              hint.tier +
              " · " +
              hint.summary +
              " (" +
              (hint.input + hint.output) +
              " local tokens)";
            const picker = document.querySelector(".model-picker select");
            if (picker && [...picker.options].some((x) => x.value === "auto")) {
              const use = document.createElement("button");
              use.textContent = "Use suggested profile";
              use.onclick = () => {
                picker.value = "auto";
                picker.onchange();
                const model = document.querySelectorAll(
                  ".model-picker select",
                )[1];
                model.value = hint.tier;
                model.onchange();
                use.remove();
              };
              out.append(use);
            }
          }
        } catch (err) {
          out.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      };
  root.onclick = (event) => {
    const b = event.target.closest("[data-promote],[data-remove-check]");
    if (!b || pending || actor.role !== "owner" || !editable) return;
    const remove = b.hasAttribute("data-remove-check");
    const c =
      approved?.contract ||
      (workerExample(run.graph)
        ? workerContract()
        : proposedContract(run.graph));
    const id = remove ? b.dataset.removeCheck : b.dataset.promote;
    const screen = b.dataset.screen;
    const source = s.observation?.temporal?.relations.find(
      (x) => x.id === id,
    )?.authority;
    modal(
      remove ? "Remove browser check" : "Protect an observed relationship",
      `<div class="contractForm"><p>${escape(b.parentElement.querySelector("strong").textContent)}</p>
       ${remove ? "<p>This will remove the blocking requirement after separate approval.</p>" : `<label>Responsible decision<select id="guardNode">${run.graph.nodes.map((n, i) => '<option value="' + n.id + '">' + n.id + " · " + escape(run.graph.app.rules[i]?.result || run.graph.app.fallback) + "</option>").join("")}</select></label><p>Require agreement within 850 ms on this screen. After approval, show a matching baseline and then a changed, matching result. A persistent mismatch blocks review and apply.</p>`}
       ${remove ? "" : source ? "<p>Also verify the server revision. After independent approval Studio will repeat the observed local GET " + escape(source.path) + " (" + escape(source.field) + ") every two seconds and before review or apply. Compare it with " + escape(source.method + " " + source.resultPath + " · " + source.output) + ". Approve only a safe read.</p>" : "<p>Page only. No unique server revision source was observed.</p>"}
       <label>Why should this change?<input id="guardWhy" maxlength="500"></label><details><summary>Behavioral contract for independent review</summary><pre>${json(c)}</pre></details></div>`,
      "Submit for approval",
      () =>
        api("submitContract", {
          previous: approved?.digest ?? null,
          pending: null,
          contract: c,
          reason: document.getElementById("guardWhy").value,
          browser: remove
            ? { id, remove: true }
            : { id, screen, node: document.getElementById("guardNode").value },
        }),
    );
  };
  const submit = root.querySelector("#proposeContract");
  if (submit)
    submit.onclick = () => {
      const c =
        pending?.contract ||
        approved?.contract ||
        (workerExample(run.graph)
          ? workerContract()
          : proposedContract(run.graph));
      modal(
        "Propose a behavioral contract",
        `<div class="contractForm"><p>Confirm the examples independently. Specify entities, units, relationships, invariants and test inputs. Invite a reviewer through Team workspace. They can review the proposal from this repository in their own session.</p>
      <label>Source and reason for this proposal<input id="why" maxlength="500" value="${escape(pending?.reason)}"></label>
      <label>Editable contract JSON<textarea id="contractJSON" spellcheck="false">${json(c)}</textarea></label>
      <button id="previewRules">Check proposal</button><div id="proposalResult" aria-live="polite"></div></div>`,
        "Submit for approval",
        async () => {
          await api("submitContract", {
            reason: document.getElementById("why").value,
            contract: JSON.parse(document.getElementById("contractJSON").value),
            previous: approved?.digest ?? null,
            pending: pending?.digest ?? null,
          });
        },
      );
      const field = document.getElementById("contractJSON"),
        out = document.getElementById("proposalResult");
      field.oninput = () => out.replaceChildren();
      document.getElementById("previewRules").onclick = async () => {
        const raw = field.value;
        out.textContent = "Checking proposal…";
        try {
          const c = JSON.parse(raw);
          const answer = await api("checkContract", {
            graph: run.graph,
            contract: c,
          });
          if (raw === field.value)
            out.innerHTML =
              definitions(c) +
              findings(answer.report) +
              compiler(answer.compiler);
        } catch (err) {
          if (raw === field.value) out.textContent = err.message;
        }
      };
    };
  const approve = root.querySelector("#approveContract");
  if (approve)
    approve.onclick = () => {
      const c = pending.contract;
      modal(
        "Review proposed contract",
        `<div class="contractForm"><strong>${escape(pending.reason)}</strong><p>From ${escape(pending.author)} · graph v${pending.version} · ${pending.digest.slice(0, 12)}</p>
      <p>Browser checks before and after approval</p><pre>${json({ before: approved?.browser || [], proposed: pending.browser || [] })}</pre>
      ${changeSummary(approved?.contract, c)}${definitions(c)}${findings(assess(run.graph, c))}
      <p>Approval sets the expected behavior. Mismatches still block implementation review.</p>
      <pre>${json(c)}</pre>${approved ? "<details><summary>Prior contract</summary><pre>" + json(approved.contract) + "</pre></details>" : ""}
      <label><input type="checkbox" id="confirmReview"> I independently checked the source, obligations and any removals.</label></div>`,
        "Approve contract",
        async () => {
          if (!document.getElementById("confirmReview").checked)
            throw Error("Check the source before approving.");
          await api("approveContract", { digest: pending.digest });
        },
      );
    };
}

export function temporalView(info, links = [], canPromote = false) {
  const track = info?.temporal;
  const active = track?.relations.filter((r) => r.state === "stale") || [];
  if (!track && !links.length) return "";
  const history = track?.events || [];
  const label = {
    aligned: "Matched",
    stale: "Possible stale UI",
    recovered: "Matched again",
    ended: "Observation ended",
  };
  const details = history.filter(
    (x) =>
      x.state !== "aligned" ||
      history.some((e) => e.id === x.id && e.state === "stale"),
  );
  const warning = active
    .map(
      (
        x,
      ) => `<div class="verdict" data-failed="true" role="alert"><strong>Possible stale UI</strong>
    These ${escape(x.family)} values previously agreed at <b>${x.aligned}</b>. Now they show <b>${x.left}</b> and <b>${x.right}</b>.
    <div>${escape(x.from)} = ${x.left} · ${escape(x.to)} = ${x.right} · region ${x.region}</div>
    <small>Check whether the old result should refresh, clear, or keep its own label.</small></div>`,
    )
    .join("");
  const live = (track?.revisions || [])
    .map(
      (
        x,
      ) => `<div class="verdict" data-failed="${x.state === "stale"}" aria-live="polite">
    <strong>Observed revisions · ${escape(x.state)}</strong>
    <p>${escape(x.field)} ${x.latest} → selection ${x.selected ?? "missing"} → ${escape(x.output)} ${x.response ?? "missing"} → display ${x.displayed ?? "hidden"}</p>
    <small>${x.state === "stale" ? "The page and observed server response disagree. Refresh to see the latest revision. " : ""}From application traffic · advisory only</small></div>`,
    )
    .join("");
  return `<section class="temporalReview">${live}${warning}
  <details data-view="timeline" ${active.length ? "open" : ""}><summary>UI state · ${links.length} source hints · ${track ? track.relations.length + " inferred links" : "observer off"} · ${active.length} warnings</summary>
  <p>${track ? "Values that agreed in one region are checked for persistent differences. These suggestions do not change approval rules." : "Use Observe local app in Live flow to check whether rendered values stay in sync."}</p>
  ${canPromote && info.active ? (track?.relations || []).map((x) => `<div class="row"><strong>${escape(x.family)} · ${escape(x.from)} = ${x.left} / ${escape(x.to)} = ${x.right} · region ${x.region}</strong><button data-promote="${escape(x.id)}" data-screen="${escape(track.screen)}">Propose blocking check</button></div>`).join("") : ""}
  ${(details.length ? details : history)
    .slice(0, 14)
    .map(
      (
        x,
      ) => `<div class="temporalRow"><time>${escape(new Date(x.at).toLocaleTimeString())}</time><div><b>${label[x.state]}</b> · region ${x.region} · ${escape(x.from)} = ${x.left} · ${escape(x.to)} = ${x.right}
    ${x.source.length ? "<small>Earlier API matches · " + escape(x.source.join(", ")) + "</small>" : ""}
    ${x.latest.length ? "<small>Recent API matches · " + escape(x.latest.join(", ")) + "</small>" : ""}</div></div>`,
    )
    .join("")}
  ${links
    .slice(0, 12)
    .map(
      (
        x,
      ) => `<div class="temporalRow"><b>Inferred</b><div>When <b>${escape(x.component)}.${escape(x.prop)}</b> changes, should <b>${escape(x.state)}</b> refresh?
  <small>${escape(x.path)} · ${escape(x.origin)} · ${escape(x.loader)} at line ${x.write} · rendered at line ${x.render}</small></div></div>`,
    )
    .join("")}
  </details></section>`;
}

export function consistencyView(report) {
  if (!report) return "";
  const { agents, notes, history: h } = report;
  const items = (lines) =>
    lines.map((x) => "<p>" + escape(x) + "</p>").join("");
  return `<details data-view="consistency"><summary>Agent consistency · ${notes.length ? notes.length + " to check" : "Compare context"}${h ? " · " + h.changes.length + " changed checks" : ""}</summary>
 ${items(notes)}
 ${items(agents.map((a) => a.role + " · " + a.model + (a.graph ? " · graph v" + a.graph : " · no recorded graph handoff") + (a.handed ? " · received peer diff" : "")))}
 ${
   h
     ? `<p>Compared with ${escape(h.id.slice(0, 8))}, the prior saved run with this title in this repository. ${h.changes.length} of ${h.checks} earlier checks changed. ${h.added} added.</p>
 ${items(h.keys.length ? ["Changed versions · " + h.keys.join(", ")] : [])}
 ${items(h.models)}
 ${items(h.changes.map((c) => JSON.stringify(c.input) + " · " + c.from + " (" + (c.before || "?") + ") → " + c.to + " (" + (c.after || "?") + ")" + (c.unpinned ? " · expectation removed or replaced" : "")))}
 `
     : "<p>No earlier run with the same decision title in this repository.</p>"
 }
 <small>Draft comparisons use the recorded assignments and graph predictions. Deployment behavior and the exact model behind CLI defaults remain unknown.</small></details>`;
}
