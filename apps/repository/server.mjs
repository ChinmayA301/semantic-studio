import { stack } from "./lib/stack.mjs";
import {
  propose,
  save,
  history,
  folder,
  compileFiles,
} from "./lib/builder.mjs";
import { open as openFile } from "node:fs/promises";
import { watchFile, constants } from "node:fs";
import { validate } from "./public/engine.js";
import { createServer } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  applyOperations,
  blocks,
  compare,
  compile,
  evaluateDecision,
  execute,
  fixtures,
  initial,
  revisionFor,
  savedDraft,
  validateFixture,
} from "./lib/intent.mjs";
import { githubRepository } from "./lib/github.mjs";
import { proposeWithProvider, providerStatus } from "./lib/providers.mjs";

const port = Number(process.env.PORT ?? "4175");
const host = "127.0.0.1";
const allowedHosts = new Set([`${host}:${port}`, `localhost:${port}`]);
const bridgeToken = process.env.SS_BRIDGE_TOKEN || randomUUID();
const routes = new Map([
  ["/stack", ["stack.html", "text/html; charset=utf-8"]],
  ["/model-picker.js", ["model-picker.js", "text/javascript"]],
  ["/stack.js", ["stack.js", "text/javascript"]],
  ["/stack.css", ["stack.css", "text/css"]],
  ["/", ["studio.html", "text/html; charset=utf-8"]],
  ["/studio.css", ["studio.css", "text/css"]],
  ["/studio.js", ["studio.js", "text/javascript"]],
  ["/signals.js", ["signals.js", "text/javascript"]],
  ["/engine.js", ["engine.js", "text/javascript"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
]);
const root = new URL("./public/", import.meta.url);
let baseline = initial;
let revision = revisionFor(initial);
let epoch = 0;
let repo = null;
let worktree = null;
let events = [];
let currentProposal = null;
const revisions = new Map([[revision, baseline]]);
const subscribers = new Set();
const drafts = new Map();
let sequence = 0;

function event(kind, label, detail, blockId, evidence = {}) {
  const data = { id: ++sequence, kind, label, detail, blockId, ...evidence };
  events.push(data);
  if (events.length > 80) events.shift();
  const message = `id: ${data.id}\nevent: activity\ndata: ${JSON.stringify(data)}\n\n`;
  for (const subscriber of subscribers) {
    if (!subscriber.write(message)) subscriber.end();
  }
  return data;
}

function json(response, status, contents) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(contents));
}

async function body(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers["content-type"] ?? ""))
    throw new Error("Send an application/json request.");
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (
      size >
      (["/api/stack/save", "/api/stack/check"].includes(request.url)
        ? 600_000
        : 96_000)
    )
      throw new Error("Request is too large.");
    chunks.push(chunk);
  }
  const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new Error("Expected a JSON object.");
  return result;
}

function secureBridge(request) {
  const input = Buffer.from(request.headers["x-studio-bridge-token"] ?? "");
  const expected = Buffer.from(bridgeToken);
  return input.length === expected.length && timingSafeEqual(input, expected);
}

function state() {
  const ir = compile(baseline);
  const baselineCases = fixtures.map((fixture) => {
    const run = execute(ir, fixture);
    return { fixture, before: run, after: run };
  });
  const draft = drafts.get(currentProposal);
  return {
    revision,
    baseline,
    baselineCases,
    blocks,
    fixtures,
    providers: providerStatus(),
    repo,
    events,
    currentProposal,
    currentDraft: draft ? view(draft) : null,
    revisions: [...revisions.keys()],
  };
}

