// Read-only audit of a saved draft and its checkout. Never import or execute a
// checkout file, test, adapter or diff. Rebuild expected bytes from trusted code.
import { assertNew, branch, candidate, git, source } from "./checkouts.mjs";
import { stateLinks } from "./state-links.mjs";
import { codeRev, materialize } from "./decisions.mjs";
import { impact } from "./impact.mjs";
import { adapters } from "./decision-adapters.mjs";

// NUL-delimited names preserve spaces, rename endpoints and embedded newlines.
// Restrict paths shown to teammates just as the file picker does.
function checkout(root, run) {
  const rows = git(
    root,
    "-c",
    "core.fsmonitor=false",
    "status",
    "-z",
    "--porcelain=v2",
    "--branch",
    "--no-ahead-behind",
    "--no-renames",
    "--untracked-files=all",
    "--ignore-submodules=dirty",
  ).split("\0");
  const changed = new Set();
  let head, name;
  for (const row of rows) {
    if (row.startsWith("# branch.oid ")) head = row.slice(13);
    else if (row.startsWith("# branch.head ")) name = row.slice(14);
    else if (row.startsWith("? ")) changed.add(row.slice(2));
    else if (row.startsWith("1 "))
      changed.add(row.split(" ").slice(8).join(" "));
    else if (row.startsWith("u "))
      changed.add(row.split(" ").slice(10).join(" "));
    else if (row && !row.startsWith("# ")) throw Error("Unexpected Git status");
  }
  if (!head || !name) throw Error("No branch snapshot");
  if (run.head && head !== run.head) {
    if (!/^[a-f0-9]{40,64}$/.test(run.head))
      throw Error("Invalid base revision");
    for (const path of git(
      root,
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "-z",
      "--name-only",
      "--no-renames",
      run.head,
      "HEAD",
      "--",
    ).split("\0"))
      if (path) changed.add(path);
  }
  return {
    changed,
    moved: name !== branch || (!!run.head && head !== run.head),
  };
}

// A generated addition is always a single whole-file hunk. Check the actual
// outgoing bytes too, so matching file snapshots cannot mask a stale patch.
function generatedAddition(patch, path, text) {
  if (typeof patch !== "string" || !text.endsWith("\n")) return false;
  const [diff, mode, index, before, after, hunk, ...lines] = patch.split("\n");
  return (
    diff === `diff --git b/${path} b/${path}` &&
    mode === "new file mode 100644" &&
    /^index 0+\.\.[0-9a-f]+$/.test(index) &&
    before === "--- /dev/null" &&
    after === "+++ b/" + path &&
    (hunk === "@@ -0,0 +1," + (lines.length - 1) + " @@" ||
      (lines.length === 2 && hunk === "@@ -0,0 +1 @@")) &&
    lines.at(-1) === "" &&
    lines.slice(0, -1).every((s) => s.startsWith("+")) &&
    lines.map((s) => s.slice(1)).join("\n") === text
  );
}

function trace(run, observation, report, add) {
  const version = run.graph?.version,
    rev = codeRev(run);
  const approval = run.protection?.approved?.digest;
  const current = (row) =>
    row.graph === version && row.rev === rev && row.approval === approval;
  const { live, graph } = run;
  if (graph?.probe) {
    report.runtime = !live
      ? "pending"
      : live.version !== version ||
          live.rev !== rev ||
          live.approval !== approval
        ? "stale"
        : live.passed
          ? "match"
          : "mismatch";
    if (live)
      add(
        graph.probe.path,
        live.node || graph.probe.field,
        report.runtime === "stale" ? "Stale" : "Observed",
        `Probe v${live.version} · edit ${live.rev} · ${live.reason}`,
      );
    if (report.runtime === "stale" || report.runtime === "mismatch")
      report.failures.push(
        "Runtime evidence is " +
          report.runtime +
          (approval && report.runtime === "mismatch"
            ? ". Correct the draft or reapprove the contract before observing again."
            : ". Observe this revision again."),
      );
  }
  for (const pair of observation?.temporal?.relations || []) {
    const status = pair.state === "stale" ? "Stale" : "Inferred";
    add(
      pair.from + " = " + pair.left,
      pair.to + " = " + pair.right,
      status,
      "UI region " +
        pair.region +
        " · last agreed at " +
        pair.aligned +
        " · inferred from matching counters",
    );
  }
  for (const item of observation?.records || []) {
    add(
      "Browser",
      item.method + " " + item.path,
      current(item) ? "Observed" : "Stale",
      `${item.to} · ${item.status} · graph v${item.graph} · edit ${item.rev}`,
    );
  }
  for (const span of observation?.spans || []) {
    add(
      span.service,
      span.target,
      current(span) ? "Observed" : "Stale",
      `OTLP ${span.trace}/${span.id} · graph v${span.graph} · edit ${span.rev}`,
    );
    for (const node of span.nodes || [])
      add(
        node,
        span.target,
        current(span) ? "Inferred" : "Stale",
        `OTLP ${span.trace}/${span.id} · route or parent mapping`,
      );
  }
  if (observation?.copy?.error)
    report.limits.push(
      "Preview sync paused. Replace that copy before relying on it.",
    );
}

