import { domainErrors } from "./assurance.js";
import { previewContract } from "./assurance-view.js";
import { validate, operators, form } from "./engine.js";
import {
  casesFor,
  impactPreview,
  evaluate,
  results,
  starter,
  linked,
} from "./decision-model.js";

const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const summary = (input) =>
  Object.entries(input)
    .map(([k, v]) => esc(k) + " = " + esc(v))
    .join(", ");
const button = (name, label) =>
  '<button type="button" data-action="' + name + '">' + label + "</button>";
const text = (label, value, prop) =>
  "<label>" +
  label +
  '<input data-prop="' +
  prop +
  '" maxlength="80" value="' +
  esc(value) +
  '"></label>';
const fromApp = ({ app, checks }) => ({
  app: structuredClone(app),
  checks: structuredClone(checks || []),
  nodes: [...app.rules, null].map((_, i) => ({ id: "D" + (i + 1), paths: [] })),
  probe: null,
});
function blank() {
  return fromApp({
    app: {
      title: "",
      rules: [{ field: "", op: ">=", value: 1, result: "" }],
      fallback: "",
    },
  });
}
const nextId = (g) =>
  "D" + (1 + Math.max(...g.nodes.map((x) => Number(x.id.slice(1)))));
function checkList(g, scores, editable) {
  return (
    scores
      .map(
        (v, i) =>
          '<div class="case ' +
          (v.passed ? "good" : "bad") +
          '"><button type="button" data-case="' +
          i +
          '"><b>' +
          esc(v.node || "Input") +
          " · " +
          (v.passed ? "Pass" : "Fail") +
          "</b> " +
          summary(g.checks[i].input) +
          " → " +
          esc(v.result ?? v.error) +
          (v.passed ? "" : " · expected " + esc(g.checks[i].expected)) +
          "</button>" +
          (editable
            ? '<button type="button" aria-label="Remove check ' +
              (i + 1) +
              '" data-delete="' +
              i +
              '">×</button>'
            : "") +
          "</div>",
      )
      .join("") ||
    "<p>Try an input and pin the expected result before review.</p>"
  );
}
export function designer(
  root,
  { initial, api, getPaths, request, active = false, contract },
) {
  let g = initial?.nodes
      ? structuredClone(initial)
      : initial
        ? fromApp(initial)
        : blank(),
    input = {},
    library,
    serial = 0;
  const find = (s) => root.querySelector(s);
  const on = (key, handler) => {
    const el = find('[data-action="' + key + '"]');
    if (el)
      el.onclick = async () => {
        serial++;
        el.disabled = true;
        try {
          await handler();
        } catch (e) {
          find(".issue").textContent = e.message;
        } finally {
          el.disabled = false;
        }
      };
  };
  function constrain() {
    const all = getPaths();
    const copy = structuredClone(g);
    for (const n of copy.nodes) {
      if (!n.paths.length) n.paths = [...all];
      else if (n.paths.some((p) => !all.includes(p)))
        throw Error(
          "Update file links on " + n.id + " to match the current scope.",
        );
    }
    validate(copy.app);
    return copy;
  }
  function showImpact(error) {
    const panel = find(".impactPreview");
    if (!panel) return;
    previewContract(find(".contractPreview"), g, contract);
    if (error) {
      panel.dataset.changed = "true";
      panel.textContent = "Comparison paused. " + error;
      return;
    }
    const { total, changes, added } = impactPreview(initial, g);
    const label = (v) =>
      v.error ? "Cannot evaluate" : v.node + " · " + v.result;
    panel.dataset.changed = String(changes.length > 0);
    panel.innerHTML =
      "<b>" +
      (total
        ? changes.length + " of " + total + " saved cases affected"
        : "No saved cases to compare") +
      "</b>" +
      " · graph v" +
      initial.version +
      " → draft" +
      (added ? " · " + added + " new checks" : "") +
      changes
        .map(
          ({ input, before, after, unpinned, expected }) =>
            '<div class="impactRow"><small>' +
            summary(input) +
            "</small>" +
            "<div>" +
            esc(label(before)) +
            " → <strong>" +
            esc(label(after)) +
            "</strong></div>" +
            (unpinned
              ? "<small>Original check removed or replaced · expected " +
                esc(expected) +
                "</small>"
              : "") +
            "</div>",
        )
        .join("");
  }
  function preview() {
    const out = find(".try");
    try {
      validate(g.app);
    } catch (e) {
      showImpact(e.message);
      out.innerHTML = "<small>" + esc(e.message) + "</small>";
      return;
    }
    showImpact();
    out.innerHTML =
      '<div class="row"><h3>Try an input</h3>' +
      button("generate", "Suggest checks") +
      '</div><div class="exampleFields"></div><div class="row"><output></output><label>Expected outcome<input class="expected" maxlength="80"></label>' +
      button("pin", "Pin check") +
      '</div><div class="suite"></div>';
    const scores = results(g);
    find(".suite").innerHTML = checkList(g, scores, true);
    form(g.app, find(".exampleFields"), input, (v, result) => {
      input = v;
      find("output").textContent = result
        ? evaluate(g, input).node + " → " + result.result
        : "Complete the inputs";
      find(".expected").value = result?.result || "";
    });
    on("pin", () => {
      evaluate(g, input);
      const expected = find(".expected").value.trim();
      if (!expected) throw Error("Specify an expected result.");
      g.checks.push({ input: { ...input }, expected });
      preview();
    });
    on("generate", () => {
      const existing = new Set(g.checks.map((c) => JSON.stringify(c.input)));
      g.checks.push(
        ...casesFor(g.app).filter(
          (c) => !existing.has(JSON.stringify(c.input)),
        ),
      );
      preview();
    });
    for (const b of root.querySelectorAll("[data-case]"))
      b.onclick = () => {
        input = g.checks[b.dataset.case].input;
        preview();
      };
    for (const b of root.querySelectorAll("[data-delete]"))
      b.onclick = () => {
        serial++;
        g.checks.splice(Number(b.dataset.delete), 1);
        preview();
      };
  }
  function render() {
    const paths = getPaths();
    const routes = (i) => {
      const node = g.nodes[i];
      return (
        '<details class="bind"><summary>' +
        esc(node.id) +
        " · " +
        (node.paths.length
          ? node.paths.length + " linked files"
          : "All scoped files") +
        "</summary><p>Leave all unchecked to follow the whole scope.</p>" +
        ([...new Set([...paths, ...node.paths])]
          .map(
            (p) =>
              '<label><input type="checkbox" data-bind="' +
              i +
              '" value="' +
              esc(p) +
              '" ' +
              (node.paths.includes(p) ? "checked" : "") +
              "> " +
              esc(p) +
              "</label>",
          )
          .join("") || "<p>Select implementation files below first.</p>") +
        "</details>"
      );
    };
    root.innerHTML =
      '<div class="row"><h2>Decision rules</h2>' +
      button("propose", "Draft rules with AI") +
      (!active
        ? button("library", "Saved decisions") +
          button("sample", "Load example")
        : "") +
      '</div><p class="issue" role="status"></p><div class="library"></div>' +
      (active && initial?.nodes
        ? '<div class="impactPreview" aria-live="polite"></div><div class="contractPreview" aria-live="polite"></div>'
        : "") +
      text("Decision name", g.app.title, "title") +
      "<p>Evaluate in order. The first match sets the result.</p>" +
      g.app.rules
        .map(
          (r, i) =>
            '<div class="ruleEdit" data-index="' +
            i +
            '"><div class="row">' +
            routes(i) +
            (i ? button("up" + i, "Move up") : "") +
            (g.app.rules.length > 1 ? button("remove" + i, "Remove") : "") +
            '</div><div class="ruleFields">' +
            text("Input", r.field, "field") +
            '<label>Compare<select data-prop="op">' +
            operators
              .map(
                (v) =>
                  "<option " +
                  (v === r.op ? "selected" : "") +
                  ">" +
                  esc(v) +
                  "</option>",
              )
              .join("") +
            "</select></label>" +
            text("Number or flag", r.value, "value") +
            text("Result", r.result, "result") +
            "</div></div>",
        )
        .join("") +
      '<div class="row defaultEdit">' +
      routes(g.app.rules.length) +
      text("Otherwise", g.app.fallback, "fallback") +
      button("add", "Add rule") +
      "</div>" +
      '<div class="try"></div><details class="probe" ' +
      (g.probe ? "open" : "") +
      "><summary>Check a live API response" +
      (g.probe ? " · required" : " (optional)") +
      '</summary><p>Use a same-origin JSON response with your typed inputs and a string outcome at the top level. Enabling this blocks review until an observed result agrees.</p><div class="split">' +
      text("API path", g.probe?.path, "route") +
      text("Outcome field", g.probe?.field, "outcome") +
      "</div></details>";
    for (const el of root.querySelectorAll("[data-prop]")) {
      el.oninput = () => {
        const key = el.dataset.prop,
          row = el.closest("[data-index]");
        if (["route", "outcome"].includes(key)) {
          const path = find("[data-prop=route]").value.trim(),
            field = find("[data-prop=outcome]").value.trim();
          g.probe = path || field ? { path, field } : null;
        } else {
          const obj = row ? g.app.rules[row.dataset.index] : g.app,
            v = el.value.trim();
          obj[key] =
            key === "value"
              ? v === "true"
                ? true
                : v === "false"
                  ? false
                  : v
                    ? Number(v)
                    : NaN
              : v;
          preview();
        }
        serial++;
      };
    }
    for (const box of root.querySelectorAll("[data-bind]"))
      box.onchange = () => {
        serial++;
        const n = g.nodes[box.dataset.bind];
        n.paths = [
          ...box.closest("details").querySelectorAll("input:checked"),
        ].map((el) => el.value);
        box.closest("details").querySelector("summary").textContent =
          n.id +
          " · " +
          (n.paths.length
            ? n.paths.length + " linked files"
            : "All scoped files");
      };
    g.app.rules.forEach((_, i) => {
      on("up" + i, () => {
        for (const arr of [g.app.rules, g.nodes])
          arr.splice(i - 1, 0, ...arr.splice(i, 1));
        render();
      });
      on("remove" + i, () => {
        g.app.rules.splice(i, 1);
        g.nodes.splice(i, 1);
        render();
      });
    });
    on("add", () => {
      if (g.app.rules.length >= 10) throw Error("Use at most ten rules.");
      g.nodes.splice(-1, 0, { id: nextId(g), paths: [] });
      g.app.rules.push({ field: "", op: "==", value: true, result: "" });
      render();
    });
    on("sample", () => {
      g = fromApp(starter());
      input = {};
      render();
    });
    on("library", async () => {
      library = await api("library");
      find(".library").innerHTML =
        library
          .map((v, i) =>
            button(
              "open" + i,
              esc(v.app.title) +
                " · " +
                new Date(Number(v.id.split("-")[0])).toLocaleString(),
            ),
          )
          .join("") || "<p>No saved decisions yet.</p>";
      library.forEach((v, i) =>
        on("open" + i, () => {
          g = fromApp(v);
          input = {};
          render();
        }),
      );
    });
    on("propose", async () => {
      const prompt = request();
      if (!prompt.trim()) throw Error("Describe your intent first.");
      const ticket = ++serial;
      find(".issue").textContent = "Drafting rules…";
      let app;
      try {
        validate(g.app);
        app = g.app;
      } catch {}
      const proposed = await api("proposeGraph", { prompt, app });
      if (serial !== ticket)
        throw Error(
          "Rules changed while drafting. Retry with the latest edits.",
        );
      const previous = g;
      g = fromApp({ app: proposed, checks: previous.checks });
      let id = Number(nextId(previous).slice(1));
      const available = previous.app.rules.map((rule, i) => ({
        rule,
        node: previous.nodes[i],
      }));
      g.nodes = proposed.rules
        .map((r) => {
          const i = available.findIndex(
            (x) => x.rule.field === r.field && x.rule.op === r.op,
          );
          return i < 0
            ? { id: "D" + id++, paths: [] }
            : available.splice(i, 1)[0].node;
        })
        .concat(previous.nodes.at(-1));
      g.probe = previous.probe;
      render();
      find(".issue").textContent =
        "Proposed rules ready. Review file links and pinned checks.";
    });
    preview();
  }
  render();
  return {
    read: constrain,
    refresh: render,
    setLengthLimit({ field, min }, max) {
      const rule = g.app.rules.find((r) => r.field === field && r.op === ">");
      if (!rule || !Number.isSafeInteger(max) || max <= min || max >= 100000)
        throw Error("Enter a whole number above the minimum.");
      const before = rule.value;
      rule.value = max;
      const existing = g.checks.filter((c) => c.input[field] !== before + 1);
      const inputs = new Map(
        existing.map((c) => [JSON.stringify(c.input), c.input]),
      );
      for (const value of [min, max, max + 1]) {
        const sample = { [field]: value };
        inputs.set(JSON.stringify(sample), sample);
      }
      g.checks = [...inputs.values()].map((input) => ({
        input,
        expected: evaluate(g, input).result,
      }));
      serial++;
      render();
    },
  };
}

