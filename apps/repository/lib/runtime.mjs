import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import { names } from "./stack-worker.mjs";
import { Script } from "node:vm";
const vm = await getQuickJS();
function evaluate(code, fn, args) {
  const script =
    '"use strict";\n' +
    code +
    "\n;JSON.stringify(" +
    fn +
    "(...JSON.parse(" +
    JSON.stringify(JSON.stringify(args)) +
    ")))";
  try {
    const result = vm.evalCode(script, {
      memoryLimitBytes: 12 * 1024 * 1024,
      shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 150),
    });
    if (typeof result !== "string" || result.length > 500000)
      throw Error("Missing or oversized result");
    return JSON.parse(result);
  } catch (e) {
    throw Error(fn + " failed: " + (e.message || String(e)).slice(0, 200));
  }
}
export function validate(files) {
  if (
    names.some(
      (k) =>
        typeof files?.[k] !== "string" ||
        !files[k].trim() ||
        files[k].length > 48000,
    )
  )
    throw Error("Complete all four files, up to 48 KB each.");
  const routes = JSON.parse(files["api.json"]);
  if (
    !routes ||
    Array.isArray(routes) ||
    !Object.keys(routes).length ||
    Object.entries(routes).some(
      ([key, name]) =>
        !/^(GET|POST) \/[a-z-]+$/.test(key) ||
        typeof name !== "string" ||
        !/^\w+$/.test(name),
    )
  )
    throw Error("Map GET or POST paths to handler names in api.json.");
  for (const [key, fn] of [
    ["backend.js", "handle"],
    ["permissions.js", "authorize"],
  ]) {
    try {
      if (
        vm.evalCode(files[key] + "\n;typeof " + fn, {
          memoryLimitBytes: 12000000,
          shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + 150),
        }) !== "function"
      )
        throw Error("Missing " + fn);
    } catch (e) {
      throw Error(key + " · " + e.message);
    }
  }
  for (const m of files["ui.html"].matchAll(
    /<script\b[^>]*>([\s\S]*?)<\/script>/gi,
  ))
    new Script(m[1]);
  return routes;
}
export function execute(files, route, role, input, load, save, steps) {
  function step(layer, message, data) {
    steps.push({ layer, message, data });
  }
  step("ui.html", "Sent " + route, input);
  const action = JSON.parse(files["api.json"])[route];
  step("api.json", action ? "Matched " + action : "No matching route", route);
  if (!action) return { status: 404, body: { error: "Route not found" } };
  const policy = evaluate(files["permissions.js"], "authorize", [
    action,
    role,
    input,
  ]);
  if (typeof policy?.allow !== "boolean" || typeof policy.reason !== "string")
    throw Error("authorize must return allow and reason");
  step(
    "permissions.js",
    role + " · " + (policy.allow ? "Allowed" : "Denied"),
    policy.reason,
  );
  if (!policy.allow) return { status: 403, body: { error: policy.reason } };
  const rows = load();
  step("SQLite", "Read " + rows.length + " records", rows);
  const out = evaluate(files["backend.js"], "handle", [
    action,
    rows,
    input,
    role,
  ]);
  if (
    !Number.isInteger(out?.status) ||
    out.status < 200 ||
    out.status > 599 ||
    [204, 205, 304].includes(out.status) ||
    !out.body ||
    typeof out.body !== "object"
  )
    throw Error("Expected status and body from handle");
  step("backend.js", action + " returned " + out.status, out.body);
  if (out.rows !== undefined) {
    if (
      !route.startsWith("POST ") ||
      out.status >= 300 ||
      !Array.isArray(out.rows) ||
      out.rows.length > 500
    )
      throw Error("Writes need a successful POST with at most 500 rows.");
    save(out.rows);
    step("SQLite", "Committed " + out.rows.length + " records", out.rows);
  }
  return { status: out.status, body: out.body };
}
