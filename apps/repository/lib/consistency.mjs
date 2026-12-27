import { impactPreview } from "../public/decision-model.js";
const model = (x) =>
  x?.provider && x?.model ? x.provider + " / " + x.model : "unrecorded";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const revision = (run) => ({
  policy: run.policyId,
  mapping: run.mappingVersion,
  graph: run.graph?.digest,
  approval: run.protection?.approved?.digest ?? null,
  head: run.head,
  models: Object.fromEntries([
    ...Object.entries(run.agents || {}).map(([k, v]) => [k, model(v.llm)]),
    ["Review", model(run.review?.llm)],
  ]),
});
export function consistency(run, current, prior) {
  const notes = [],
    agents = [],
    now = revision(run);
  if (now.policy !== current.policyId)
    notes.push(
      "Run policy " +
        now.policy +
        " differs from active organization policy " +
        current.policyId +
        ".",
    );
  if (now.mapping && current.mapping && now.mapping !== current.mapping)
    notes.push(
      "Team mapping changed from v" +
        now.mapping +
        " to v" +
        current.mapping +
        ". Check whether it affects this run.",
    );
  for (const [role, a] of Object.entries(run.agents || {})) {
    const event = run.events?.findLast(
      (e) => e.input?.role === role && e.role === "Studio → " + role,
    );
    const input = event?.input;
    agents.push({
      role,
      model: model(a.llm),
      graph: input?.decision?.version ?? a.graph,
      handed: !!input?.received,
    });
    if (!input) continue;
    if (
      input.decision?.digest !== now.graph ||
      input.intent !== run.intent ||
      input.contract !== run.contract
    )
      notes.push(role + " received an older decision or assignment contract.");
    if (!same(input.decision?.approved, run.protection?.approved?.contract))
      notes.push(role + " received different approved requirements.");
    if (input.received)
      for (const [path, patch] of Object.entries(input.received)) {
        if ((run.patches?.[path] || "") !== patch)
          notes.push(
            role +
              " received a peer patch that has since changed in " +
              path +
              ".",
          );
      }
  }
  let history = null;
  if (
    prior?.graph &&
    run.graph &&
    prior.id !== run.id &&
    prior.graph.app.title === run.graph.app.title
  ) {
    const was = revision(prior);
    const keys = ["policy", "mapping", "graph", "approval", "head"].filter(
      (k) => was[k] !== undefined && now[k] !== undefined && was[k] !== now[k],
    );
    const models = Object.keys(now.models)
      .filter(
        (k) =>
          was.models[k] &&
          ![was.models[k], now.models[k]].includes("unrecorded") &&
          was.models[k] !== now.models[k],
      )
      .map((k) => k + " from " + was.models[k] + " to " + now.models[k]);
    const impact = impactPreview(prior.graph, run.graph);
    history = {
      id: prior.id,
      at: prior.at,
      keys,
      models,
      checks: impact.total,
      added: impact.added,
      changes: impact.changes.map((c) => ({
        input: c.input,
        from: c.before.result ?? "unresolved",
        to: c.after.result ?? "unresolved",
        before: c.before.node,
        after: c.after.node,
        unpinned: c.unpinned,
      })),
    };
  }
  return { agents, notes, history };
}
