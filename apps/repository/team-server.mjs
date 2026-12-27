import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { repository } from "./lib/repository.mjs";
import { access } from "./lib/access.mjs";
import { organization } from "./lib/org.mjs";
import { stack, store } from "./lib/stack.mjs";
if (!process.env.STACK_DB)
  throw Error("Use the team launcher with an isolated database.");
const port = Number(process.env.PORT || 4182);
const gate = access(port),
  org = organization(store, gate);
const subscribers = new Map();
const room = repository({
  db: store.db,
  org,
  event,
  studioPort: port,
  ...(port === 4184 && process.env.SS_TEST_HEADLESS === "1"
    ? {
        headless: true,
        base: process.env.STACK_DB + ".repos",
        previewBase: process.env.STACK_DB + ".copies",
      }
    : {}),
});
process.on("exit", room.stopAll);
for (const sig of ["SIGINT", "SIGTERM"])
  process.once(sig, () => {
    room.stopAll();
    process.exit(0);
  });
let seq = 0;
function event(kind, label, detail, _, extra) {
  const message =
    "id: " +
    ++seq +
    "\nevent: activity\ndata: " +
    JSON.stringify({ kind, ...extra }) +
    "\n\n";
  for (const [res, req] of subscribers)
    if (!gate.who(req) || !res.write(message)) res.end();
}
setInterval(() => {
  for (const [res, req] of subscribers)
    if (!gate.who(req) || !res.write(": ok\n\n")) res.end();
}, 5000).unref();
function json(res, status, data) {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
}
async function body(req) {
  if (!/^application\/json(;|$)/i.test(req.headers["content-type"] || ""))
    throw Error("JSON required.");
  let size = 0,
    parts = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 600000) throw Error("Request too large.");
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString());
}
const files = {
  "/model-picker.js": "model-picker.js",
  "/repo": "repo.html",
  "/engine.js": "engine.js",
  "/decision-model.js": "decision-model.js",
  "/domain.js": "domain.js",
  "/assurance.js": "assurance.js",
  "/assurance-view.js": "assurance-view.js",
  "/graph-editor.js": "graph-editor.js",
  "/graph.css": "graph.css",
  "/repo.css": "repo.css",
  "/repo.js": "repo.js",
  "/discovery-view.js":"discovery-view.js",
  "/join": "join.html",
  "/join.js": "join.js",
  "/studio.css": "studio.css",
  "/": "team.html",
  "/team.js": "team.js",
  "/team.css": "team.css",
  "/stack": "stack.html",
  "/stack.js": "stack.js",
  "/stack.css": "stack.css",
};
const app = createServer(async (request, response) => {
  const { method, headers } = request;
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  if (
    headers.host !== "127.0.0.1:" + port ||
    (headers.origin && headers.origin !== "http://" + headers.host)
  )
    return json(response, 403, { error: "Local access only." });
  try {
    const url = new URL(request.url, "http://" + headers.host);
    const path = url.pathname;
    if (
      (method === "POST" && ["/join", "/logout"].includes(path)) ||
      path === "/github/callback"
    )
      return await gate.handle(request, response, url, body, json);
    if (method === "POST" && path === "/v1/traces") {
      const token = headers["x-studio-token"];
      if (
        !token ||
        !/^[0-9a-f]{64}$/.test(token) ||
        !room.ingest(token, await body(request))
      )
        return json(response, 401, { error: "Trace connection required." });
      return json(response, 200, {});
    }
    const actor = gate.who(request);
    if (!actor && !["/join", "/join.js", "/studio.css"].includes(path)) {
      if (method === "GET" && ["/", "/stack", "/repo"].includes(path)) {
        response.writeHead(302, { location: "/join" });
        return response.end();
      }
      return json(response, 401, { error: "Invitation required." });
    }
    if (method === "GET" && Object.hasOwn(files, path)) {
      const file = files[path];
      const contents = await readFile(
        new URL("./public/" + file, import.meta.url),
        "utf8",
      );
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type":
          (file.endsWith(".js")
            ? "text/javascript"
            : file.endsWith(".css")
              ? "text/css"
              : "text/html") + "; charset=utf-8",
        "content-security-policy":
          "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      });
      return response.end(
        contents.replace("Decision builder</a>", "Team workspace</a>"),
      );
    }
    if (!actor) return json(response, 401, { error: "Invitation required." });
    if (path === "/api/budget" && method === "POST") {
      const data = await body(request);
      if (!gate.who(request)) throw Error("Session expired.");
      return json(response, 200, org.spending.action(actor, data));
    }
    if (path === "/api/repo-room" && method === "POST") {
      const data = await body(request);
      if (!gate.who(request)) throw Error("Session expired.");
      const result = await room.action(actor, data);
      if (data.op === "state" && actor.role === "owner") {
        result.localTools = {
          node: process.execPath,
          trace: fileURLToPath(new URL("../../scripts/studio-trace.mjs", import.meta.url)),
          checks: fileURLToPath(new URL("../../scripts/studio-checks.mjs", import.meta.url)),
        };
      }
      return json(response, 200, result);
    }
    if (path === "/org" && method === "POST") {
      const input = await body(request);
      if (!gate.who(request)) throw Error("Session expired.");
      return json(response, 200, await org.action(actor, input));
    }
    if (path === "/api/events" && method === "GET") {
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
      });
      response.write(": connected\n\n");
      subscribers.set(response, request);
      response.on("close", () => subscribers.delete(response));
      return;
    }
    if (
      path.startsWith("/api/stack") ||
      path.startsWith("/mini/") ||
      path.startsWith("/mini-preview/")
    ) {
      if (
        method === "POST" &&
        actor.role === "reviewer" &&
        path !== "/api/stack/check"
      )
        return json(response, 403, {
          error: "Reviewer access is read-only here.",
        });
      if (
        ["/api/stack/build", "/api/stack/stop"].includes(path) &&
        actor.role !== "owner"
      )
        return json(response, 403, {
          error: "Only the host can launch the local coding CLI.",
        });
      return await stack({
        request,
        response,
        url,
        event,
        json,
        body,
        actor,
        org,
      });
    }
    json(response, 404, { error: "Unknown route." });
  } catch (e) {
    json(response, 400, { error: e.message });
  }
});
app.listen(port, "127.0.0.1", async () => {
  if (process.env.SS_ENGINE_SOCKET) {
    const { listen } = await import("./lib/owner-bridge.mjs");
    listen(process.env.SS_ENGINE_SOCKET, store.db, gate);
  }
  await writeFile(
    process.env.SS_OWNER_FILE ||
      new URL(
        port === 4184 ? "./.verify-owner" : "./.team-owner",
        import.meta.url,
      ),
    gate.owner,
    {
      mode: 0o600,
    },
  );
  console.log(
    "Team workspace · http://127.0.0.1:" +
      port +
      " · " +
      (gate.gate || "invite-only demo"),
  );
  console.log("Single-use host link in .team-owner, valid for 30 minutes.");
});
