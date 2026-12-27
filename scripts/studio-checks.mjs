#!/usr/bin/env node
import localClient from "../extensions/vscode/studio-client.cjs";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { formatFindings } from "../apps/repository/lib/quality.mjs";

const args = process.argv.slice(2);
const arg = (name) =>
  args.find((a) => a.startsWith(name + "="))?.slice(name.length + 1);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const host = "http://127.0.0.1:4182";
const socket = await localClient.findSocket();
if (!socket) throw Error("Start Studio first.");
const repo = arg("--repo") || (await localClient.rpcAt(socket, { op: "recentRepo" })).repo;
if (!/^[a-f0-9-]{36}$/.test(repo || ""))
  throw Error("Select an imported Studio draft first.");
const open = (await localClient.rpcAt(socket,{op:"open"})).url;
if (!open.startsWith(host + "/join#"))
  throw Error("Start Semantic Studio first.");
async function post(path, data, cookie) {
  const response = await fetch(host + path, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok)
    throw Error((await response.json()).error || "Studio request failed.");
  return response;
}
const session = await post("/join", { token: open.split("#")[1] });
const cookie = session.headers.get("set-cookie").split(";")[0];
let id, key;
const room = async (op, body = {}) =>
  (await post("/api/repo-room", { op, repo, id, key, ...body }, cookie)).json();
const state = await room("state");
id = state.run?.id;
if (
  !id ||
  (arg("--run") && id !== arg("--run")) ||
  state.run.status === "applied"
)
  throw Error("Select a current draft first.");
const selected = state.qualityPlan?.checks.filter(
  (c) => !c.covered && (args.includes("--extended") || !c.extended),
);
if (!state.qualityPlan?.manager || !selected?.length)
  throw Error("No supported locked package scripts to run.");
console.log(state.repo.github, state.repo.head.slice(0, 12));
for (const c of selected) console.log(c.kind, "·", c.file, "·", c.name);
console.log(
  "Runs trusted repository code in a separate copy. Control-C stops following the draft.",
);
if (!args.includes("--trust")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const confirm = await rl.question(
    "Run these local checks? Type RUN to continue. ",
  );
  rl.close();
  if (confirm !== "RUN") process.exit(0);
}
const connection = await room("qualityConnect");
key = connection.key;
const cwd = connection.path;
const paths = new Set(connection.paths);
const allowed = new Map(connection.plan.checks.map((c) => [c.id, c]));
const pnpm = connection.plan.manager === "pnpm";
const temp = realpathSync(mkdtempSync(join(tmpdir(), "studio-check-")));
const env = {
  HOME: temp,
  TMPDIR: temp,
  CI: "1",
  NO_COLOR: "1",
  LANG: "en_US.UTF-8",
  PATH:
    dirname(process.execPath) +
    ":/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
  npm_config_userconfig: "/dev/null",
  npm_config_fund: "false",
  npm_config_audit: "false",
  npm_config_manage_package_manager_versions: "false",
};
let stopped = false,
  proc,
  latest,
  seen;
function kill(signal = "SIGTERM") {
  if (proc?.pid)
    try {
      process.kill(-proc.pid, signal);
    } catch {}
}
for (const sig of ["SIGTERM", "SIGINT"])
  process.once(sig, () => {
    stopped = true;
    kill();
  });
