#!/usr/bin/env node
import { spawn, execFileSync } from "node:child_process";
import { access, lstat, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { createServer } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import client from "../extensions/vscode/studio-client.cjs";

const source = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const override = args.find((x) => x.startsWith("--profile="))?.slice(10);
if (override && !isAbsolute(override))
  throw Error("Use an absolute local profile directory.");
const candidates = override ? [override] : client.profiles();
const profile = candidates.at(-1);
const existing = await client.findSocket(candidates);
const openBrowser = !args.includes("--no-open");

const browser = async (socket) => {
  const url = await client.openLink(socket);
  if (process.platform !== "darwin")
    throw Error("Browser launching in this build requires macOS.");
  execFileSync("/usr/bin/open", [url], { stdio: "ignore" });
};
if (args.includes("--status")) {
  console.log(
    existing
      ? "Semantic Studio workspace ready."
      : "Semantic Studio workspace offline.",
  );
  process.exitCode = existing ? 0 : 1;
} else if (existing) {
  if (openBrowser) await browser(existing);
  else console.log("The existing Semantic Studio workspace is ready.");
} else {
  await serve();
}

async function free(port) {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", () =>
      reject(Error("Loopback port " + port + " is occupied.")),
    );
    listener.listen(port, "127.0.0.1", () =>
      listener.close((error) => (error ? reject(error) : resolve())),
    );
  });
}

async function serve() {
  if (!process.getuid)
    throw Error("The workspace requires a Unix user session.");
  process.umask(0o077);
  await mkdir(profile, { recursive: true, mode: 0o700 });
  const stat = await lstat(profile);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error(
      "The profile directory must be owned by you and private (mode 0700).",
    );
  const data = join(profile, "data"),
    studio = join(data, "studio");
  for (const dir of [data, studio, join(studio, "projects")]) {
    await mkdir(dir, { recursive: true });
    const info = await lstat(dir);
    if (
      !info.isDirectory() ||
      info.uid !== process.getuid() ||
      info.mode & 0o077
    )
      throw Error("Studio data directories must be owner-private.");
  }
  await access(join(source, "dist", "index.html"), constants.R_OK);
  await Promise.all([free(4182), free(4191)]);
  const taskPath = [
    dirname(process.execPath),
    join(homedir(), ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    process.env.PATH || "",
  ]
    .filter(Boolean)
    .join(":");
  let codex = false;
  for (const path of taskPath.split(":").filter(isAbsolute)) {
    try {
      await access(join(path, "codex"), constants.X_OK);
      codex = true;
      break;
    } catch {}
  }
  const socket = join(profile, "engine.sock");
  const env = {
    ...process.env,
    PATH: taskPath,
    PORT: "4182",
    SS_CODEX: codex ? "1" : "0",
    SS_ENGINE_SOCKET: socket,
    SS_REPO_HOME: data,
    SS_OWNER_FILE: join(studio, ".team-owner"),
    STACK_DB: join(studio, "org.sqlite"),
    STUDIO_PROJECTS: join(studio, "projects"),
  };
  const start = (file) =>
    spawn(
      process.execPath,
      ["--env-file-if-exists=" + join(studio, ".env"), ...file],
      {
        cwd: source,
        env,
        stdio: ["ignore", "inherit", "inherit"],
      },
    );
  const children = [
    start([
      "node_modules/vite/bin/vite.js",
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      "4191",
      "--strictPort",
    ]),
    start(["apps/repository/team-server.mjs"]),
  ];
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    for (const p of children) p.kill();
  };
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, shutdown);
  for (const p of children) {
    p.on("error", (e) => {
      console.error(e.message);
      process.exitCode = 1;
      shutdown();
    });
    p.on("exit", (code, signal) => {
      if (!closing) {
        console.error("Studio service stopped unexpectedly:", code ?? signal);
        process.exitCode = 1;
      }
      shutdown();
    });
  }
  try {
    let online = false;
    for (let i = 0; i < 48 && !closing; i++) {
      try {
        if (
          (await client.rpcAt(socket, { op: "health" })).ready &&
          (
            await fetch("http://127.0.0.1:4191/", {
              signal: AbortSignal.timeout(550),
            })
          ).ok
        ) {
          online = true;
          break;
        }
      } catch {}
      await wait(220);
    }
    if (!online) throw Error("The local Studio services did not become ready.");
    console.log("Semantic Studio workspace ready on loopback.");
    if (openBrowser) await browser(socket);
  } catch (error) {
    shutdown();
    throw error;
  }
}
