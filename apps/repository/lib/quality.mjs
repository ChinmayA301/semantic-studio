import { createHash } from "node:crypto";
import { posix, relative } from "node:path";
import { candidate, source } from "./checkouts.mjs";
import { linked } from "../public/decision-model.js";

const manifest = /^(?:[a-zA-Z0-9_.-]+\/){0,4}package\.json$/;
const guide = /(?:^|\/)(?:AGENTS\.md|CONTRIBUTING\.md)$/i;
const config =
  /(?:^|\/)(?:eslint\.config\.[\w.]+|\.eslintrc(?:\.[\w.]+)?|biome\.jsonc?|\.editorconfig|\.prettierrc(?:\.[\w.]+)?|prettier\.config\.[\w.]+|tsconfig(?:\.[\w.]+)?\.json|vitest\.config\.[\w.]+|playwright\.config\.[\w.]+|pytest\.ini|ruff\.toml|pyproject\.toml)$/;
const category = new Map([
  ["lint", "Lint"],
  ["lint:check", "Lint"],
  ["format:check", "Formatting"],
  ["check:format", "Formatting"],
  ["typecheck", "Types"],
  ["type-check", "Types"],
  ["check:types", "Types"],
  ["test", "Tests"],
  ["test:unit", "Tests"],
  ["test:integration", "Tests"],
  ["test:browser", "Browser tests"],
  ["test:e2e", "Browser tests"],
  ["build", "Build"],
  ["build:docs", "Docs build"],
]);
const codeName =
  /(?:nam(?:e|es|ing)|nomenclature|camelCase|PascalCase|snake_case|kebab-case)/i;

export function qualityPlan(root, paths, read = source) {
  const files = new Set(paths);
  const configs = paths.filter((p) => config.test(p)).slice(0, 50);
  const workflow = paths
    .filter((p) => /^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(p))
    .slice(0, 20);
  const manager = files.has("pnpm-lock.yaml")
    ? "pnpm"
    : files.has("package-lock.json")
      ? "npm"
      : null;
  const rules = [];
  for (const file of paths.filter((p) => guide.test(p)).slice(0, 44)) {
    let lines;
    try {
      lines = read(root, file).split("\n");
    } catch {
      continue;
    }
    for (let index = 0; index < lines.length && rules.length < 36; index++) {
      const line = lines[index].trim();
      if (
        /^[-*]\s/.test(line) &&
        codeName.test(line) &&
        /\b(?:camelCase|PascalCase|snake_case|kebab-case|naming|file names|variable names|nomenclature)\b/i.test(
          line,
        )
      )
        rules.push({
          file,
          line: index + 1,
          text: line.replace(/^[-*]\s+/, "").slice(0, 310),
        });
    }
  }
  const available = [];
  for (const file of paths
    .filter((p) => manifest.test(p) && candidate(p))
    .slice(0, 32)) {
    try {
      const pkg = JSON.parse(read(root, file));
      const scripts = pkg.scripts;
      if (!scripts || typeof scripts !== "object") continue;
      for (const [name, kind] of category)
        if (
          typeof scripts[name] === "string" &&
          scripts[name].trim() &&
          !/^echo .*(?:no test specified|not implemented)/i.test(
            scripts[name].trim(),
          )
        ) {
          const fingerprint = createHash("sha256")
            .update(
              JSON.stringify([
                scripts[name],
                scripts["pre" + name],
                scripts["post" + name],
              ]),
            )
            .digest("hex");
          available.push({
            id: file + ":" + name,
            file,
            name,
            kind,
            fingerprint,
          });
        }
    } catch {}
  }
  const focused = available.flatMap((check) => {
    if (check.name !== "test") return [];
    const pkg = JSON.parse(read(root, check.file));
    const options =
      /^vitest\s+run(?:\s+--config\s+([\w.-]+))?(?:\s+test\/?)*$/.exec(
        pkg.scripts.test.trim(),
      );
    if (!options || !(pkg.devDependencies?.vitest || pkg.dependencies?.vitest))
      return [];
    return [
      {
        ...check,
        id: check.file + ":focused",
        kind: "Focused tests",
        focus: true,
        runnerConfig: options[1],
        tier: -1,
      },
    ];
  });
  let rootScripts = {};
  try {
    rootScripts = JSON.parse(read(root, "package.json")).scripts || {};
  } catch {}
  const buildCovered = new Set();
  for (const command of Object.values(rootScripts)) {
    if (typeof command !== "string") continue;
    // Only collapse an explicit delegation. Identical script names in a
    // monorepo are insufficient evidence of shared coverage.
    for (const [, workspace, task] of command.matchAll(
      /\bnode\s+scripts\/run-workspace-script\.mjs\s+([\w./-]+)\s+([\w:-]+)(?=\s|$)/g,
    ))
      buildCovered.add(posix.join(workspace, "package.json") + ":" + task);
  }
  const checks = available
    .map((check) => {
      const rootHasSame =
        check.file !== "package.json" && buildCovered.has(check.id);
      const rootTest =
        check.name === "test" ||
        check.name === "test:unit" ||
        check.name === "test:integration";
      return {
        ...check,
        covered: rootHasSame,
        extended: ["Browser tests", "Docs build"].includes(check.kind),
        ...(rootTest
          ? { tier: 1 }
          : check.kind === "Build"
            ? { tier: 2 }
            : { tier: 0 }),
      };
    })
    .slice(0, 35);
  // Known lint configurations can be used without a script when the root project
  // already declares ESLint. Use its installed binary via the launcher.
  if (!checks.some((c) => c.kind === "Lint")) {
    try {
      const pkg = JSON.parse(read(root, "package.json"));
      const eslint = configs.find(
        (p) => !p.includes("/") && /^eslint\.config\./.test(p),
      );
      if (eslint && (pkg.devDependencies?.eslint || pkg.dependencies?.eslint))
        checks.unshift({
          id: eslint + ":lint",
          file: eslint,
          kind: "Lint",
          name: "eslint",
          direct: true,
          tier: 0,
        });
    } catch {}
  }
  return { manager, checks: [...focused, ...checks], rules, configs, workflow };
}

