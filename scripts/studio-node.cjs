// Preload only for a trusted development server. Never collect concrete URLs,
// header values, SQL text, parameters, request bodies or response bodies.
const http = require("node:http"),
  net = require("node:net"),
  crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const { channel } = require("node:diagnostics_channel");
const { registerHooks } = require("node:module");
const { realpathSync } = require("node:fs");
const { relative } = require("node:path"),
  { fileURLToPath } = require("node:url");
const { isMainThread } = require("node:worker_threads");
const token = process.env.SS_TRACE_KEY;
if (isMainThread && /^[a-f0-9]{64}$/.test(token || "")) install();
function install() {
  const root =
    process.env.SS_TRACE_ROOT && realpathSync(process.env.SS_TRACE_ROOT);
  const port = Number(process.env.SS_TRACE_PORT || 4182);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
  const routes = JSON.parse(process.env.SS_TRACE_PATHS || "[]");
  const scope = new AsyncLocalStorage(),
    loaded = new Set();
  const id = (n) => crypto.randomBytes(n).toString("hex");
  function local(url) {
    if (!url?.startsWith("file:") || !root) return;
    const path = relative(root, fileURLToPath(url));
    if (
      path.startsWith(".") ||
      path.includes("node_modules/") ||
      !/[.][mc]?[jt]sx?$/.test(path)
    )
      return;
    return crypto.createHash("sha256").update(path).digest("hex").slice(0, 20);
  }
  if (registerHooks)
    registerHooks({
      resolve(spec, ctx, next) {
        const answer = next(spec, ctx);
        try {
          if (loaded.size < 1200) {
            const from = local(ctx.parentURL),
              to = local(answer.url);
            if (from && to) loaded.add(from + to);
          }
        } catch {}
        return answer;
      },
    });
  function mark(op, system = "sqlite") {
    const span = scope.getStore();
    if (span && !span.done && span.ops.length < 60)
      span.ops.push([op, system, Date.now() * 1e6]);
  }
  const op = (sql) =>
    /^\s*(SELECT|INSERT|UPDATE|DELETE|REPLACE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i
      .exec(sql)?.[1]
      ?.toUpperCase() || "QUERY";
  try {
    const { DatabaseSync } = require("node:sqlite");
    const proto = DatabaseSync.prototype,
      prepare = proto.prepare,
      exec = proto.exec;
    const operations = new WeakMap(),
      prototypes = new WeakSet();
    proto.prepare = function (...args) {
      const st = prepare.apply(this, args),
        p = Object.getPrototypeOf(st);
      operations.set(st, op(args[0]));
      if (!prototypes.has(p)) {
        prototypes.add(p);
        for (const key of ["run", "get", "all", "iterate"]) {
          const raw = p[key];
          if (typeof raw === "function")
            p[key] = function (...values) {
              const answer = raw.apply(this, values);
              mark(operations.get(this) || "QUERY");
              return answer;
            };
        }
      }
      return st;
    };
    proto.exec = function (...args) {
      const result = exec.apply(this, args);
      mark(op(args[0]));
      return result;
    };
  } catch {}
  channel("undici:request:create").subscribe(({ request }) =>
    mark(request.method, "fetch"),
  );
  channel("http.client.request.start").subscribe(({ request }) =>
    mark(request.method, "http"),
  );
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    if (typeof args[0] === "object" && args[0]?.port != null)
      args[0] = { ...args[0], host: "127.0.0.1" };
    else if (typeof args[0] === "number" || /^\d+$/.test(args[0])) {
      if (typeof args[1] === "string") args[1] = "127.0.0.1";
      else args.splice(1, 0, "127.0.0.1");
    }
    return listen.apply(this, args);
  };
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, res, ...rest) {
    if (event !== "request") return emit.apply(this, arguments);
    const parts = String(req.url).split("?")[0].split("/");
    const matched = routes.find(
      (r) =>
        r.split("/").length === parts.length &&
        r.split("/").every((x, i) => x === parts[i] || x === ":id"),
    );
    if (!matched) return emit.apply(this, arguments);
    const trace = { start: Date.now() * 1e6, ops: [], done: false };
    res.once("finish", () => {
      trace.done = true;
      try {
        send(trace, req.method, matched, res.statusCode);
      } catch {}
    });
    return scope.run(trace, () => emit.call(this, event, req, res, ...rest));
  };
  const attrs = (values) =>
    Object.entries(values).map(([key, v]) => ({
      key,
      value: { stringValue: String(v) },
    }));
  let lastSize = -1;
  function send(trace, method, path, status) {
    const traceId = id(16),
      spanId = id(8),
      end = Date.now() * 1e6;
    const spans = [
      {
        traceId,
        spanId,
        kind: 2,
        startTimeUnixNano: trace.start,
        endTimeUnixNano: end,
        attributes: attrs({
          "http.request.method": method,
          "http.route": path,
          "http.response.status_code": status,
        }),
      },
    ];
    for (const [verb, driver, time] of trace.ops)
      spans.push({
        traceId,
        spanId: id(8),
        parentSpanId: spanId,
        kind: 3,
        startTimeUnixNano: time,
        endTimeUnixNano: time,
        attributes: attrs(
          driver === "sqlite"
            ? { "db.system.name": driver, "db.operation.name": verb }
            : { "rpc.system": driver, "rpc.method": verb },
        ),
      });
    const batch = {
      resourceSpans: [
        {
          resource: { attributes: attrs({ "service.name": "node" }) },
          scopeSpans: [{ spans }],
        },
      ],
    };
    if (loaded.size !== lastSize) batch.studioModules = [...loaded];
    const request = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method: "POST",
        path: "/v1/traces",
        headers: {
          "content-type": "application/json",
          "x-studio-token": token,
        },
        timeout: 1200,
      },
      (r) => {
        r.resume();
        if (r.statusCode === 200 && batch.studioModules)
          lastSize = batch.studioModules.length;
      },
    );
    request.on("timeout", () => request.destroy());
    request.on("error", () => {});
    request.end(JSON.stringify(batch));
  }
}
