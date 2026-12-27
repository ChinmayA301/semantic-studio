import { randomBytes, createHash } from "node:crypto";
import { safePath } from "./observe.mjs";
import { linked } from "../public/decision-model.js";
import { evidence } from "./impact.mjs";
const attrs = (arr) =>
  Object.fromEntries(
    (arr ?? []).map(({ key, value }) => [
      key,
      value?.stringValue ?? value?.intValue,
    ]),
  );
const hash = (id) => createHash("sha256").update(id).digest("hex").slice(0, 12);
const label = (x, fallback) =>
  typeof x === "string" && /^[a-z][a-z0-9_.-]{0,47}$/i.test(x) ? x : fallback;
export function normalizeSpans(data, run, preview) {
  if (!Array.isArray(data?.resourceSpans))
    throw Error("Expected OTLP JSON resourceSpans.");
  const templates = Object.values(run.files).flatMap((text) =>
    [...evidence(text).values()]
      .filter(
        (x) =>
          ["request", "handler"].includes(x.type) && x.value.startsWith("/"),
      )
      .map((x) => x.value),
  );
  // Decorator prefixes can be outside a handler's literal route. Reuse
  // the source-derived route only for files still in this decision scope.
  const inferred = (run.inferred?.routes || []).filter((r) =>
    Object.hasOwn(run.files, r.file),
  );
  templates.unshift(...inferred.map((r) => r.path));
  if (run.graph?.probe) templates.unshift(run.graph.probe.path);
  const out = [];
  for (const resource of data.resourceSpans) {
    const service = label(
      attrs(resource.resource?.attributes)["service.name"],
      "Service",
    );
    for (const scope of resource.scopeSpans ?? [])
      for (const span of scope.spans ?? []) {
        if (out.length >= 500) throw Error("Limit each batch to 500 spans.");
        if (
          !/^[a-f0-9]{32}$/i.test(span.traceId) ||
          !/^[a-f0-9]{16}$/i.test(span.spanId)
        )
          throw Error("Invalid trace identifiers.");
        const a = attrs(span.attributes);
        const method = label(
          a["http.request.method"] ?? a["http.method"],
          "HTTP",
        );
        const route = a["http.route"] || a["url.path"];
        const db = a["db.system.name"] || a["db.system"];
        const message = a["messaging.system"];
        const kind =
          ["Unknown", "Internal", "Server", "Client", "Producer", "Consumer"][
            Number(span.kind)
          ] || "Internal";
        let target = kind;
        if (db)
          target =
            label(a["db.operation.name"] || a["db.operation"], "Query") +
            " · " +
            label(db, "Storage");
        else if (message) target = kind + " · " + label(message, "Queue");
        else if (route)
          target =
            method + " " + safePath(String(route).split(/[?#]/)[0], templates);
        else if (a["rpc.system"])
          target =
            label(a["rpc.method"], kind) +
            " · " +
            label(a["rpc.system"], "RPC");
        const start = Number(span.startTimeUnixNano) / 1e6;
        const ms =
          (Number(span.endTimeUnixNano) - Number(span.startTimeUnixNano)) / 1e6;
        const http = Number(
          a["http.response.status_code"] || a["http.status_code"],
        );
        const graph = run.events.findLast(
          (e) =>
            e.definition &&
            (preview
              ? e.definition.version === preview.version
              : e.at <= start),
        )?.definition;
        const routeKey = target.split(" ")[1];
        const paths =
          graph && routeKey && routeKey.startsWith("/")
            ? Object.entries(run.files)
                .filter(([, text]) =>
                  [...evidence(text).values()].some(
                    (x) =>
                      ["request", "handler"].includes(x.type) &&
                      x.value === routeKey,
                  ),
                )
                .map(([name]) => name)
            : [];
        for (const r of inferred) if (r.path === routeKey) paths.push(r.file);
        out.push({
          graph: graph?.version,
          approval: run.events.findLast(
            (e) =>
              e.approval &&
              e.at <= start &&
              (!preview || run.graph.version === preview.version),
          )?.approval,
          nodes: linked(graph, paths),
          at: Date.now(),
          trace: hash(span.traceId),
          id: hash(span.spanId),
          parent: span.parentSpanId ? hash(span.parentSpanId) : null,
          service,
          target,
          status:
            Number.isInteger(http) && http >= 100 && http <= 599
              ? String(http)
              : span.status?.code === 2
                ? "Error"
                : span.status?.code === 1
                  ? "OK"
                  : "Unset",
          ms: Number.isFinite(ms) && ms >= 0 ? Math.round(ms * 10) / 10 : null,
          rev:
            Number.isFinite(start) && start >= run.at
              ? run.events.filter((x) => x.file && x.at <= start).length
              : null,
        });
      }
  }
  return out;
}
export function spans(event) {
  let key,
    run,
    preview,
    aliases = new Map(),
    modules = [],
    records = [];
  function stop() {
    key = run = preview = undefined;
    aliases.clear();
    modules = [];
    records = [];
  }
  function start(current, pinned, paths = []) {
    if (run !== current || pinned || preview) stop();
    if (pinned) {
      preview = { rev: pinned.rev, version: pinned.version };
      for (const p of paths.filter((p) => /\.[cm]?[jt]sx?$/.test(p))) {
        const out = p
          .replace(/(^|\/)src\//, "$1dist/")
          .replace(/\.tsx?$/, ".js");
        for (const name of new Set([p, out])) {
          const k = createHash("sha256")
            .update(name)
            .digest("hex")
            .slice(0, 20);
          aliases.set(k, aliases.has(k) ? null : p);
        }
      }
    }
    run = current;
    key ??= randomBytes(32).toString("hex");
    return key;
  }
  function ingest(token, data) {
    if (!key || key !== token) return false;
    const items = normalizeSpans(data, run, preview);
    if (preview) {
      for (const span of items) {
        span.rev = preview.rev;
        if (span.graph !== preview.version) {
          span.nodes = [];
          span.approval = undefined;
        }
        span.graph = preview.version;
      }
      if (Array.isArray(data.studioModules)) {
        const seen = new Set(modules.map((m) => m.from + "|" + m.to));
        for (const k of data.studioModules.slice(0, 1200)) {
          if (
            typeof k !== "string" ||
            k.length !== 40 ||
            modules.length >= 1200
          )
            continue;
          const from = aliases.get(k.slice(0, 20)),
            to = aliases.get(k.slice(20));
          if (!from || !to || seen.has(from + "|" + to)) continue;
          modules.push({ from, to });
          seen.add(from + "|" + to);
        }
      }
    }
    records = [...items.reverse(), ...records].slice(0, 150);
    for (const span of records) {
      let cursor = span;
      for (let i = 0; !span.nodes.length && cursor?.parent && i < 12; i++) {
        cursor = records.find(
          (s) =>
            s.trace === span.trace &&
            s.id === cursor.parent &&
            s.graph === span.graph &&
            s.rev === span.rev,
        );
        if (cursor?.nodes.length) span.nodes = cursor.nodes;
      }
    }
    event("traffic", "Spans", "", null, { id: run.id });
    return true;
  }
  return {
    start,
    stop,
    matches: (t) => !!key && t === key,
    ingest,
    state: (id) =>
      id === run?.id
        ? {
            collecting: true,
            spans: records,
            ...(preview ? { preview, modules } : {}),
          }
        : { collecting: false, spans: [] },
  };
}
