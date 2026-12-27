#!/usr/bin/env node
// The owner starts this process locally. The web API never accepts a command.
import localClient from "../extensions/vscode/studio-client.cjs";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { createInterface } from "node:readline/promises";
const dir = dirname(fileURLToPath(import.meta.url)),
  root = dirname(dir);
const args = process.argv.slice(2),
  arg = (k) => args.find((x) => x.startsWith(k + "="))?.slice(k.length + 1);
const base = "http://127.0.0.1:4182";
const socket = await localClient.findSocket();
if (!socket) throw Error("Start Studio first.");
const repo = arg("--repo") || (await localClient.rpcAt(socket, { op: "recentRepo" })).repo;
if (!/^[a-f0-9-]{36}$/.test(repo || ""))
  throw Error("Compile a draft in an imported repository first.");
const url = (await localClient.rpcAt(socket,{op:"open"})).url;
if (!url.startsWith(base + "/join#")) throw Error("Start Studio first.");
const post = async (path, body, cookie) =>
  fetch(base + path, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
const auth = await post("/join", { token: url.split("#")[1] });
if (!auth.ok) throw Error("Studio session unavailable");
const cookie = auth.headers.get("set-cookie").split(";")[0];
let id;
async function room(op, opts = {}) {
  const res = await post("/api/repo-room", { repo, id, op, ...opts }, cookie);
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
const s = await room("state");
id = s.run?.id;
if (!id || (arg("--run") && id !== arg("--run")) || s.run.status === "applied")
  throw Error("Select a current draft first.");
console.log(s.repo.github, s.repo.head.slice(0, 12), id);
console.log("Draft:", JSON.stringify(s.run.intent).slice(0, 320));
const follow = args.includes("--follow"),
  browser = args.includes("--browser");
console.log(
  "Runs this trusted project locally with your user permissions. A separate working copy is not a sandbox.",
);
if (follow)
  console.log(
    "Follow enabled. New draft code will rebuild and run automatically.",
  );
if (!args.includes("--trust")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const yes = await rl.question(
    "Install locked dependencies and run the project scripts? Type RUN to continue. ",
  );
  rl.close();
  if (yes !== "RUN") process.exit(0);
}
await room("prepare");
const getCopy = async () => {
  const info = await room("traffic");
  if (!info.copy || info.copy.error)
    throw Error(info.copy?.error || "Live copy unavailable");
  return info.copy;
};
const copy = await getCopy(),
  cwd = copy.path;
console.log("Live copy", cwd);
const has = (p) => existsSync(join(cwd, p));
if (!has("package.json"))
  throw Error(
    "Automatic startup expects a root Node package. For Python, use the Flask observer.",
  );
const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
const pnpm = has("pnpm-lock.yaml"),
  manager = pnpm ? process.execPath : "npm";
if (!pnpm && !has("package-lock.json"))
  throw Error("No npm or pnpm lockfile. No install attempted.");
const runner = pkg.scripts?.start ? "start" : pkg.scripts?.dev ? "dev" : null;
if (!runner) throw Error("Package needs a start or dev script.");
const temp = mkdtempSync(join(tmpdir(), "studio-local-"));
const env = {
  HOME: temp,
  PATH:
    dirname(process.execPath) +
    ":/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
  LANG: "en_US.UTF-8",
  CI: "1",
  npm_config_userconfig: "/dev/null",
  npm_config_update_notifier: "false",
  npm_config_fund: "false",
  npm_config_audit: "false",
  npm_config_manage_package_manager_versions: "false",
};
const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const p = server.address().port;
    server.close(() => resolve(p));
  });
});
let child,
  stopped = false,
  token;
function terminate() {
  if (child?.pid)
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
}
process.once("exit", terminate);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    stopped = true;
    terminate();
  });
function start(cmd, extra = {}) {
  const options = pnpm
    ? [join(root, "node_modules/pnpm/bin/pnpm.cjs"), ...cmd]
    : cmd;
  child = spawn(manager, options, {
    cwd,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...env, ...extra },
    detached: true,
  });
  const current = child;
  current.done = new Promise((resolve) => {
    current.once("error", () => resolve(1));
    current.once("exit", (code) => resolve(code ?? 1));
  });
  return current;
}
async function step(cmd) {
  if (stopped) throw Error("Stopped");
  const result = await start(cmd).done;
  child = null;
  if (result) throw Error("Project step failed: " + cmd.join(" "));
}
try {
  await step(
    pnpm
      ? ["install", "--frozen-lockfile", "--ignore-scripts"]
      : ["ci", "--ignore-scripts"],
  );
  while (!stopped) {
    const snap = await getCopy();
    if (snap.path !== cwd) throw Error("Live copy changed.");
    if (runner === "start" && pkg.scripts.build) await step(["run", "build"]);
    if (stopped) break;
    const state = await room("state");
    if (
      state.observation.copy?.rev !== snap.rev ||
      state.observation.copy?.version !== snap.version
    ) {
      if (follow) continue;
      throw Error("Draft moved while building. Restart the runner.");
    }
    const patterns = [
      ...new Set(
        [
          ...(state.run.inferred?.routes || []),
          ...(state.discovery?.handlers || []),
        ].map((h) => h.path),
      ),
    ].sort((a, b) => a.split(":id").length - b.split(":id").length);
    ({ token } = await room("connectSpans", {
      preview: { rev: snap.rev, version: snap.version },
    }));
    const app = start(["run", runner], {
      NODE_ENV: runner === "start" ? "production" : "development",
      PORT: String(port),
      SERVER_PORT: String(port),
      HOST: "127.0.0.1",
      NODE_OPTIONS: "--require " + JSON.stringify(join(dir, "studio-node.cjs")),
      SS_TRACE_KEY: token,
      SS_TRACE_PATHS: JSON.stringify(patterns),
      SS_TRACE_ROOT: cwd,
    });
    console.log(
      "Studio trace · draft r" +
        snap.rev +
        " · requested http://127.0.0.1:" +
        port,
    );
    if (browser && !state.observation.active) {
      try {
        // Keep the same URL across follow-mode rebuilds.
        for (let i = 0; i < 25 && !stopped; i++) {
          try {
            await fetch("http://127.0.0.1:" + port, {
              redirect: "manual",
              signal: AbortSignal.timeout(500),
            });
            break;
          } catch {
            await sleep(500);
          }
        }
        if (!stopped) await room("watch", { url: "http://127.0.0.1:" + port });
      } catch (error) {
        console.warn(
          "Open the local app URL to continue. Studio browser unavailable:",
          error.message,
        );
      }
    }
    let moved = false;
    while (!stopped && app.exitCode === null && app.signalCode === null) {
      await sleep(1200);
      if (stopped) break;
      const next = await getCopy();
      if (next.path !== cwd) throw Error("Live copy changed.");
      if (next.rev !== snap.rev || next.version !== snap.version) {
        if (follow) break;
        if (!moved)
          console.log("Draft changed. Restart to exercise the new revision.");
        moved = true;
      }
    }
    terminate();
    const exit = await Promise.race([app.done, sleep(3000).then(() => null)]);
    if (exit === null) throw Error("Stop the prior process before restarting.");
    child = null;
    if (stopped) break;
    if (
      (await getCopy()).rev === snap.rev &&
      (await getCopy()).version === snap.version
    )
      throw Error("Server exited. Review its startup log.");
    if (!follow) break;
    await sleep(700);
  }
} finally {
  terminate();
  if (token) await room("stopSpans", { token }).catch(() => {});
}
