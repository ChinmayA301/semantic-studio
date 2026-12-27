const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const base = (file) => file.split("/").at(-1);
const verbs = (r) => (r.methods.length ? r.methods.join(" / ") : "Route");
const step = (name, text, location) =>
  `<div class="pathStep"><small>${esc(name)}</small><b>${esc(text)}</b><small>${esc(location)}</small></div>`;
export function discoveryView(
  map,
  run,
  info,
  pick,
  options = [],
  open = false,
) {
  const origin = pick || run?.inferred;
  const routeList = map.handlers.filter(
    (h) =>
      !origin ||
      origin.routes.some(
        (r) =>
          r.file === h.file &&
          r.path === h.path &&
          (!r.methods || r.methods.join() === h.methods.join()),
      ),
  );
  const rev = run?.events.filter((x) => x.file).length;
  const spans = info?.spans || [];
  const changes = map.edges.filter((x) => x.added || x.removed);
  const links = map.edges
    .map(
      (x) =>
        `<li>${x.added ? "+ " : x.removed ? "− " : ""}${esc(x.from)}:${x.line} <strong>${esc(x.kind)}</strong> → ${esc(x.to)}</li>`,
    )
    .join("");
  const jump = (file, line) =>
    run && Object.hasOwn(run.files, file)
      ? `<button type="button" class="fileJump" data-map-file="${esc(file)}" data-map-line="${line}">${esc(base(file))}:${line}</button>`
      : esc(file) + ":" + line;
  const advice = routeList
    .flatMap((h) =>
      h.views.flatMap((v) =>
        v.fields
          .filter((f) => f.fallback)
          .map(
            (f) =>
              `<p class="mapWarning"><strong>Check empty values</strong> · ${jump(v.file, f.line)} · Clearing <b>${esc(f.name)}</b> can restore the saved value from ${esc(f.fallback)} on redisplay.</p>`,
          ),
      ),
    )
    .join("");
  const paths = (map.dependents || [])
    .map(
      (x) =>
        `<li>${x.test ? "Test" : "Consumer"} · ${esc(x.file)} → ${esc(x.via)} · ${x.depth} hop${x.depth === 1 ? "" : "s"}</li>`,
    )
    .join("");
  const module = origin?.module;
  const moduleFlow = module
    ? `<article class="routePath"><div class="steps">${step("Consumer", base(module.view), module.view)}${step("Function", module.handler, base(module.file) + ":" + module.line)}${step("Predicate", origin.field, "Inferred from a numeric condition")}</div></article>`
    : "";
  const routes = routeList
    .slice(0, 5)
    .map((h) => {
      const view = h.views[0],
        guard = h.guards[0],
        primary = h.methods.find((v) => v !== "GET") || h.methods[0];
      const observed = (info?.records || []).find(
        (x) =>
          x.to === "App" &&
          x.method === primary &&
          x.path === h.path &&
          x.rev === rev &&
          x.graph === run?.graph.version,
      );
      const saved =
        run?.receipts?.filter(
          (s) =>
            s.target === primary + " " + h.path &&
            s.rev === rev &&
            s.graph === run.graph.version,
        ) || [];
      const latest = saved[0];
      const source = spans.find(
        (s) =>
          s.target === primary + " " + h.path &&
          s.rev === rev &&
          s.graph === run?.graph.version,
      );
      const db = source
        ? spans
            .filter(
              (s) =>
                s.trace === source.trace &&
                s.parent === source.id &&
                s.rev === rev &&
                s.graph === source.graph &&
                s.target.includes(" · "),
            )
            .reverse()
            .map((s) => s.target)
        : latest?.operations || [];
      const shown = source || latest;
      const access = h.access.map((a) => a[0]).join(", ");
      const stores = h.stores.map((s) => s[0] + " " + s[1]).join(" · ");
      const line = guard ? guard.line : h.line;
      const fields = view?.fields
        .map(
          (f) =>
            f.name +
            (f.max != null ? " ≤ " + f.max : "") +
            (f.required ? " *" : "") +
            (f.pattern ? " · pattern" : ""),
        )
        .join(", ");
      const flow = [
        view
          ? step(
              view.client ? "Caller" : "Form",
              base(view.file),
              fields || view.file,
            )
          : "",
        view?.via
          ? step("Via", view.action, view.via.map(base).reverse().join(" → "))
          : "",
        step(verbs(h), h.path, base(h.file) + ":" + h.line),
        access
          ? step(
              "Access",
              access,
              h.calls.map((x) => x[0]).join(", ") || h.handler,
            )
          : "",
        guard
          ? step(
              h.nodes.join(" · ") || "Condition",
              guard.max
                ? guard.field +
                    " · " +
                    guard.min +
                    "–" +
                    guard.max +
                    (guard.trim ? " trimmed" : "")
                : guard.field + (guard.trim ? " after trim" : " present"),
              "Else → " + guard.result,
            )
          : "",
        stores ? step("Storage", stores, h.handler + "()") : "",
      ].join("");
      return `<article class="routePath"><div class="steps">${flow}</div><div class="routeMeta"><small>${jump(h.file, line)} ${h.changed ? " · draft changed" : ""}${h.guardChanged ? " · condition changed" : ""}</small>${shown || observed ? `<span class="seenFlow">${source ? "Trace" : latest ? "Saved trace" : "Browser"} · ${esc(primary)} ${esc(shown?.status || observed?.status)}${db.length ? " → " + esc(db.join(" → ")) : ""} · ${new Date((shown || observed).at).toLocaleTimeString()}</span>` : "<small>Inferred from source</small>"}</div></article>`;
    })
    .join("");
  const dependencies =
    !routes && !moduleFlow
      ? map.edges
          .filter((e) => e.kind === "imports" && !e.removed)
          .slice(0, 3)
          .map(
            (e) =>
              `<article class="routePath"><div class="steps">${step("Imports from", base(e.from), e.from + ":" + e.line)}${step("Dependency", base(e.to), e.to)}</div></article>`,
          )
          .join("")
      : "";
  const rule = (r) =>
    r ? [r.field, r.op, r.value, "→", r.result].join(" ") : "no rule";
  const live = info?.preview,
    loaded = live
      ? { rev: live.rev, graph: live.version, edges: info.modules }
      : run?.loaded;
  const seen = loaded?.edges || [];
  const known = new Set(
    map.edges.filter((e) => !e.removed).map((e) => e.from + "|" + e.to),
  );
  const runtime = seen
    .map(
      (e) =>
        `<li>${esc(e.from)} → ${esc(e.to)}${known.has(e.from + "|" + e.to) ? "" : " · outside displayed links"}</li>`,
    )
    .join("");
  const history = (run?.receipts || [])
    .slice(0, 12)
    .map(
      (r) =>
        `<li>${new Date(r.at).toLocaleTimeString()} · draft r${r.rev} · ${esc(r.target)} → ${esc(r.status)} · ${esc(r.operations.join(" → ") || "No storage span")} · ${esc(r.nodes.join(", "))}</li>`,
    )
    .join("");
  return `<div class="scanHeader"><b>Repository map</b><small>${map.scanned} of ${map.eligible} eligible files · ${map.totalRoutes} routes · ${map.totalEdges} links${map.parserMisses ? " · " + map.parserMisses + " parse gaps" : ""}</small></div>
 ${loaded ? `<div class="routeMeta"><small>${live ? "Node observer" : "Saved Node evidence"} · r${loaded.rev} · graph v${loaded.graph} · ${seen.length} resolved module links</small></div>` : ""}
 ${live && (live.rev !== rev || live.version !== run?.graph.version) ? '<p class="mapWarning">The running app is behind this draft. Previous traffic does not verify these edits.</p>' : ""}
 ${options.length ? `<div class="suggested">${options.map((o) => `<button data-suggestion="${o.id}" aria-pressed="${o.id === pick?.id}">${esc(o.title)}</button>`).join("")}</div><small>Suggested from source. Choosing a different path replaces the draft settings.</small>` : origin ? `<p>${esc(origin.title)} · inferred starting point</p>` : ""}
 ${moduleFlow || routes || dependencies || "<p>No connected route matched this scope. Inspect the module links below. No rule was assumed.</p>"}
 ${advice}
 ${(map.conflicts || []).map((c) => `<p class="mapWarning"><strong>Input limit mismatch</strong> · ${jump(c.file, c.line)} · ${esc(c.field)} allows ${c.ui} characters in the form and ${c.server} at ${esc(c.path)}.</p>`).join("")}
 ${map.lostDecision ? '<p class="mapWarning">The original decision can no longer be inferred. Check the guard, its callers and any parse gaps.</p>' : ""}
 ${map.changedInputs && run?.inferred ? `<p class="mapWarning"><strong>Rule differs from the draft</strong> · Source now suggests “${esc(map.detected.rules.map(rule).join(" / "))}”. The saved graph still uses “${esc(run.graph.app.rules.map(rule).join(" / "))}”. Review the rule in Edit decisions.</p>` : ""}
 ${origin && routeList.length < origin.routes.length ? '<p class="bad">A previously mapped route is missing. Check the decision links.</p>' : ""}
 <details ${open ? "open" : ""}><summary>Sources and evidence · ${map.edges.length} links shown${paths ? " · " + map.dependents.length + " dependents" : ""}${changes.length ? " · " + changes.length + " changed" : ""}${history ? " · " + run.receipts.length + " recorded requests" : ""}</summary>
 <p>Arrows are source inferences. Only observed HTTP responses and reported storage operations are runtime evidence. Decision IDs identify linked scope, not proof that a branch ran.</p>
 <ul>${history}</ul>${runtime ? "<b>Node module resolutions · r" + loaded.rev + "</b><ul>" + runtime + "</ul>" : ""}${paths ? "<b>Downstream consumers and tests</b><ul>" + paths + "</ul>" : ""}<ul>${map.handlers.map((h) => `<li>${esc(verbs(h))} ${esc(h.path)} → ${esc(h.file)}:${h.line} · ${esc(h.handler)} ${esc(h.access.map((a) => a[0]).join(", "))}</li>`).join("")}</ul><ul>${links}</ul></details>`;
}