export function evidence(run, { root, observation, impact: rows } = {}) {
  const report = {
    failures: [],
    unmapped: [],
    drift: [],
    relationships: [],
    verified: [],
    runtime: "none",
    stateLinks: [],
    limits: [
      "Exact template matches verify bytes only. Other code requires tests and review.",
      "Source patterns are hints. Probes sample responses and cannot attest the deployed build.",
    ],
  };
  const add = (from, to, kind, source) =>
    report.relationships.push({ from, to, kind, source });
  const {
    graph,
    files,
    original,
    artifacts = {},
    generated = {},
    patches = {},
  } = run;
  const rev = graph ? "Graph v" + graph.version : "No graph";
  const assigned = new Set(),
    drift = new Set(),
    unmapped = new Set();
  for (const node of graph?.nodes || []) {
    for (const path of node.paths) {
      assigned.add(path);
      add(node.id, path, "Declared", rev + " · file binding");
      if (!Object.hasOwn(files, path)) drift.add(path);
    }
  }
  const expected = graph
    ? materialize(graph, run.id, run.protection?.approved?.contract)
    : {};
  const templates = new Set(Object.keys(expected));
  for (const path of [...Object.keys(artifacts), ...Object.keys(generated)]) {
    if (!templates.has(path)) {
      drift.add(path);
      unmapped.add(path);
    }
  }
  if (run.mission && graph) {
    const [policy, tests] = adapters(run.id, graph);
    expected["studio-policy.mjs"] = policy;
    expected["studio-policy.test.mjs"] = tests;
  }
  for (const [path, text] of Object.entries(expected)) {
    const artifact = templates.has(path);
    const content = (artifact ? artifacts : files)[path];
    const patch = (artifact ? generated : patches)[path];
    if (content !== text || !generatedAddition(patch, path, text))
      drift.add(path);
  }
  for (const path of new Set([
    ...Object.keys(files),
    ...Object.keys(patches),
  ])) {
    if (
      !assigned.has(path) &&
      (patches[path] || files[path] !== original[path])
    )
      unmapped.add(path);
  }
  if (root) {
    try {
      const { changed, moved } = checkout(root, run);
      if (moved)
        report.failures.push(
          "Checkout branch or commit moved. Refresh the draft.",
        );
      let hidden = 0;
      for (const path of changed) {
        if (assigned.has(path) || templates.has(path)) continue;
        if (!candidate(path)) hidden++;
        else unmapped.add(path);
      }
      if (hidden) unmapped.add(`${hidden} restricted path(s) hidden`);
      // Draft bytes live in the database. Only after apply should those bytes
      // exist on disk. Check even Git-ignored artifacts and missing files.
      const applied = run.status === "applied";
      for (const path of new Set([...assigned, ...templates])) {
        try {
          if (!applied && (templates.has(path) || run.created?.includes(path)))
            assertNew(root, path);
          else if (
            source(root, path) !==
            (applied ? (files[path] ?? artifacts[path]) : original[path])
          )
            drift.add(path);
        } catch {
          drift.add(path);
        }
      }
    } catch {
      report.failures.push(
        "Cannot establish checkout state. Restore or reconnect this checkout.",
      );
    }
    report.limits.push(
      "Checkout scan includes tracked and non-ignored untracked files, excluding nested submodule changes.",
    );
  } else report.limits.push("Checkout not inspected.");
  report.unmapped = [...unmapped].sort();
  report.drift = [...drift].sort();
  if (unmapped.size)
    report.failures.push(
      "Changes without decision links: " +
        report.unmapped.slice(0, 3).join(", "),
    );
  if (drift.size)
    report.failures.push(
      "Implementation drift: " + report.drift.slice(0, 3).join(", "),
    );
  for (const path of report.unmapped)
    add(
      "Unmapped change",
      path,
      "Unknown",
      "Checkout or draft · no decision link",
    );
  for (const path of report.drift)
    add(rev, path, "Stale", "Draft, template, patch or checkout differs");
  for (const path of Object.keys(expected)) {
    if (drift.has(path)) continue;
    report.verified.push(path);
    add(
      rev,
      path,
      "Verified",
      templates.has(path)
        ? "Compiler output and patch"
        : "Mission adapter and patch",
    );
  }
  for (const [path, draft] of Object.entries(files)) {
    let code = draft,
      origin = "draft";
    if (root && drift.has(path) && assigned.has(path)) {
      try {
        code = source(root, path);
        origin = "checkout";
      } catch {
        continue;
      }
    }
    for (const hint of stateLinks(path, code)) {
      report.stateLinks.push({ ...hint, origin });
      add(
        hint.component + "." + hint.prop,
        hint.state,
        "Inferred",
        path +
          ":" +
          hint.write +
          " · " +
          origin +
          " · async state also rendered at line " +
          hint.render +
          ". Check refresh when " +
          hint.prop +
          " changes.",
      );
    }
  }
  trace(run, observation, report, add);
  for (const item of rows || impact(run)) {
    if (!Object.hasOwn(expected, item.path))
      add(
        rev,
        item.path,
        "Unknown",
        "Custom implementation · behavior unverified",
      );
    for (const fact of item.changes)
      add(
        item.path,
        fact.value,
        fact.state === "removed" ? "Stale" : fact.kind,
        fact.source,
      );
  }
  return report;
}
