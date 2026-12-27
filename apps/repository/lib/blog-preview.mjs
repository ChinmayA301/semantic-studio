import { execFile, spawn } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const tutorialSource = "https://github.com/pallets/flask";
export const tutorialHead = "49943b5a94413a530761350f04e896f76e8d620e";
const observer = fileURLToPath(
  new URL("../../../scripts/observe-flask.py", import.meta.url),
);
const execute = promisify(execFile);

export function isBlogTutorial(repo) {
  return repo.github === tutorialSource && repo.head === tutorialHead;
}

async function localPort() {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

export function blogPreview(onExit) {
  let session;

  function stop() {
    const active = session;
    session = undefined;
    if (!active) return;
    active.closed = true;
    if (
      active.child &&
      active.child.exitCode === null &&
      active.child.signalCode === null
    ) {
      active.child.kill();
    } else if (active.dir && !active.initializing) {
      void rm(active.dir, { recursive: true, force: true }).catch(() => {});
    }
    if (active.token) onExit(active.token);
  }

  async function start(copy, token, studioPort) {
    const python = process.env.SS_FLASK_PYTHON;
    if (!python || !isAbsolute(python))
      throw Error(
        "Set SS_FLASK_PYTHON to a local Python environment with Flask installed.",
      );
    if (session) throw Error("Stop this preview before starting another.");
    const active = { token, starting: true, initializing: true };
    session = active;
    try {
      active.dir = await mkdtemp(join(tmpdir(), "semantic-studio-blog-"));
      const source = join(copy.path, "examples", "tutorial");
      const cwd = join(active.dir, "tutorial");
      // Only the application package is needed. Never copy an instance database.
      await cp(join(source, "flaskr"), join(cwd, "flaskr"), {
        recursive: true,
      });
      const env = {
        PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
        LANG: "en_US.UTF-8",
        PYTHONDONTWRITEBYTECODE: "1",
      };
      await execute(
        python,
        [
          "-c",
          "from flaskr import create_app; from flaskr.db import init_db; app=create_app(); ctx=app.app_context(); ctx.push(); init_db()",
        ],
        { cwd, env, timeout: 5000 },
      );
      const port = await localPort();
      if (active.closed) throw Error("Preview stopped.");
      const url = "http://127.0.0.1:" + port;
      const child = spawn(
        python,
        [observer, "flaskr", "--port", String(port)],
        {
          cwd,
          env: {
            ...env,
            OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
              "http://127.0.0.1:" + studioPort + "/v1/traces",
            OTEL_EXPORTER_OTLP_TRACES_HEADERS: "x-studio-token=" + token,
          },
          stdio: "ignore",
        },
      );
      active.child = child;
      active.initializing = false;
      const close = () => {
        if (active === session) stop();
        void rm(active.dir, { recursive: true, force: true }).catch(() => {});
      };
      child.once("error", close);
      child.once("close", close);
      for (let attempt = 0; attempt < 55 && !active.closed; attempt++) {
        if (
          await fetch(url, { signal: AbortSignal.timeout(500) }).then(
            (r) => r.ok,
            () => false,
          )
        ) {
          if (active.closed) break;
          active.url = url;
          active.rev = copy.rev;
          active.version = copy.version;
          active.starting = false;
          return status();
        }
        await wait(100);
      }
      throw Error("Flask did not start in the configured local environment.");
    } catch (error) {
      active.initializing = false;
      if (active === session) stop();
      if (active.dir && !active.child)
        await rm(active.dir, { recursive: true, force: true });
      // Never return child stderr or an environment path to the browser.
      if (error.code || error.cmd)
        throw Error(
          "Flask preview setup failed in the configured Python environment.",
        );
      throw error;
    }
  }

  function status() {
    if (!session) return null;
    const { url, rev, version, starting } = session;
    return { url, rev, version, starting };
  }
  return { start, stop, status };
}
