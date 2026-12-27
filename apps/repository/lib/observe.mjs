import { revisionSources } from "./revisions.mjs";
import { browserMonitor, viewKey } from "./browser-contract.mjs";
import { timeline, readSignals } from "./temporal.mjs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve, dirname, extname } from "node:path";
import {
  readFileSync,
  existsSync,
  realpathSync,
  lstatSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  copyFileSync,
  globSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { tracked } from "./checkouts.mjs";
import { evidence } from "./impact.mjs";

function browser() {
  const require = createRequire(import.meta.url);
  try {
    return require("playwright").chromium;
  } catch {
    try {
      return require(
        join(
          homedir(),
          ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright",
        ),
      ).chromium;
    } catch {
      throw Error(
        "Install Playwright and Chromium in Studio to enable live observation.",
      );
    }
  }
}
export function localTarget(raw, port) {
  let url;
  try {
    url = new URL(raw);
  } catch {}
  if (
    !url ||
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    Number(url.port) < 1024 ||
    Number(url.port) === Number(port) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error(
      "Enter a local HTTP app URL with a port above 1023, without credentials or query strings.",
    );
  return url.href;
}
export function safePath(path, routes) {
  for (const route of routes) {
    const a = path.split("/"),
      b = route.split("/");
    if (
      a.length === b.length &&
      a.every((part, i) => b[i] === part || b[i] === ":id")
    )
      return route;
  }
  return path
    .split("/")
    .map((p) =>
      /^(?:api|v\d|graphql|health|index.html|assets|static)$/.test(p)
        ? p
        : p
          ? ":part"
          : "",
    )
    .join("/")
    .slice(0, 150);
}
function fields(data) {
  if (!data || typeof data !== "object") return [];
  const obj = Array.isArray(data) ? data[0] : data;
  if (!obj || typeof obj !== "object") return [];
  return Object.keys(obj)
    .filter(
      (k) =>
        /^[A-Za-z_]\w{0,36}$/.test(k) &&
        !/token|secret|password|authorization|cookie|key/i.test(k),
    )
    .slice(0, 16);
}
function mime(file) {
  return (
    {
      ".html": "text/html",
      ".htm": "text/html",
      ".js": "text/javascript",
      ".mjs": "text/javascript",
      ".css": "text/css",
      ".json": "application/json",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".woff2": "font/woff2",
    }[extname(file)] || "application/octet-stream"
  );
}
export function observation({
  root,
  base,
  event,
  port = process.env.PORT || 4182,
  headless = false,
  outcome = () => {},
  transition = () => {},
  browserResult = () => {},
}) {
  let instance,
    page,
    session,
    copy,
    loading = false,
    revision = 0,
    reload;
  let screen,
    sources,
    verify,
    detach,
    revisions = [];
  const assessFrame = browserMonitor(browserResult);
  let tracker,
    poll,
    observedKey,
    epoch = 0;
  let records = [],
    templates = [];
  const emit = () => event("traffic", "Change", "", null, { id: session?.id });
  function update(run) {
    revision = run.events.filter((e) => e.file).length;
    const key = JSON.stringify([
      run.id,
      revision,
      run.graph?.version,
      run.protection?.approved?.digest,
    ]);
    if (observedKey !== key) {
      epoch++;
      tracker?.reset();
      observedKey = key;
    }
    templates = Object.values(run.files).flatMap((text) =>
      [...evidence(text).values()]
        .filter(
          (x) =>
            ["request", "handler"].includes(x.type) && x.value.startsWith("/"),
        )
        .map((x) => x.value),
    );
    templates.unshift(...(run.inferred?.routes || []).map((r) => r.path));
    if (run.graph?.probe) templates.unshift(run.graph.probe.path);
  }
  function state(run, owner) {
    const current = run?.id === session?.id;
    const temporal =
      current && tracker ? { ...tracker.state(), screen } : undefined;
    if (temporal) temporal.revisions = revisions;
    if (temporal && sources)
      temporal.relations = temporal.relations.map((pair) => ({
        ...pair,
        authority: sources.suggest(pair, screen),
      }));
    return {
      active: !!(current && instance),
      mode: current ? session.mode : null,
      records: current ? records : [],
      temporal,
      copy: owner && copy?.id === run?.id ? copy : undefined,
    };
  }
  function sync(run) {
    update(run);
    if (copy?.id === run.id && !copy.error) {
      try {
        if (realpathSync(copy.path) !== copy.path) throw Error();
        for (const [name, value] of Object.entries({
          ...run.files,
          ...run.artifacts,
        })) {
          const path = join(copy.path, name);
          if (realpathSync(dirname(path)) !== dirname(path)) throw Error();
          if (existsSync(path)) {
            if (
              realpathSync(path) !== path ||
              !lstatSync(path).isFile() ||
              lstatSync(path).size > 96000
            )
              throw Error();
            const text = readFileSync(path, "utf8");
            if (text === value) continue;
            if (text !== copy.last[name]) throw Error();
          } else if (Object.hasOwn(copy.last, name)) throw Error();
          const tmp = path + ".studio-" + randomUUID();
          writeFileSync(tmp, value, {
            flag: "wx",
            mode: existsSync(path) ? lstatSync(path).mode : 0o600,
          });
          renameSync(tmp, path);
        }
        copy.last = { ...run.files, ...run.artifacts };
        copy.version = run.graph?.version;
        copy.rev = revision;
      } catch {
        copy.error =
          "Sync paused. A preview file changed outside Studio. Prepare a fresh copy.";
      }
    }
    if (page && session?.id === run.id && session.mode === "static") {
      clearTimeout(reload);
      const current = page;
      reload = setTimeout(() => current.reload().catch(() => {}), 160);
    }
  }
  function prepare(run) {
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const path = join(realpathSync(base), randomUUID());
    mkdirSync(path, { recursive: true, mode: 0o700 });
    let total = 0,
      skipped = 0;
    for (const name of tracked(root)) {
      if (
        /(^|\/)\.git(?:\/|$)|(^|\/)\.env(?:\.|$)|(^|\/)\.{1,2}(?:\/|$)|[\x00-\x1f]/i.test(
          name,
        )
      ) {
        skipped++;
        continue;
      }
      const file = join(root, name);
      if (
        !existsSync(file) ||
        realpathSync(file) !== file ||
        !lstatSync(file).isFile()
      ) {
        skipped++;
        continue;
      }
      total += lstatSync(file).size;
      if (total > 300 * 1024 * 1024)
        throw Error(
          "Live copy exceeds 300 MB. Attach a local dev server directly instead.",
        );
      mkdirSync(dirname(join(path, name)), { recursive: true });
      copyFileSync(file, join(path, name));
    }
    for (const name of Object.keys({ ...run.files, ...run.artifacts }))
      mkdirSync(dirname(join(path, name)), { recursive: true });
    copy = { path, id: run.id, skipped, last: { ...run.original } };
    for (const name of run.created ?? []) delete copy.last[name];
    sync(run);
    if (copy.error) throw Error(copy.error);
  }
  function stop() {
    detach?.();
    detach = verify = sources = undefined;
    clearTimeout(reload);
    clearInterval(poll);
    epoch++;
    tracker?.reset();
    const previous = instance;
    instance = page = null;
    if (previous) previous.close().catch(() => {});
    emit();
  }
  async function watch(run, d) {
    if (loading) throw Error("The observer is starting.");
    const isStatic = d.mode === "static";
    if (
      isStatic &&
      (!Object.hasOwn(run.files, d.entry) || !/\.html?$/i.test(d.entry))
    )
      throw Error("Select an HTML file in your scope.");
    const target = isStatic
      ? "https://draft.invalid/" +
        d.entry.split("/").map(encodeURIComponent).join("/")
      : localTarget(d.url, port);
    loading = true;
    stop();
    try {
      const chromium = browser();
      const executablePath =
        process.env.SS_CHROME ||
        (existsSync(chromium.executablePath())
          ? chromium.executablePath()
          : globSync(
              join(
                homedir(),
                "Library/Caches/ms-playwright/chromium-*/*/*/Contents/MacOS/Google Chrome for Testing",
              ),
            )
              .sort()
              .at(-1));
      const b = await chromium.launch({
        executablePath,
        headless,
        chromiumSandbox: true,
      });
      instance = b;
      b.on("disconnected", () => {
        if (instance === b) {
          detach?.();
          detach = verify = sources = undefined;
          clearInterval(poll);
          epoch++;
          tracker?.reset();
          instance = page = null;
          emit();
        }
      });
      const context = await b.newContext({
        serviceWorkers: "block",
        acceptDownloads: false,
      });
      const p = await context.newPage();
      page = p;
      session = { id: run.id, mode: isStatic ? "static" : "local" };
      records = [];
      update(run);
      tracker = undefined;
      screen = undefined;
      if (!isStatic) {
        const origin = new URL(target).origin;
        const registry = (sources = revisionSources(origin, async (url) => {
          const response = await context.request.get(url, {
            maxRedirects: 0,
            timeout: 1300,
            headers: {
              "cache-control": "no-cache",
              accept: "application/json",
            },
          });
          try {
            const h = response.headers();
            if (
              response.status() !== 200 ||
              !/application\/json/i.test(h["content-type"]) ||
              !(Number(h["content-length"]) <= 128000) ||
              h["content-encoding"]
            )
              return null;
            return await response.json();
          } finally {
            await response.dispose();
          }
        }));
        revisions = [];
        detach = () => {
          revisions = [];
          registry.clear();
          assessFrame(run, undefined, null);
        };
        context.on("response", async (res) => {
          if (instance !== b || new URL(res.url()).origin !== origin) return;
          const req = res.request();
          registry.dirty(res.url(), req.method());
          const h = res.headers();
          if (
            res.status() < 200 ||
            res.status() >= 300 ||
            !["POST", "PUT", "PATCH", "DELETE"].includes(req.method()) ||
            !/application\/json/i.test(h["content-type"]) ||
            !(Number(h["content-length"]) <= 128000) ||
            h["content-encoding"]
          )
            return;
          const stamp = epoch;
          try {
            if (
              req.frame().page() === p ||
              new URL(req.frame().url()).origin !== origin
            )
              return;
            const data = await res.json();
            if (instance === b && epoch === stamp)
              registry.receipt(res.url(), req.method(), data);
          } catch {}
        });
        const current = (tracker = timeline({
          onChange(change) {
            if (instance !== b) return;
            transition(run, {
              ...change,
              graph: run.graph?.version,
              rev: revision,
              approval: run.protection?.approved?.digest,
            });
            emit();
          },
        }));
        p.on("framenavigated", (frame) => {
          if (instance === b && frame === p.mainFrame()) {
            epoch++;
            current.reset();
            registry.clear();
            revisions = [];
            screen = undefined;
            assessFrame(run, screen, null);
          }
        });
        let reading;
        async function capture(force = false) {
          const ticket = epoch;
          const next = viewKey(p.url());
          try {
            const rules = (run.protection?.approved?.browser || []).filter(
              (r) => r.authority && r.screen === next,
            );
            const readings = new Map();
            for (const rule of rules) {
              readings.set(
                rule.key,
                await registry.snapshot(rule.authority, next, force),
              );
            }
            const sample = await p.evaluate(readSignals, origin);
            if (ticket !== epoch || instance !== b || next !== viewKey(p.url()))
              return false;
            if (screen !== next) current.reset();
            screen = next;
            current.sample(sample);
            if (Array.isArray(sample)) {
              const trace = registry.trace(
                current.state().relations,
                sample,
                screen,
              );
              if (JSON.stringify(trace) !== JSON.stringify(revisions)) {
                for (const x of trace) {
                  const prev = revisions.find(
                    (y) =>
                      y.region === x.region &&
                      y.from === x.from &&
                      y.to === x.to,
                  );
                  if (
                    (x.state === "stale" && prev?.state !== "stale") ||
                    (x.state === "aligned" && prev?.state === "stale")
                  )
                    transition(run, {
                      ...x,
                      state: x.state === "stale" ? "stale" : "recovered",
                      from: "Observed server revision",
                      to: "Page revision",
                      left: x.latest,
                      right: x.selected,
                      graph: run.graph?.version,
                      rev: revision,
                    });
                }
                revisions = trace;
                emit();
              }
            }
            assessFrame(run, screen, sample, Date.now(), readings);
            return Array.isArray(sample);
          } catch {
            if (ticket === epoch && instance === b) {
              current.reset();
              assessFrame(run, screen, null);
            }
            return false;
          }
        }
        const refresh = (force = false) => {
          if (reading) return reading;
          reading = capture(force).finally(() => {
            reading = undefined;
          });
          return reading;
        };
        verify = async () => {
          if (reading) await reading;
          if (instance !== b || !(await refresh(true)))
            throw Error("Reopen the observed page to verify freshness.");
        };
        poll = setInterval(() => {
          if (instance === b && !p.isClosed()) void refresh();
        }, 180);
        poll.unref();
      }
      await context.route("**/*", async (r) => {
        const url = new URL(r.request().url());
        if (!isStatic) {
          if (
            ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
            Number(url.port) === Number(port)
          )
            return r.abort();
          return r.continue();
        }
        let name;
        try {
          name = decodeURIComponent(url.pathname.slice(1));
        } catch {
          return r.abort();
        }
        if (
          url.origin !== "https://draft.invalid" ||
          !Object.hasOwn(run.files, name)
        )
          return r.abort();
        return r.fulfill({
          contentType: mime(name),
          body: run.files[name],
          headers: {
            "Content-Security-Policy":
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; form-action 'none'; object-src 'none'; base-uri 'none'",
          },
        });
      });
      const pending = new WeakMap();
      p.on("request", (r) => {
        if (!/^https?:/.test(r.url())) return;
        const url = new URL(r.url());
        const local = url.origin === new URL(target).origin;
        const item = {
          at: Date.now(),
          epoch,
          rev: revision,
          graph: run.graph?.version,
          approval: run.protection?.approved?.digest,
          method: r.method(),
          path: safePath(url.pathname, templates),
          to: local ? "App" : "Other origin",
          type: r.resourceType(),
          status: "pending",
          fields: [],
        };
        pending.set(r, item);
        records.unshift(item);
        records.length = Math.min(80, records.length);
        emit();
      });
      p.on("requestfailed", (r) => {
        const item = pending.get(r);
        if (item) {
          item.status = "failed";
          if (instance === b && !isStatic && item.epoch === epoch)
            outcome(run, item, null);
          item.ms = Date.now() - item.at;
          emit();
        }
      });
      p.on("response", async (res) => {
        const item = pending.get(res.request());
        if (!item) return;
        item.status = res.status();
        item.ms = Date.now() - item.at;
        emit();
        const h = res.headers();
        let body = null;
        if (
          item.to === "App" &&
          /application\/json/i.test(h["content-type"]) &&
          Number(h["content-length"]) <= 128000 &&
          !h["content-encoding"]
        ) {
          try {
            body = await res.json();
            item.fields = fields(body);
            emit();
          } catch {}
        }
        if (instance === b && !isStatic && item.epoch === epoch) {
          if (item.to === "App" && ["xhr", "fetch"].includes(item.type))
            sources?.observe(
              res.url(),
              item.method,
              item.path,
              item.status === 200 ? body : null,
              viewKey(p.url()),
            );
          tracker?.response(item, body);
          outcome(run, item, body);
        }
      });
      p.once("close", () => {
        if (instance === b) stop();
      });
      await p.goto(target, { waitUntil: "commit", timeout: 12000 });
      return p; // In-process browser drivers only. Never returned from the HTTP action.
    } catch (e) {
      stop();
      throw Error(
        "Could not open the isolated browser. Check Chromium and your local app address. " +
          (e.message.includes("executable") ? "Check SS_CHROME." : ""),
      );
    } finally {
      loading = false;
    }
  }
  return {
    watch,
    async verify(run) {
      if (!run?.protection?.approved?.browser?.length) return;
      if (!verify || !instance || run.id !== session?.id)
        throw Error("Reopen the browser to verify the approved checks.");
      await verify();
    },
    prepare,
    sync,
    stop,
    state(run, owner) {
      const info = state(run, owner);
      if (info.copy) {
        const { last, ...safe } = info.copy;
        info.copy = safe;
      }
      return info;
    },
    reset() {
      stop();
      session = copy = tracker = null;
      records = [];
    },
    busy: () => loading,
  };
}
