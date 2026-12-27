// Source evidence is deliberately separate from browser observations.
const patterns = [
  [
    "request",
    /\b(?:fetch|axios(?:\.(?:post|get|delete|put|patch))?|requests?\.(?:post|get|delete|put|patch)|http\.(?:Post|Get)|client\.(?:get|post|put|delete|patch))\s*\(\s*[\x60'"]([^\x60'"\s]+)/gi,
  ],
  [
    "handler",
    /(?:@?\b\w+\.(?:get|post|put|delete|patch|route|HandleFunc)|@(?:Get|Request|Post|Put|Delete)Mapping|Route::(?:get|post|put|delete|patch)|\bpath)\s*\(\s*[\x60'"]([^\x60'"\s]+)/gi,
  ],
  [
    "storage",
    /\b(?:FROM|INSERT INTO|UPDATE|JOIN)\s+([\w.]+)|\b((?:db|prisma|session|localStorage|repository|collection|redis|cursor)\.[\w.]+)\s*\(/g,
  ],
  [
    "access",
    /\b(authoriz\w*|authenticat\w*|permissions?|require\w*(?:Role|Auth)|isAdmin|checkAccess|canAccess|forbidden|denied|unauthorized|roles?|403|401)\b/gi,
  ],
  [
    "dependency",
    /(?:\bfrom\s+|\bimport\s+|\brequire\(\s*)['"]([\w./@-]+)|^\s*(?:from|import)\s+([\w.]+)\b/g,
  ],
  ["field", /(?:^|[,{]\s*)\s*["']?([a-zA-Z_]\w{1,45})["']?\s*:(?!:)/g],
];
export function route(raw) {
  return raw
    .split(/[?#]/)[0]
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/\$?\{[^}]*\}|:[\w]+|<[^>]+>/g, ":id")
    .slice(0, 120);
}
export function evidence(text) {
  const found = new Map();
  const lines = text.split("\n");
  for (let i = 0; i < lines.length && found.size < 160; i++) {
    const line = lines[i].trim().slice(0, 1500);
    if (!line || /^(?:\/\/|#|\*)/.test(line)) continue;
    for (const [type, re] of patterns) {
      for (const match of line.matchAll(re)) {
        let value = match[1] || match[2];
        if (
          type === "handler" &&
          /(?:requests?|client|axios|http)\./i.test(match[0])
        )
          continue;
        if (type === "request" || type === "handler") value = route(value);
        if (!value || value.length > 120) continue;
        const key = type + " " + value;
        if (!found.has(key)) found.set(key, { type, value, line: i + 1 });
        if (found.size >= 160) return found;
      }
    }
  }
  return found;
}
export function impact(run) {
  return Object.keys(run.files).map((path) => {
    const role = Object.keys(run.agents).find((r) =>
      run.agents[r].paths.includes(path),
    );
    const before = evidence(run.original[path] || ""),
      after = evidence(run.files[path]);
    const oldLines = (run.original[path] || "").split("\n"),
      newLines = run.files[path].split("\n");
    const changes = [];
    for (const [key, x] of after)
      changes.push({
        ...x,
        state: !before.has(key)
          ? "added"
          : oldLines[before.get(key).line - 1]?.trim() ===
              newLines[x.line - 1]?.trim()
            ? "same"
            : "modified",
      });
    for (const [key, x] of before)
      if (!after.has(key)) changes.push({ ...x, state: "removed" });
    if (run.previous?.[path] !== undefined) {
      for (const [key, x] of evidence(run.previous[path]))
        if (!after.has(key) && !before.has(key))
          changes.push({ ...x, state: "removed", previous: true });
    }
    for (const item of changes) {
      const version = item.previous
        ? "previous draft"
        : item.state === "removed"
          ? "base"
          : "draft";
      item.kind = "Inferred";
      item.source = `${path}:${item.line} · ${version} · ${item.type} pattern`;
    }
    const last = run.events.findLast((e) => e.file === path);
    return {
      path,
      role,
      changed: !!run.patches[path],
      by: last?.by || last?.role,
      at: last?.at,
      changes: changes.sort(
        (a, b) => Number(a.state === "same") - Number(b.state === "same"),
      ),
    };
  });
}