function saveDraft(draft, source, context, expectedThreshold) {
  const program = applyOperations(context.baseline, draft.operations);
  const extra = draft.fixture ? validateFixture(draft.fixture) : undefined;
  const proposal = {
    id: randomUUID(),
    title: String(draft.title ?? "Typed draft").slice(0, 110),
    summary: String(
      draft.summary ?? "Review this draft against the built-in cases.",
    ).slice(0, 450),
    operations: draft.operations,
    fixture: extra,
    source,
    baseRevision: context.revision,
    candidateRevision: revisionFor(program),
  };
  const comparison = compare(
    context.baseline,
    program,
    extra,
    expectedThreshold,
  );
  const entry = {
    proposal,
    comparison,
    program,
    epoch: context.epoch,
    expectedThreshold,
  };
  if (context.epoch !== epoch)
    throw new Error(
      "The active revision changed while this draft was being prepared. Generate a fresh draft.",
    );
  drafts.set(proposal.id, entry);
  if (drafts.size > 25) drafts.delete(drafts.keys().next().value);
  currentProposal = proposal.id;
  const link = {
    proposalId: proposal.id,
    revision: proposal.candidateRevision,
  };
  for (const operation of proposal.operations) {
    const target = operation.op === "set-outreach-limit" ? "p3" : "n5";
    const label =
      operation.op === "set-threshold"
        ? "Drafted score threshold"
        : operation.op === "set-missing-isf-rule"
          ? "Drafted filing rule edit"
          : "Drafted outreach limit";
    const value =
      operation.value ?? (operation.enabled ? "Enabled" : "Removed");
    event("draft", label, String(value), target, { ...link, operation });
  }
  if (extra) event("draft", "Added verification case", extra.label, "n5", link);
  event(
    "validation",
    "Validated typed draft",
    "The draft compiled against the escalation definition.",
    "n5",
    link,
  );
  return entry;
}

function view(entry) {
  return { proposal: entry.proposal, comparison: entry.comparison };
}

function replay(entry, fixtureId) {
  const selected = fixtureId
    ? entry.comparison.cases.find((item) => item.fixture.id === fixtureId)
    : entry.comparison.cases[0];
  if (!selected) throw new Error("Unknown replay fixture.");
  const runId = randomUUID();
  const link = {
    proposalId: entry.proposal.id,
    revision: entry.proposal.candidateRevision,
    runId,
  };
  event(
    "runtime",
    "Replayed the pinned comparison",
    selected.fixture.label,
    "shipment",
    link,
  );
  for (const step of selected.after.trace.slice(1))
    event("runtime", step.label, step.detail, step.blockId, link);
  event(
    "validation",
    entry.comparison.allowed
      ? "Required checks passed"
      : "Required check failed",
    entry.comparison.checks.find((check) => !check.passed)?.label ??
      "Ready for review",
    "n5",
    link,
  );
  return { ...view(entry), runId };
}