export function decisionView(
  root,
  { state, host, active, api, modal, open, begin, go },
) {
  const run = state.run,
    legacy = !run.graph;
  if (legacy && !state.verified) {
    root.innerHTML = "<p>Earlier run without a decision graph.</p>";
    return;
  }
  const g = run.graph || fromApp(starter());
  if (legacy) for (const n of g.nodes) n.paths = Object.keys(run.files);
  const editable =
    host && active && !["applied", "reviewing"].includes(run.status);
  const scores = results(g);
  const key = run.id + "-" + (g.version || 0);
  if (root.dataset.key !== key) {
    root.dataset.key = key;
    root.selected = g.nodes[0].id;
    root.input = g.checks[0]?.input || {};
  }
  const draw = () => {
    const current = g.nodes.find((n) => n.id === root.selected) || g.nodes[0];
    const bound = state.impact.filter((x) => current.paths.includes(x.path));
    const related = bound.flatMap((x) =>
      x.changes
        .filter(
          (c) =>
            c.state !== "removed" && ["handler", "request"].includes(c.type),
        )
        .map((c) => c.value),
    );
    const live = state.observation.records.filter(
      (r) =>
        r.graph === g.version &&
        r.approval === run.protection?.approved?.digest &&
        r.rev === run.events.filter((e) => e.file).length &&
        (r.outcome?.node === current.id || related.includes(r.path)),
    );
    const owners = [...new Set(bound.map((x) => x.role))];
    const passing = scores.filter((v) => v.passed).length;
    const q = state.checks;
    const failures = q
      ? [
          ...q.naming,
          ...q.results
            .filter(
              (r) =>
                r.graph === g.version &&
                r.revision === q.revision &&
                r.status === "failed",
            )
            .flatMap((r) => r.findings),
        ]
      : [];
    const branches = g.nodes
      .map((n, i) => {
        const r = g.app.rules[i];
        return (
          '<div class="branch"><button data-branch="' +
          n.id +
          '" aria-pressed="' +
          (n.id === current.id) +
          '"><small>' +
          n.id +
          " · " +
          (r ? (i ? "Otherwise if" : "If") : "Otherwise") +
          "</small><strong>" +
          (r ? esc(r.field) + " " + esc(r.op) + " " + r.value : "Default") +
          '</strong></button><span aria-hidden="true"></span><div class="result"><b>' +
          esc(r ? r.result : g.app.fallback) +
          "</b><small>" +
          n.paths.length +
          (n.paths.length === 1 ? " file" : " files") +
          " · " +
          scores.filter((c) => c.node === n.id).length +
          (scores.filter((c) => c.node === n.id).length === 1
            ? " check"
            : " checks") +
          (state.evidence?.browser || [])
            .filter((rule) => rule.node === n.id)
            .map((x) => " · UI " + esc(x.state))
            .join("") +
          (failures.some((f) => f.nodes.includes(n.id))
            ? ' · <strong class="bad">Repo finding</strong>'
            : "") +
          "</small></div></div>"
        );
      })
      .join("");
    root.innerHTML =
      '<div class="board"><div class="row boardTitle"><h2>' +
      esc(g.app.title) +
      "</h2><small>" +
      (legacy
        ? "Suggested from the saved contract"
        : "Graph v" + g.version + " · " + g.digest.slice(0, 8)) +
      "</small>" +
      (editable
        ? '<button id="revise" class="primary">' +
          (legacy ? "Build from this graph" : "Edit decisions") +
          "</button>"
        : "") +
      "</div>" +
      '<div class="canvasSplit"><div class="branches"><div class="inputLine"><b>Inputs</b> ' +
      validate(g.app)
        .map(([f, t]) => esc(f) + " <small>" + t + "</small>")
        .join(" · ") +
      "</div>" +
      branches +
      "</div>" +
      '<div class="tester"><div class="row"><h3>Behavior checks</h3><small>' +
      passing +
      " of " +
      scores.length +
      ' passing</small></div><div class="exampleFields"></div><output></output><div class="suite">' +
      checkList(g, scores, false) +
      "</div>" +
      (g.probe
        ? '<p class="' +
          (run.live?.passed ? "good" : "bad") +
          '">Live ' +
          esc(g.probe.path) +
          " · " +
          esc(run.live?.reason || "Awaiting observation") +
          "</p>"
        : "") +
      "</div></div>" +
      '<div class="connections"><div class="row"><b>' +
      current.id +
      " · " +
      (legacy ? "Proposed links" : "Implementation") +
      "</b><small>" +
      owners.map((r) => esc(r) + " " + esc(run.agents[r].status)).join(" · ") +
      '</small><button id="goFlow">' +
      live.length +
      (live.length === 1 ? " related request" : " related requests") +
      '</button><button id="goFiles">' +
      bound.filter((x) => x.changed).length +
      " files changed</button></div>" +
      (state.evidence?.browser || [])
        .filter((r) => r.node === current.id && r.authority)
        .map(
          (r) =>
            '<p class="' +
            (r.state === "stale" ? "bad" : "") +
            '">Server ' +
            (r.seen?.latest ?? "unknown") +
            " → selected " +
            (r.seen?.left ?? "missing") +
            " → response " +
            (r.seen?.result ?? "missing") +
            " → displayed " +
            (r.seen?.right ?? "hidden") +
            " · " +
            esc(r.state) +
            "</p>",
        )
        .join("") +
      '<div class="links">' +
      bound
        .map(
          (x, i) =>
            '<button data-jump-file="' + i + '">' + esc(x.path) + "</button>",
        )
        .join("") +
      "</div></div></div>";
    for (const b of root.querySelectorAll("[data-branch]"))
      b.onclick = () => {
        root.selected = b.dataset.branch;
        draw();
      };
    for (const b of root.querySelectorAll("[data-jump-file]"))
      b.onclick = () => open(bound[b.dataset.jumpFile]);
    root.querySelector("#goFlow").onclick = () => go("mapTab");
    root.querySelector("#goFiles").onclick = () => go("changes");
    for (const el of root.querySelectorAll("[data-case]"))
      el.onclick = () => {
        const idx = Number(el.dataset.case);
        root.input = g.checks[idx].input;
        root.selected = scores[idx].node || root.selected;
        draw();
      };
    form(g.app, root.querySelector(".exampleFields"), root.input, (v, res) => {
      root.input = v;
      const out = res ? evaluate(g, v) : null;
      const contract = run.protection?.approved?.contract;
      const invalid = contract && domainErrors(contract, v)[0];
      root.querySelector("output").textContent =
        invalid ||
        (out
          ? out.node +
            " → " +
            out.result +
            (contract?.relationships.length ? " · identity unverified" : "")
          : "Enter all inputs");
      for (const node of root.querySelectorAll("[data-branch]"))
        node
          .closest(".branch")
          .classList.toggle(
            "matched",
            !invalid && node.dataset.branch === out?.node,
          );
    });
    if (!legacy) {
      const file = Object.entries(run.artifacts).find(([name]) =>
        name.endsWith("/workflow.json"),
      );
      if (file) {
        const exportButton = document.createElement("button");
        exportButton.textContent = "Export workflow (rules only)";
        exportButton.onclick = () => {
          const link = document.createElement("a");
          link.download = "decision-v" + g.version + ".proposal.json";
          link.href = URL.createObjectURL(
            new Blob([file[1]], { type: "application/json" }),
          );
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        };
        root.querySelector(".boardTitle").append(exportButton);
      }
    }
    const edit = root.querySelector("#revise");
    if (edit)
      edit.onclick = () => {
        if (legacy) {
          begin(g);
          return;
        }
        let tool;
        const busy = run.status === "running";
        modal(
          "Edit graph v" + g.version,
          '<label>Intent<textarea id="nextIntent">' +
            esc(run.intent) +
            '</textarea></label><label>Implementation contract<textarea id="nextContract">' +
            esc(run.contract) +
            '</textarea></label><div class="designer" id="revisionDesigner"></div><p>Recompiling keeps the draft files, clears review and requires fresh implementation for both developers.</p>',
          busy ? "Stop workers and recompile" : "Save and recompile",
          async () => {
            await api("revise", {
              version: g.version,
              stop: busy,
              intent: document.getElementById("nextIntent").value,
              contract: document.getElementById("nextContract").value,
              graph: tool.read(),
            });
          },
        );
        tool = designer(document.getElementById("revisionDesigner"), {
          api,
          initial: g,
          active: true,
          contract: run.protection?.approved?.contract,
          getPaths: () => Object.keys(run.files),
          request: () => document.getElementById("nextIntent").value,
        });
      };
  };
  draw();
}
