import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { posix as path } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { source, candidate } from "./checkouts.mjs";
import { evidence, route } from "./impact.mjs";
import { dynamicFacts, resolveDynamic, bindInputs } from "./dynamic.mjs";
const require = createRequire(import.meta.url);
const digest = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const code =
  /\.(?:[mc]?[jt]sx?|py|vue|svelte|rb|java|go|php|rs|kt|html?|cs|jinja2?|sql)$/i;
const tests =
  /(?:^|\/)(?:tests?|__tests__|fixtures?|spec|mocks?)(?:\/|[_.-])|\.(test|spec)\./i;
const safe = (x) => /^\/[a-zA-Z0-9_./:-]{0,136}$/.test(x);
const unique = (xs) => [...new Set(xs)];
function scriptFacts(file, text) {
  const ts = require("typescript");
  const sfc = /\.(vue|svelte)$/.test(file);
  if (sfc)
    text = text
      .replace(/^[\s\S]*?<script\b[^>]*>/, (x) => x.replace(/[^\n]/g, " "))
      .split("</script>")[0];
  const sf = ts.createSourceFile(
    sfc ? file + ".ts" : file,
    text,
    ts.ScriptTarget.Latest,
    true,
  );

  const predicates = [];
  const imports = [],
    routes = [],
    requests = [];
  const line = (node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const str = (x) => (x && ts.isStringLiteralLike(x) ? x.text : "");
  const dynamic = dynamicFacts(ts, sf, line);
  function walk(n) {
    if (ts.isFunctionDeclaration(n) && n.body && n.name) {
      const [first, second] = n.body.statements;
      if (
        first &&
        ts.isIfStatement(first) &&
        ts.isBinaryExpression(first.expression)
      ) {
        const cond = first.expression,
          field = cond.left.getText(sf);
        const result = (stmt) => {
          const leaf = stmt && ts.isBlock(stmt) ? stmt.statements[0] : stmt;
          return leaf && ts.isReturnStatement(leaf) ? str(leaf.expression) : "";
        };
        const op = cond.operatorToken.getText(sf);
        if (
          ["<", ">", "<=", ">=", "==", "==="].includes(op) &&
          ts.isNumericLiteral(cond.right) &&
          n.parameters.some((p) => p.name.getText(sf) === field)
        )
          predicates.push({
            field,
            op: op === "===" ? "==" : op,
            value: Number(cond.right.text),
            result: result(first.thenStatement),
            fallback: result(first.elseStatement || second),
            handler: n.name.text,
            line: line(first),
          });
      }
    }
    if (n.moduleSpecifier && str(n.moduleSpecifier))
      imports.push([str(n.moduleSpecifier), line(n)]);
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText(sf);
      const arg = n.arguments[0];
      const targets =
        arg && ts.isArrayLiteralExpression(arg)
          ? arg.elements.map(str).filter(Boolean)
          : [str(arg)];
      const target = targets[0] || "";
      if (["import", "require"].includes(callee) && target)
        imports.push([target, line(n)]);
      const m = /^([\w$]+)\.(get|post|put|patch|delete)$/i.exec(callee);
      if (target.startsWith("/") && !target.startsWith("//")) {
        if (callee === "fetch" || (m && /axios|client|http/i.test(m[1]))) {
          const method = n.arguments[1]?.properties?.find(
            (p) => p.name?.getText(sf) === "method",
          );
          requests.push([
            route(target),
            line(n),
            m
              ? m[2].toUpperCase()
              : method
                ? str(method.initializer).toUpperCase()
                : "GET",
          ]);
        } else if (m && n.arguments.length >= 2) {
          const rec = {
            path: route(target),
            methods: [m[2].toUpperCase()],
            handler: callee,
            router: m[1],
            line: line(n),
            guards: [],
            stores: [],
            fields: [],
            templates: [],
            access: [],
            calls: [],
          };
          for (const middleware of n.arguments.slice(1, -1))
            if (ts.isIdentifier(middleware))
              rec.access.push([middleware.text, line(middleware)]);
            else if (ts.isCallExpression(middleware))
              rec.access.push([
                middleware.expression.getText(sf) +
                  "(" +
                  str(middleware.arguments[0]) +
                  ")",
                line(middleware),
              ]);
          function inspect(x) {
            if (
              ts.isIfStatement(x) &&
              ts.isPrefixUnaryExpression(x.expression) &&
              x.expression.operator === ts.SyntaxKind.ExclamationToken
            ) {
              const field =
                /^(?:(?:req|request)\.(?:body|query|params)\.)?([A-Za-z_]\w{0,38})(\.trim\(\))?$/.exec(
                  x.expression.operand.getText(sf),
                );
              const first = ts.isBlock(x.thenStatement)
                ? x.thenStatement.statements[0]
                : x.thenStatement;
              if (
                field &&
                first &&
                (ts.isReturnStatement(first) || ts.isThrowStatement(first))
              ) {
                rec.fields.push([field[1], line(x)]);
                rec.guards.push({
                  field: field[1],
                  line: line(x),
                  trim: !!field[2],
                  result: "Exit early",
                });
              }
            }
            if (ts.isCallExpression(x)) {
              const fn = x.expression.getText(sf);
              const validator = dynamic.validators.get(fn.split(".")[0]);
              if (
                validator &&
                /^\w+\.parse$/.test(fn) &&
                x.arguments[0]?.getText(sf).endsWith(".body")
              )
                rec.guards.push(validator);
              if (/^\w+Service\.\w+$/.test(fn)) rec.calls.push([fn, line(x)]);
              const store =
                /^(db|prisma|repository|collection)(?:\.(\w+))?\.(\w+)$/i.exec(
                  fn,
                );
              if (store)
                rec.stores.push([store[3], store[2] || store[1], line(x)]);
            }
            ts.forEachChild(x, inspect);
          }
          inspect(n.arguments.at(-1));
          for (const path of targets)
            if (path.startsWith("/") && !path.startsWith("//"))
              routes.push({ ...rec, path: route(path) });
        }
      }
    }
    ts.forEachChild(n, walk);
  }
  walk(sf);
  delete dynamic.pathOf;
  return { imports, routes, requests, predicates, dynamic };
}
function findModule(file, id, names) {
  let base;
  if (file.endsWith(".py")) {
    const dots = id.match(/^\.+/)?.[0].length || 0;
    const suffix = id.slice(dots).replaceAll(".", "/");
    base = dots
      ? path.join(path.dirname(file), "../".repeat(dots - 1), suffix)
      : suffix;
    if (!dots) {
      const found = [...names].filter(
        (x) =>
          ("/" + x).endsWith("/" + base + ".py") ||
          ("/" + x).endsWith("/" + base + "/__init__.py"),
      );
      return found.length === 1 ? found[0] : null;
    }
  } else {
    if (!id.startsWith(".")) return null;
    base = path.join(path.dirname(file), id);
  }
  const candidates = [
    base,
    ...[
      ".py",
      "/__init__.py",
      ".ts",
      ".tsx",
      ".js",
      ".jsx",
      ".mjs",
      ".cjs",
      ".vue",
      "/index.ts",
      "/index.tsx",
      "/index.js",
    ].map((ext) => base + ext),
  ];
  if (base.endsWith(".js")) candidates.push(base.slice(0, -3) + ".ts");
  return candidates.find((c) => names.has(c));
}
const viewFields = (text) =>
  Array.from(
    text.matchAll(
      /<(?:input|textarea|select)\b[^>]*\bname=["']([a-zA-Z_]\w*)["'][^>]*>/gi,
    ),
    (m) => ({
      name: m[1],
      line: text.slice(0, m.index).split("\n").length,
      fallback: Array.from(
        text
          .slice(m.index, m.index + 700)
          .split(
            /<\/(?:textarea|select)>|\n\s*<(?:input|textarea|select|label)\b/i,
          )[0]
          .matchAll(
            /request\.form\[["'](\w+)["']\]\s+or\s+([a-zA-Z_]\w*)\[["'](\w+)["']\]/g,
          ),
      ).find((x) => x[1] === m[1])?.[2],
      required: /\brequired\b/i.test(m[0]),
      pattern: /\bpattern\s*=/i.test(m[0]),
    }),
  ).slice(0, 24);
export function indexSources(files, previous) {
  const hashes = new Map(),
    facts = new Map(),
    python = Object.create(null),
    names = new Set(Object.keys(files)),
    edges = [],
    handlers = [],
    requests = [],
    skipped = [];
  for (const [file, text] of Object.entries(files)) {
    const h = digest(text);
    hashes.set(file, h);
    if (previous?.hashes.get(file) === h && previous.facts.has(file)) {
      facts.set(file, previous.facts.get(file));
      continue;
    }
    if (file.endsWith(".py")) python[file] = text;
    else if (/\.(?:[mc]?[jt]sx?|vue|svelte)$/i.test(file)) {
      try {
        facts.set(file, scriptFacts(file, text));
      } catch {
        skipped.push(file);
      }
    }
  }
  if (Object.keys(python).length) {
    const result = spawnSync(
      "python3",
      [
        "-I",
        "-S",
        "-B",
        fileURLToPath(new URL("./python-facts.py", import.meta.url)),
      ],
      {
        input: JSON.stringify(python),
        encoding: "utf8",
        timeout: 3500,
        maxBuffer: 4000000,
      },
    );
    let py = {};
    if (result.status === 0)
      try {
        py = JSON.parse(result.stdout);
      } catch {}
    for (const file of Object.keys(python))
      if (Object.hasOwn(py, file)) facts.set(file, py[file]);
      else skipped.push(file);
  }
  for (const [file, text] of Object.entries(files)) {
    const f = facts.get(file);
    if (f) {
      for (const [mod, line] of f.imports) {
        const to = findModule(file, mod, names);
        if (to && to !== file)
          edges.push({ from: file, to, line, kind: "imports" });
      }
      for (const r of f.routes)
        if (!tests.test(file) && safe(route(r.path)))
          handlers.push({ ...r, path: route(r.path), file });
      for (const [url, line, method] of f.requests || [])
        requests.push({ file, line, url, method });
    } else if (!tests.test(file)) {
      for (const hint of evidence(text).values()) {
        if (hint.type === "request" && safe(hint.value))
          requests.push({ file, line: hint.line, url: hint.value });
        if (hint.type === "handler" && safe(hint.value))
          handlers.push({
            file,
            line: hint.line,
            path: hint.value,
            handler: path.basename(file),
            methods: [],
            guards: [],
            fields: [],
            access: [],
            calls: [],
            templates: [],
            stores: [],
            hint: true,
          });
      }
    }
  }
  resolveDynamic(
    facts,
    names,
    findModule,
    handlers,
    requests,
    edges,
    tests,
    route,
  );
  // Join by verb and path. An ambiguous route in another service is not
  // enough evidence to assign an agent to either implementation.
  const byPath = new Map(),
    callers = new Map();
  for (const h of handlers) {
    if (!byPath.has(h.path)) byPath.set(h.path, []);
    byPath.get(h.path).push(h);
  }
  for (const req of requests) {
    if (tests.test(req.file)) continue;
    const targets = byPath.get(req.url);
    if (!targets || targets.length > 64) continue;
    const matches = targets.filter(
      (h) => !req.method || !h.methods.length || h.methods.includes(req.method),
    );
    if (matches.length !== 1 || matches[0].file === req.file) continue;
    if (!callers.has(matches[0])) callers.set(matches[0], []);
    callers.get(matches[0]).push(req);
  }
  for (const h of handlers) {
    h.views = [];
    for (const [name, line] of h.templates) {
      const matches = [...names].filter(
        (x) => x.endsWith("/templates/" + name) || x === "templates/" + name,
      );
      const near = matches.filter((x) =>
        x.startsWith(path.dirname(h.file) + "/"),
      );
      const view =
        near.length === 1 ? near[0] : matches.length === 1 ? matches[0] : null;
      if (view) {
        h.views.push({ file: view, line, fields: viewFields(files[view]) });
        edges.push({ from: h.file, to: view, kind: "renders", line });
      }
    }
    for (const req of callers.get(h) || []) {
      h.views.push({
        file: req.file,
        line: req.line,
        fields: [],
        client: true,
        fn: req.fn,
      });
      edges.push({
        from: req.file,
        to: h.file,
        line: req.line,
        kind: "requests",
        route: h.path,
        method: req.method,
      });
    }
  }
  bindInputs(handlers, edges, files, tests, facts);
  return { facts, hashes, handlers, edges, skipped };
}
function candidates(index) {
  const groups = new Map();
  for (const h of index.handlers) {
    const guard = h.guards[0];
    if (
      !guard ||
      !h.views.length ||
      h.hint ||
      index.hashes.get(h.file) === undefined
    )
      continue;
    const key = JSON.stringify([
      h.file,
      guard.field,
      guard.result,
      guard.trim,
      guard.schema,
    ]);
    const group = groups.get(key) || [];
    group.push(h);
    groups.set(key, group);
  }
  const out = [];
  for (const rows of groups.values()) {
    const h = rows[0],
      g = h.guards[0],
      field = g.field;
    const views = unique(
      rows.flatMap((r) =>
        r.views.filter((v) => !g.max || !v.client).map((v) => v.file),
      ),
    ).filter((p) => p !== h.file);
    if (!views.length || views.length > 5) continue;
    const paths = [h.file, ...views];
    const subject = g.max
      ? h.path
          .split("/")
          .filter((x) => x && !x.includes(":"))
          .at(-1)
      : unique(
          rows.flatMap((r) =>
            r.stores
              .filter(([op]) => /insert|update|create|save/i.test(op))
              .map((x) => x[1]),
          ),
        ).join(", ");
    const flow = unique(
      rows.map((r) => (g.max ? r.methods[0] : r.handler)),
    ).join(" / ");
    const title = (
      (subject ? subject + " · " : "") +
      flow +
      " · " +
      field +
      " validation"
    ).slice(0, 80);
    const input = (field + (g.trim ? " nonblank" : " present")).slice(0, 78);
    const success = "Continue past " + field + " check";
    const app = {
      title,
      rules: [{ field: input, op: "==", value: false, result: g.result }],
      fallback: success,
    };
    const graph = {
      app,
      nodes: ["D1", "D2"].map((id) => ({ id, paths })),
      checks: [false, true].map((value) => ({
        input: { [input]: value },
        expected: value ? success : g.result,
      })),
    };
    if (g.max) {
      const name = field + (g.trim ? " trimmed" : "") + " length";
      app.rules = [
        ...(g.min
          ? [{ field: name, op: "<", value: g.min, result: "Too short" }]
          : []),
        { field: name, op: ">", value: g.max, result: "Too long" },
      ];
      app.fallback = "Within length limits";
      graph.nodes = Array.from({ length: app.rules.length + 1 }, (_, i) => ({
        id: "D" + (i + 1),
        paths,
      }));
      graph.checks = unique([0, g.min, g.max, g.max + 1]).map((n) => ({
        input: { [name]: n },
        expected:
          n < g.min ? "Too short" : n > g.max ? "Too long" : app.fallback,
      }));
    }
    const contract =
      "Keep the " +
      field +
      " requirement consistent between " +
      flow +
      " and the interface. Preserve existing access checks and unrelated behavior.";
    const spec = {
      intent:
        "Validate " +
        field +
        " for " +
        flow +
        (subject ? " on " + subject : "") +
        ".",
      contract,
      graph,
      API: {
        paths: [h.file],
        task: "Implement the requested behavior in the related handlers.",
      },
      Interface: {
        paths: views,
        task: "Reflect the requested behavior in the interface. Preserve server-side validation.",
      },
    };
    out.push({
      id: digest([
        h.file,
        field,
        g.schema || "",
        rows.map((x) => [x.path, x.methods]),
      ]),
      title,
      spec,
      field,
      ...(g.max
        ? { limit: { field: app.rules.at(-1).field, min: g.min, max: g.max } }
        : {}),
      routes: rows.map((r) => ({
        file: r.file,
        line: r.line,
        path: r.path,
        methods: r.methods,
      })),
      score:
        (g.max ? 12 : 0) +
        4 * rows.length +
        2 * Number(!!subject) +
        Number(
          rows.some((r) =>
            r.views.some((v) => v.fields.some((x) => x.name === field)),
          ),
        ),
    });
  }
  for (const [file, facts] of index.facts) {
    if (tests.test(file)) continue;
    for (const p of facts.predicates || []) {
      if (
        !Number.isSafeInteger(p.value) ||
        Math.abs(p.value) > 1e12 ||
        !p.result ||
        !p.fallback ||
        p.result === p.fallback ||
        p.result.length > 80 ||
        p.fallback.length > 80 ||
        !/^\w{1,45}$/.test(p.field) ||
        ["__proto__", "prototype", "constructor"].includes(p.field)
      )
        continue;
      const consumers = unique(
        index.edges
          .filter((e) => e.kind === "imports" && e.to === file)
          .map((e) => e.from),
      ).sort((a, b) => Number(tests.test(b)) - Number(tests.test(a)));
      if (!consumers.length) continue;
      const view = consumers[0],
        paths = [file, view];
      const title = (p.handler + " · " + p.field + " threshold").slice(0, 80);
      const { field, op, value, result, fallback } = p;
      const app = { title, rules: [{ field, op, value, result }], fallback };
      const checks = [value - 1, value, value + 1].map((x) => ({
        input: { [field]: x },
        expected: {
          "<": x < value,
          ">": x > value,
          "<=": x <= value,
          ">=": x >= value,
          "==": x === value,
        }[op]
          ? result
          : fallback,
      }));
      const graph = {
        app,
        nodes: ["D1", "D2"].map((id) => ({ id, paths })),
        checks,
      };
      const spec = {
        graph,
        intent: "Review " + p.handler + " at the " + p.field + " boundary.",
        contract:
          "Preserve " + p.handler + " outcomes outside the requested change.",
        API: {
          paths: [file],
          task: "Update the implementation for the requested change.",
        },
        Interface: {
          paths: [view],
          task: tests.test(view)
            ? "Cover the changed behavior and the boundary in tests."
            : "Update the dependent module only as needed.",
        },
      };
      out.push({
        title,
        id: digest([file, field, p.handler]),
        field,
        spec,
        routes: [],
        module: { file, view, line: p.line, handler: p.handler },
        score: 1,
      });
    }
  }
  return out
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, 40);
}
function related(row, paths) {
  return (
    paths.includes(row.file) || row.views.some((v) => paths.includes(v.file))
  );
}
export function discover(root, paths, head, read = source) {
  const files = Object.create(null);
  const allowed = paths
    .filter((x) => candidate(x) && code.test(x))
    .sort(
      (a, b) =>
        Number(tests.test(a)) - Number(tests.test(b)) || a.localeCompare(b),
    );
  let bytes = 0;
  for (const p of allowed.slice(0, 700)) {
    try {
      const text = read(root, p, 192000);
      bytes += Buffer.byteLength(text);
      if (bytes > 6000000) break;
      files[p] = text;
    } catch {}
  }
  const base = indexSources(files);
  const options = candidates(base).filter((o) =>
    o.spec.graph.nodes[0].paths.every(
      (p) => Buffer.byteLength(files[p]) < 96000,
    ),
  );
  const stamp = digest([head, [...base.hashes]]);
  let prior = base,
    last,
    report;
  return {
    stamp,
    options,
    inspect(active) {
      const scope = Object.keys(active?.files || {});
      const key = digest([active?.id, active?.files, active?.graph?.digest]);
      if (last === key) return report;
      const index = scope.length
        ? indexSources({ ...files, ...active.files }, prior)
        : base;
      prior = index;
      const visible = index.handlers.filter(
        (h) => !scope.length || related(h, scope),
      );
      const handlers = visible.map((h) => {
        const orig = base.handlers.find(
          (o) =>
            o.file === h.file &&
            o.path === h.path &&
            o.handler === h.handler &&
            o.methods.join() === h.methods.join(),
        );
        const ids =
          active?.graph?.nodes
            .filter((n) => related(h, n.paths))
            .map((n) => n.id) || [];
        return {
          ...h,
          nodes: ids,
          changed:
            !!active &&
            [h.file, ...h.views.map((v) => v.file)].some(
              (p) => index.hashes.get(p) !== base.hashes.get(p),
            ),
          guardChanged:
            !!orig &&
            JSON.stringify(orig.guards.map(({ line, ...x }) => x)) !==
              JSON.stringify(h.guards.map(({ line, ...x }) => x)),
        };
      });
      const token = (e) =>
        JSON.stringify([e.from, e.to, e.kind, e.route, e.method]);
      const previous = new Set(base.edges.map(token)),
        present = new Set(index.edges.map(token));
      const edges = index.edges.map((e) => ({
        ...e,
        added: !previous.has(token(e)),
      }));
      const removed = base.edges
        .filter((e) => !present.has(token(e)))
        .map((e) => ({ ...e, removed: true }));
      const all = [...edges, ...removed];
      const relevant = all.filter(
        (e) => !scope.length || scope.includes(e.from) || scope.includes(e.to),
      );
      const impacted = new Set(scope),
        dependents = [];
      for (let depth = 1; depth <= 4; depth++) {
        const next = new Set();
        for (const e of all)
          if (
            impacted.has(e.to) &&
            !impacted.has(e.from) &&
            !next.has(e.from)
          ) {
            next.add(e.from);
            dependents.push({
              file: e.from,
              via: e.to,
              depth,
              test: tests.test(e.from),
            });
          }
        if (!next.size) break;
        for (const name of next) impacted.add(name);
      }
      const origin = active?.inferred;
      const detected = origin
        ? candidates(index).find(
            (option) =>
              option.id === origin.id ||
              // Runs saved before verb-aware discovery can still be compared.
              (origin.routes?.length &&
                !origin.routes[0].methods &&
                option.field === origin.field &&
                option.routes.length === origin.routes.length &&
                origin.routes.every((r) =>
                  option.routes.some(
                    (o) => r.path === o.path && r.file === o.file,
                  ),
                )),
          )
        : null;
      last = key;
      return (report = {
        stamp,
        scanned: base.hashes.size,
        eligible: allowed.length,
        parserMisses: index.skipped.length,
        totalRoutes: index.handlers.length,
        totalEdges: index.edges.length,
        dependents: dependents.slice(0, 120),
        conflicts: handlers.flatMap((h) =>
          h.guards
            .filter((g) => g.max)
            .flatMap((g) =>
              h.views.flatMap((v) =>
                v.fields
                  .filter((f) => f.max != null && f.max !== g.max)
                  .map((f) => ({
                    file: v.file,
                    line: f.line,
                    ui: f.max,
                    server: g.max,
                    field: g.field,
                    path: h.path,
                  })),
              ),
            ),
        ),
        lostDecision: !!active?.inferred && !detected,
        detected: detected?.spec.graph.app,
        changedInputs:
          !!active?.inferred &&
          !!detected &&
          JSON.stringify(active.graph.app.rules) !==
            JSON.stringify(detected.spec.graph.app.rules),
        edges: relevant
          .sort(
            (a, b) =>
              Number(!!(b.added || b.removed)) -
              Number(!!(a.added || a.removed)),
          )
          .slice(0, 200),
        handlers: handlers.slice(0, 100),
        options: active ? [] : options,
      });
    },
  };
}
