// Collect syntax only. Never load a module from the checkout.
export function dynamicFacts(ts, sf, line) {
  const declarations = new Map(),
    imports = [],
    exports = [],
    calls = [],
    wrappers = [],
    mounts = [],
    validators = new Map(),
    requests = [];
  const text = (x) => x?.getText(sf) || "";
  const str = (x) => (x && ts.isStringLiteralLike(x) ? x.text : "");
  for (const n of sf.statements) {
    if (ts.isImportDeclaration(n)) {
      const b = n.importClause?.namedBindings,
        mod = str(n.moduleSpecifier);
      if (n.importClause?.name)
        imports.push([mod, n.importClause.name.text, "default"]);
      if (b && ts.isNamedImports(b))
        for (const e of b.elements)
          imports.push([mod, e.name.text, e.propertyName?.text || e.name.text]);
    }
    if (ts.isExportAssignment(n)) exports.push([text(n.expression), "default"]);
    if (
      ts.isExportDeclaration(n) &&
      n.exportClause &&
      ts.isNamedExports(n.exportClause)
    )
      for (const e of n.exportClause.elements)
        exports.push([e.propertyName?.text || e.name.text, e.name.text]);
    if (ts.isVariableStatement(n))
      for (const d of n.declarationList.declarations) {
        const name = text(d.name),
          init = d.initializer;
        if (!init) continue;
        if (n.modifiers?.some((x) => x.kind === ts.SyntaxKind.ExportKeyword))
          exports.push([name, name]);
        if (n.declarationList.flags & ts.NodeFlags.Const)
          declarations.set(name, init);
        if (
          !ts.isCallExpression(init) ||
          text(init.expression) !== "z.object" ||
          !init.arguments[0] ||
          !ts.isObjectLiteralExpression(init.arguments[0])
        )
          continue;
        for (const p of init.arguments[0].properties) {
          const m =
            /^z\.string\(\)(\.trim\(\))?(?:\.min\((\d+)\))?\.max\((\d+)\)$/.exec(
              text(p.initializer).replace(/\s/g, ""),
            );
          if (
            m &&
            /^[a-zA-Z_]\w{0,38}$/.test(text(p.name)) &&
            Number(m[3]) <= 100000 &&
            Number(m[3]) > Number(m[2] || 0)
          )
            validators.set(name, {
              field: text(p.name),
              line: line(p),
              trim: !!m[1],
              min: +(m[2] || 0),
              max: +m[3],
              result: "Reject invalid length",
              schema: name,
            });
        }
      }
  }
  function pathOf(n, depth = 0) {
    if (!n || depth > 6) return "";
    if (str(n)) return str(n);
    if (ts.isIdentifier(n)) return pathOf(declarations.get(n.text), depth + 1);
    if (ts.isTemplateExpression(n)) {
      const out =
        n.head.text +
        n.templateSpans
          .map(
            (s) => (pathOf(s.expression, depth + 1) || ":id") + s.literal.text,
          )
          .join("");
      return out.replace(/\?(.*)$/, "");
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const left = pathOf(n.left, depth + 1);
      return left ? left + (pathOf(n.right, depth + 1) || ":id") : "";
    }
    return "";
  }
  function visit(n) {
    if (ts.isCallExpression(n)) {
      const callee = text(n.expression),
        [url, init] = n.arguments;
      let owner = n.parent;
      while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
      const fn =
        owner?.name?.getText(sf) ||
        (owner && ts.isVariableDeclaration(owner.parent)
          ? text(owner.parent.name)
          : "");
      if (fn && calls.length < 3000 && /^[\w$.]{1,96}$/.test(callee))
        calls.push({ fn, callee, line: line(n) });
      if (
        callee === "fetch" &&
        fn &&
        url &&
        owner.parameters?.[0] &&
        text(owner.parameters[0].name) === text(url)
      )
        wrappers.push(fn);
      if (callee.endsWith(".use") && str(url).startsWith("/")) {
        const args = n.arguments
          .slice(1)
          .filter(ts.isIdentifier)
          .map((x) => x.text);
        mounts.push({ prefix: str(url), args, line: line(n) });
      }
      const path = pathOf(url);
      if (
        path.startsWith("/") &&
        !path.startsWith("//") &&
        (!str(url) || imports.some((x) => x[1] === callee))
      ) {
        const key = init?.properties?.find((x) => text(x.name) === "method");
        const method = key ? str(key.initializer).toUpperCase() : "GET";
        if (method) requests.push({ callee, path, line: line(n), method, fn });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
  return {
    calls,
    imports,
    exports,
    wrappers,
    mounts,
    requests,
    validators,
    pathOf,
  };
}
export function resolveDynamic(
  facts,
  names,
  resolve,
  handlers,
  requests,
  edges,
  tests,
  route,
) {
  const mounts = new Map();
  for (const [file, f] of facts) {
    if (!f.dynamic || tests.test(file)) continue;
    const d = f.dynamic,
      bindings = new Map();
    for (const [mod, local, remote] of d.imports) {
      const to = resolve(file, mod, names);
      if (to) bindings.set(local, { to, remote });
    }
    for (const m of d.mounts) {
      const targets = m.args.map((x) => {
        const b = bindings.get(x);
        if (!b) return;
        const target = facts.get(b.to);
        const symbol = target?.dynamic?.exports.find(
          (a) => a[1] === b.remote,
        )?.[0];
        if (symbol && target.routes.some((r) => r.router === symbol))
          return b.to + "#" + symbol;
      });
      for (const [i, key] of targets.entries()) {
        if (!key) continue;
        if (!mounts.has(key)) mounts.set(key, []);
        mounts
          .get(key)
          .push({
            prefix: m.prefix,
            file,
            line: m.line,
            access: m.args.slice(0, i).filter((_, j) => !targets[j]),
          });
        edges.push({
          from: file,
          to: key.split("#")[0],
          line: m.line,
          kind: "mounts",
          route: m.prefix,
        });
      }
    }
    for (const q of d.requests) {
      const b = bindings.get(q.callee);
      const through =
        b && facts.get(b.to)?.dynamic?.wrappers.includes(b.remote);
      if (!through && q.callee !== "fetch" && !d.wrappers.includes(q.callee))
        continue;
      if (through)
        edges.push({ from: file, to: b.to, kind: "HTTP helper", line: q.line });
      if (
        !requests.some(
          (r) =>
            r.file === file && r.line === q.line && r.url === route(q.path),
        )
      )
        requests.push({
          file,
          line: q.line,
          url: route(q.path),
          method: q.method,
          fn: q.fn,
        });
    }
  }
  for (const h of [...handlers]) {
    const defs = mounts.get(h.file + "#" + h.router);
    if (!defs) continue;
    const local = h.path,
      access = h.access;
    for (const [i, m] of defs.slice(0, 12).entries()) {
      const item = i ? { ...h } : h;
      item.path = route(m.prefix.replace(/\/$/, "") + local);
      item.mount = { file: m.file, line: m.line };
      item.access = [...m.access.map((x) => [x, m.line]), ...access];
      if (i) handlers.push(item);
    }
  }
}
export function bindInputs(handlers, edges, files, tests, facts) {
  const consumers = new Map();
  for (const e of edges)
    if (e.kind === "imports" && !tests.test(e.from)) {
      if (!consumers.has(e.to)) consumers.set(e.to, new Set());
      consumers.get(e.to).add(e.from);
    }
  for (const h of handlers) {
    const g = h.guards[0];
    if (!g?.max) continue;
    const seen = new Set(),
      ui = [];
    for (const caller of h.views) {
      if (!caller.client || !caller.fn) continue;
      let chain = [{ path: [caller.file], fn: caller.fn }];
      for (let i = 0; i < 3; i++) {
        const next = [];
        for (const { path, fn } of chain)
          for (const file of consumers.get(path.at(-1)) || []) {
            if (seen.has(file) || seen.size >= 200) continue;
            const src = files[file];
            const dyn = facts.get(file)?.dynamic;
            if (!dyn) continue;
            const local = dyn.imports.find((x) => x[2] === fn)?.[1] || fn;
            const calls = dyn.calls.filter(
              (c) =>
                c.callee === local || (i > 0 && c.callee.endsWith("." + fn)),
            );
            if (!calls.length) continue;
            seen.add(file);
            for (const call of calls.slice(0, 6))
              next.push({ path: [...path, file], fn: call.fn });
            if (!/\.(vue|tsx|jsx|svelte)$/.test(file)) continue;
            for (const m of src.matchAll(
              /<(?:input|textarea)\b[^>]{1,1000}>/gi,
            )) {
              const binding =
                /(?:v-model(?:\.\w+)*|name|value)\s*=\s*["'{]([\w.]+)/.exec(
                  m[0],
                )?.[1];
              if (
                !binding ||
                !binding.toLowerCase().endsWith(g.field.toLowerCase())
              )
                continue;
              const max = /\bmaxlength\s*=\s*["'{](\d+)/i.exec(m[0]);
              const line = src
                .slice(0, m.index + (max?.index || 0))
                .split("\n").length;
              ui.push({
                file,
                line,
                action: fn,
                via: path,
                fields: [{ name: binding, line, max: max ? +max[1] : null }],
              });
              edges.push({
                from: file,
                to: h.file,
                line,
                kind: "possible input",
                route: h.path,
              });
            }
          }
        chain = next;
      }
    }
    h.views.unshift(...ui);
  }
}