export function guidance(plan, files) {
  return plan.rules
    .filter((r) => {
      const parent = posix.dirname(r.file);
      return parent === "." || files.some((f) => f.startsWith(parent + "/"));
    })
    .slice(0, 12);
}

// A narrowly supported documented convention. Other prose is displayed as
// guidance and never becomes a failing check by automated interpretation.
export function namingFindings(plan, paths) {
  return paths
    .flatMap((p) => {
      const name = posix.basename(p);
      const rule = guidance(plan, [p]).find((r) =>
        /\bVue components and views use PascalCase\b/i.test(r.text),
      );
      if (
        !rule ||
        !/(?:^|\/)(?:components|views)\/[^/]+\.vue$/.test(p) ||
        /^[A-Z][A-Za-z0-9]*\.vue$/.test(name)
      )
        return [];
      return [
        {
          file: p,
          line: 1,
          code: "PascalCase",
          rule: rule.file + ":" + rule.line,
        },
      ];
    })
    .slice(0, 16);
}

export function formatFindings(raw, paths, root) {
  const found = new Map();
  const codePattern =
    /^(?:TS\d+|@[\w.-]+\/[\w./-]+|[\w-]+(?:\/[\w-]+)+|[\w]+-[\w-]+|[A-Z]\d{3,5})$/;
  function resolve(file) {
    if (file.startsWith("/")) file = relative(root, file);
    if (paths.has(file)) return file;
    const suffix = [...paths].filter((p) => p.endsWith("/" + file));
    return suffix.length === 1 ? suffix[0] : null;
  }
  function report(file, line, code, header = false) {
    if (!file || !Number.isSafeInteger(line) || line < 1 || line > 999999)
      return;
    const key = file + ":" + line;
    if (!header && line !== 1 && found.get(file + ":1")?.header)
      found.delete(file + ":1");
    if (found.size < 16 && !found.has(key))
      found.set(key, {
        file,
        line,
        code: codePattern.test(code || "") ? code : null,
        header,
      });
  }
  let eslintFile;
  for (const line of raw.split("\n").slice(-26000)) {
    const text = line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").trim();
    const stylish = /^(\d+):\d+\s+(?:error|warning)\s+.+?\s+([@\w/.-]+)$/.exec(
      text,
    );
    if (eslintFile && stylish) {
      report(eslintFile, Number(stylish[1]), stylish[2]);
      continue;
    }
    const match =
      /^(?:[❯×]\s+|FAIL\s+)?((?:[\w./@ -]+\/)?[\w. -]+\.(?:[cm]?[jt]sx?|vue|py))(?:\((\d+),(\d+)\)|:(\d+)(?::(\d+))?)?(?=\s|:|$)/i.exec(
        text,
      );
    if (!match) {
      if (text) eslintFile = undefined;
      continue;
    }
    const file = resolve(match[1]);
    if (text === match[1]) {
      eslintFile = file;
      continue;
    }
    const rest = text.slice(match[0].length);
    const descriptor = /^(?:[:\s]*(?:error|warning)?\s*)([@\w/.-]+)/i.exec(
      rest,
    )?.[1];
    const isTest = /^(?:FAIL|❯)/.test(text);
    if (match[2] || match[4] || isTest)
      report(
        file,
        Number(match[2] || match[4] || 1),
        descriptor,
        isTest && !match[2] && !match[4],
      );
  }
  return [...found.values()].map(({ header, ...row }) => row);
}

export function linkFinding(graph, row, dependents) {
  const direct = linked(graph, [row.file]);
  if (direct.length) return { ...row, nodes: direct, match: "File link" };
  // Only attach a dependent test when its import chain reaches a scoped file.
  if (!/(?:\.(?:test|spec)\.|(?:^|\/)tests?\/)/.test(row.file))
    return { ...row, nodes: [] };
  let file = row.file;
  for (let i = 0; i < 4; i++) {
    const via = dependents?.find((d) => d.file === file)?.via;
    if (!via) break;
    const nodes = linked(graph, [via]);
    if (nodes.length) return { ...row, nodes, match: "Test import", via };
    file = via;
  }
  return { ...row, nodes: [] };
}