process.once("exit", () => kill("SIGKILL"));
async function poll() {
  const snap = await room("qualityPoll", { seen });
  if (snap.id) {
    latest = snap;
    seen = snap.id;
  }
  return snap.id;
}
async function execute(command, args, dir, snapshot) {
  let output = "",
    exit;
  proc = spawn(command, args, {
    cwd: dir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const completed = new Promise((resolve) => {
    proc.once("exit", (code, signal) => resolve({ code, signal }));
    proc.once("error", () => resolve({ code: null, signal: null }));
  });
  for (const stream of [proc.stderr, proc.stdout])
    stream.on("data", (buf) => {
      process.stdout.write(buf);
      output = (output + buf.toString()).slice(-640000);
    });
  const timeout = Date.now() + 240000;
  while (!exit) {
    exit = await Promise.race([completed, sleep(750).then(() => null)]);
    if (!exit && !stopped && Date.now() < timeout) {
      await poll();
      if (!snapshot || snapshot === latest.id) continue;
    }
    if (!exit) {
      kill();
      exit = await Promise.race([completed, sleep(1700).then(() => null)]);
      if (!exit) {
        kill("SIGKILL");
        await completed;
      }
      proc = null;
      return {
        status:
          stopped || (snapshot && snapshot !== latest.id)
            ? "cancelled"
            : "error",
        output,
      };
    }
  }
  proc = null;
  return {
    status: exit.code === 0 ? "passed" : exit.code == null ? "error" : "failed",
    output,
  };
}
const packageTool = (args) =>
  pnpm
    ? [
        process.execPath,
        [join(root, "node_modules/pnpm/bin/pnpm.cjs"), ...args],
      ]
    : ["npm", args];
function statistics(output) {
  const groups = { passed: 0, failed: 0, skipped: 0 };
  let parsed = false;
  for (const line of output.split("\n"))
    if (/^\s*Tests\s/.test(line)) {
      for (const [, amount, status] of line.matchAll(
        /(\d+)\s+(passed|failed|skipped)/g,
      )) {
        groups[status] += Number(amount);
        parsed = true;
      }
    }
  return parsed ? groups : {};
}
function installCommand() {
  return packageTool(
    pnpm
      ? ["install", "--frozen-lockfile", "--ignore-scripts"]
      : ["ci", "--ignore-scripts"],
  );
}
async function report(snap, check, status, output = "") {
  return room("qualityReport", {
    snapshot: snap.id,
    check: check.id,
    status,
    findings: ["failed", "error"].includes(status)
      ? formatFindings(output, paths, cwd)
      : [],
    counts: statistics(output),
  });
}
try {
  const initial = [...selected].sort((a, b) => a.tier - b.tier);
  const [command, install] = installCommand();
  const result = await execute(command, install, cwd);
  if (result.status !== "passed")
    throw Error("Locked dependency installation " + result.status + ".");
  await poll();
  while (!stopped) {
    const snap = latest;
    // Only the runner writes these files, between command invocations. An in-flight
    // test always sees one snapshot while Studio continues accepting draft changes.
    for (const [file, text] of Object.entries(snap.files)) {
      const name = join(cwd, file),
        parent = dirname(name);
      mkdirSync(parent, { recursive: true });
      if (realpathSync(parent) !== parent)
        throw Error("Unexpected path in the check copy.");
      try {
        if (realpathSync(name) !== name)
          throw Error("Unexpected link in check copy.");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      writeFileSync(name, text);
      paths.add(file);
    }
    for (const item of initial) {
      if (stopped || latest.id !== snap.id) break;
      const check = allowed.get(item.id);
      const folder = check.direct ? cwd : join(cwd, dirname(check.file));
      if (!check.direct) {
        const scripts =
          JSON.parse(readFileSync(join(cwd, check.file), "utf8")).scripts || {};
        const fingerprint = createHash("sha256")
          .update(
            JSON.stringify([
              scripts[check.name],
              scripts["pre" + check.name],
              scripts["post" + check.name],
            ]),
          )
          .digest("hex");
        if (check.fingerprint !== fingerprint) {
          await report(snap, check, "skipped");
          continue;
        }
      }
      if (
        snap.patched.some((p) =>
          /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/.test(
            p,
          ),
        )
      ) {
        await report(snap, check, "skipped");
        continue;
      }
      let invocation;
      if (check.focus) {
        const prefix = folder === cwd ? "" : dirname(check.file) + "/";
        const tests = Object.keys(snap.files)
          .filter(
            (p) =>
              p.startsWith(prefix) && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(p),
          )
          .map((p) => p.slice(prefix.length));
        if (!tests.length) {
          await report(snap, check, "skipped");
          continue;
        }
        invocation = [
          process.execPath,
          [
            join(folder, "node_modules/vitest/vitest.mjs"),
            "run",
            ...(check.runnerConfig ? ["--config", check.runnerConfig] : []),
            ...tests,
          ],
        ];
      } else if (check.direct) {
        invocation = [
          process.execPath,
          [join(cwd, "node_modules/eslint/bin/eslint.js"), "."],
        ];
      } else invocation = packageTool(["run", check.name]);
      const [bin, argv] = invocation;
      await report(snap, check, "running");
      console.log("Draft r" + snap.revision, "·", check.file, "·", check.name);
      const run = await execute(bin, argv, folder, snap.id);
      await report(snap, check, run.status, run.output);
      console.log("Draft r" + snap.revision, "·", check.name, "·", run.status);
      await poll();
    }
    if (args.includes("--once") && latest.id === snap.id) break;
    while (!stopped && latest.id === snap.id) {
      await sleep(900);
      if (!stopped) await poll();
    }
  }
} finally {
  kill("SIGKILL");
  await room("qualityStop").catch(() => {});
}