const app = createServer(async (request, response) => {
  if (!allowedHosts.has(request.headers.host))
    return json(response, 403, {
      error: "Use the local Semantic Studio address.",
    });
  const url = new URL(request.url, `http://${host}:${port}`);
  if (
    request.headers.origin &&
    !allowedHosts.has(request.headers.origin.replace(/^http:\/\//, ""))
  ) {
    return json(response, 403, {
      error: "Cross-origin requests are disabled.",
    });
  }
  const route = url.pathname;
  try {
    if (
      route.startsWith("/api/stack") ||
      route.startsWith("/mini/") ||
      route.startsWith("/mini-preview/")
    )
      return await stack({ request, response, url, event, json, body });
    if (request.method === "GET" && route === "/api/build") {
      return json(response, 200, {
        versions: await history(),
        worktree,
        folder,
        watch: process.env.STUDIO_WATCH,
        providers: providerStatus(),
        events,
        repo,
      });
    }
    if (
      request.method === "GET" &&
      route === "/api/watch" &&
      process.env.STUDIO_WATCH
    ) {
      const file = await openFile(
        process.env.STUDIO_WATCH,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      let app;
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > 64000)
          throw Error("Select a small intent.json file.");
        app = JSON.parse(await file.readFile("utf8"));
      } finally {
        await file.close();
      }
      validate(app);
      return json(response, 200, { app });
    }
    if (request.method === "GET" && route === "/api/state")
      return json(response, 200, state());
    if (request.method === "GET" && route === "/api/events") {
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      response.write(": connected\n\n");
      const previous = Number(
        request.headers["last-event-id"] ??
          url.searchParams.get("after") ??
          "0",
      );
      if (previous > 0)
        for (const item of events.filter((item) => item.id > previous)) {
          response.write(
            `id: ${item.id}\nevent: activity\ndata: ${JSON.stringify(item)}\n\n`,
          );
        }
      subscribers.add(response);
      response.on("close", () => subscribers.delete(response));
      return;
    }
    if (request.method === "GET" && routes.has(route)) {
      const [file, type] = routes.get(route);
      const contents = await readFile(new URL(file, root));
      response.writeHead(200, {
        "content-type": type,
        "content-security-policy":
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      });
      return response.end(contents);
    }
    if (request.method !== "POST" || !route.startsWith("/api/"))
      return json(response, 404, { error: "Unknown route." });
    if (route === "/api/bridge" && !secureBridge(request))
      return json(response, 403, { error: "Invalid local bridge token." });
    const payload = await body(request);
    const activity = (label, detail) => event("build", label, detail);
    if (route === "/api/build/propose") {
      activity("Requested a draft", payload.provider);
      const app = await propose(payload, activity);
      activity("Validated " + app.rules.length + " rules", app.title);
      return json(response, 200, { app });
    }
    if (route === "/api/build/files")
      return json(response, 200, compileFiles(payload.app, payload.checks));
    if (route === "/api/build/save") {
      const version = await save(payload, activity);
      activity("Saved revision", version.app.title);
      return json(response, 200, version);
    }
    if (route === "/api/propose") {
      const { provider, prompt } = payload;
      if (
        typeof prompt !== "string" ||
        !prompt.trim() ||
        prompt.length > 1500 ||
        typeof provider !== "string"
      )
        throw new Error(
          "Pick a provider and enter a task of up to 1,500 characters.",
        );
      const context = { baseline, revision, epoch };
      event(
        "inspect",
        "Read the typed escalation decision",
        `Started from ${revision} · ${provider === "demo" ? "saved example" : provider}`,
        "n5",
      );
      const draft =
        provider === "demo"
          ? savedDraft(prompt)
          : await proposeWithProvider({
              provider,
              intent: prompt,
              baseline: context.baseline,
              contract: {
                operations: [
                  "set-threshold",
                  "set-missing-isf-rule",
                  "set-outreach-limit",
                ],
                preserve: [
                  "missing filing routes to a human",
                  "outreach policy",
                ],
                thresholdRange: [0.5, 0.8],
              },
              onActivity: (label, detail) =>
                event("inspect", label, detail, "n5", { source: provider }),
            });
      const target = prompt.match(/\bto\s+(0\.\d+)\b/i);
      const expectedThreshold = target
        ? Number(target[1])
        : provider === "demo"
          ? 0.6
          : undefined;
      return json(
        response,
        200,
        replay(saveDraft(draft, provider, context, expectedThreshold)),
      );
    }
    if (route === "/api/draft") {
      const previous = payload.proposalId
        ? drafts.get(payload.proposalId)
        : undefined;
      if (payload.proposalId && (!previous || previous.epoch !== epoch))
        throw new Error("The draft is stale. Create a new proposal.");
      return json(
        response,
        200,
        replay(
          saveDraft(
            {
              operations: payload.operations,
              title: "Manual typed edit",
              fixture: previous?.proposal.fixture,
            },
            "manual",
            { baseline, revision, epoch },
            previous?.expectedThreshold,
          ),
          payload.fixtureId,
        ),
      );
    }
    if (route === "/api/replay" || route === "/api/accept") {
      const entry = drafts.get(payload.proposalId);
      if (!entry)
        return json(response, 404, {
          error: "Draft unavailable. Create a new proposal.",
        });
      if (route === "/api/replay")
        return json(response, 200, replay(entry, payload.fixtureId));
      if (entry.epoch !== epoch || entry.proposal.baseRevision !== revision)
        return json(response, 409, {
          error: "The active revision changed. Generate a fresh draft.",
        });
      if (!entry.comparison.allowed)
        return json(response, 409, {
          error: "Approval is blocked by the required checks.",
        });
      baseline = entry.program;
      revision = entry.proposal.candidateRevision;
      revisions.set(revision, baseline);
      epoch += 1;
      currentProposal = null;
      event("accepted", "Accepted a new revision", revision, "n5", {
        revision,
        proposalId: entry.proposal.id,
      });
      return json(response, 200, state());
    }
    if (route === "/api/reset") {
      baseline = initial;
      revision = revisionFor(baseline);
      epoch += 1;
      drafts.clear();
      currentProposal = null;
      events = [];
      event("info", "Original demo revision restored", revision, "n5", {
        revision,
      });
      return json(response, 200, state());
    }
    if (route === "/api/decision") {
      const program = revisions.get(payload.revision);
      if (
        !program ||
        !Array.isArray(payload.inputs) ||
        payload.inputs.length > 2500
      )
        throw new Error(
          "Send a known revision and at most 2,500 decision inputs.",
        );
      const result = [];
      const seen = new Set();
      const ir = compile(program);
      for (const input of payload.inputs) {
        if (
          typeof input?.shipmentId !== "string" ||
          !input.shipmentId ||
          seen.has(input.shipmentId)
        )
          throw new Error("Every shipment must have a unique ID.");
        seen.add(input.shipmentId);
        result.push({
          shipmentId: input.shipmentId,
          ...evaluateDecision(ir, input),
        });
      }
      event(
        "runtime",
        "Visual OS called the pinned decision",
        `${result.length} shipment inputs · ${ir.revision}`,
        "n5",
        { revision: ir.revision },
      );
      return json(response, 200, {
        revision: ir.revision,
        threshold: ir.decision.threshold,
        results: result,
      });
    }
    if (route === "/api/repo") {
      repo = await githubRepository(payload.url);
      event(
        "repository",
        "Loaded pinned GitHub repository tree",
        `${repo.name} · ${repo.sha.slice(0, 7)}`,
      );
      return json(response, 200, { repo });
    }
    if (route === "/api/bridge") {
      const label =
        typeof payload.label === "string" ? payload.label.slice(0, 120) : "";
      const detail =
        typeof payload.detail === "string" ? payload.detail.slice(0, 600) : "";
      if (!label || payload.kind !== "bridge")
        throw new Error("Invalid bridge activity.");
      const snapshot = Array.isArray(payload.paths)
        ? {
            paths: payload.paths
              .filter((x) => typeof x === "string" && x.length <= 140)
              .slice(0, 250),
            truncated: !!payload.truncated,
            detail,
            at: Date.now(),
          }
        : null;
      if (snapshot) worktree = snapshot;
      const entry = event(payload.kind, label, detail, undefined, {
        snapshot,
        source: payload.source === "codex" ? "codex" : "git worktree",
      });
      return json(response, 200, { event: entry });
    }
    return json(response, 404, { error: "Unknown route." });
  } catch (error) {
    if (response.headersSent) return response.end();
    if (error.code === "ENOENT")
      return json(response, 404, { error: "Asset unavailable." });
    const message =
      error.name === "TimeoutError"
        ? "The request timed out."
        : (error.message ?? "Request could not complete.");
    if (route === "/api/propose")
      event("error", "Stopped before changing the workflow", message);
    return json(response, 400, { error: message });
  }
});

const heartbeat = setInterval(() => {
  for (const subscriber of subscribers)
    if (!subscriber.write(": heartbeat\n\n")) subscriber.end();
}, 15_000);
heartbeat.unref();

app.on("error", (error) => {
  console.error(
    `Could not start Semantic Studio on ${host}:${port} (${error.code ?? error.message}).`,
  );
  process.exitCode = 1;
});
app.listen(port, host, () => {
  console.log(`Semantic Studio · http://${host}:${port}`);
  if (!process.env.SS_BRIDGE_TOKEN)
    console.log(`Local Git companion token: ${bridgeToken}`);
});

if (process.env.STUDIO_WATCH)
  watchFile(process.env.STUDIO_WATCH, { interval: 700 }, () => {
    event(
      "watch",
      "External intent changed",
      "Inspect the new draft before saving.",
    );
  });
