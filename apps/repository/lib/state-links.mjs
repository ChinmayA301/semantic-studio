// Static hints for React state populated by an async action. Parse trusted
// compiler code, never execute the source or load the target's TS config.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
const require = createRequire(import.meta.url),
  cache = new Map();
function inspect(text) {
  const ts = require("typescript");
  const sf = ts.createSourceFile(
    "subject.tsx",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  if (sf.parseDiagnostics.length) return [];
  const report = [];
  const line = (n) => 1 + sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
  const walk = (n, visit) => {
    if (visit(n) !== false)
      ts.forEachChild(n, (c) => {
        walk(c, visit);
      });
  };
  walk(sf, (component) => {
    if (
      !ts.isFunctionDeclaration(component) &&
      !ts.isArrowFunction(component) &&
      !ts.isFunctionExpression(component)
    )
      return;
    const param = component.parameters[0]?.name;
    if (!param || !ts.isObjectBindingPattern(param) || !component.body) return;
    const props = param.elements
      .map((x) => x.name.getText(sf))
      .filter((k) => /^[a-zA-Z_]\w{0,44}$/.test(k));
    const fields = [],
      reads = new Set(),
      states = [],
      calls = [],
      effects = [];
    const componentName =
      component.name?.getText(sf) ||
      component.parent?.name?.getText(sf) ||
      "Component";
    walk(component.body, (n) => {
      if (
        ts.isVariableDeclaration(n) &&
        ts.isArrayBindingPattern(n.name) &&
        n.initializer &&
        ts.isCallExpression(n.initializer) &&
        /(^|\.)useState$/.test(n.initializer.expression.getText(sf))
      ) {
        const [state, set] = n.name.elements.map((x) => x.name?.getText(sf));
        if (state && set) states.push({ state, set, at: line(n) });
      }
      if (ts.isCallExpression(n)) {
        calls.push(n);
        if (/(^|\.)use(?:Layout)?Effect$/.test(n.expression.getText(sf)))
          effects.push(n);
      }
      if (ts.isJsxExpression(n) && n.expression)
        walk(n.expression, (part) => {
          if (ts.isIdentifier(part) && props.includes(part.text))
            reads.add(part.text);
          if (
            ts.isPropertyAccessExpression(part) &&
            ts.isIdentifier(part.expression)
          )
            fields.push({
              state: part.expression.text,
              name: part.name.text,
              at: line(part),
            });
        });
    });
    for (const { state, set, at } of states) {
      const used = fields.filter((f) => f.state === state);
      const write = calls.find(
        (n) =>
          n.expression.getText(sf) === set &&
          n.arguments[0] &&
          ts.isAwaitExpression(n.arguments[0]),
      );
      if (!write || !used.length) continue;
      for (const prop of reads) {
        if (
          effects.some(
            (e) =>
              e.arguments[1]?.getText(sf).match(/\w+/g)?.includes(prop) &&
              e.arguments[0]?.getText(sf).includes(set + "("),
          )
        )
          continue;
        const source = write.arguments[0].expression;
        const loader = ts.isCallExpression(source)
          ? source.expression.getText(sf)
          : "async result";
        report.push({
          component: componentName.slice(0, 64),
          prop,
          state,
          at,
          loader: /^[\w.]{1,64}$/.test(loader) ? loader : "async result",
          write: line(write),
          fields: [...new Set(used.map((x) => x.name))].slice(0, 16),
          render: used[0].at,
        });
      }
    }
  });
  return report.slice(0, 16);
}
export function stateLinks(path, text) {
  if (
    !/\.[jt]sx?$/.test(path) ||
    !text?.includes("useState") ||
    text.length > 48000
  )
    return [];
  const id = createHash("sha256").update(text).digest("hex");
  if (!cache.has(id)) {
    if (cache.size >= 60) cache.delete(cache.keys().next().value);
    try {
      cache.set(id, inspect(text));
    } catch {
      cache.set(id, []);
    }
  }
  return cache.get(id).map((x) => ({ ...x, path }));
}
