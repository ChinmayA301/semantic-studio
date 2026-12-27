import { createHash } from "node:crypto";
import { assess, validateContract } from "../public/assurance.js";

const fingerprint = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const requireThat = (ok, reason) => {
  if (!ok) throw Error(reason);
};
const scope = (run) =>
  fingerprint([
    run.id,
    run.repoId,
    run.head,
    run.policyId,
    run.intent,
    run.contract,
    run.graph.probe,
  ]);

// Only a separate reviewer seat can promote a pending immutable snapshot.
// This is a local team workflow, not proof of independent human identity.
export function proposeProtection(
  run,
  actor,
  d,
  browser = run.protection?.approved?.browser || [],
) {
  const { approved, pending } = run.protection || {};
  requireThat(actor.role === "owner", "Only the host can submit a contract.");
  requireThat(
    d.previous === (approved?.digest ?? null) &&
      d.pending === (pending?.digest ?? null),
    "Contract changed. Refresh first.",
  );
  requireThat(
    typeof d.reason === "string" && d.reason.trim() && d.reason.length <= 500,
    "Explain the source and reason for this contract.",
  );
  requireThat(
    d.contract && Buffer.byteLength(JSON.stringify(d.contract)) < 48000,
    "Use a contract under 48 KB.",
  );
  validateContract(d.contract, run.graph);
  const body = {
    contract: structuredClone(d.contract),
    browser,
    reason: d.reason.trim(),
    author: actor.name,
    graph: run.graph.digest,
    version: run.graph.version,
    scope: scope(run),
    previous: approved?.digest ?? null,
    at: Date.now(),
  };
  return { ...body, digest: fingerprint(body) };
}
export function approveProtection(run, actor, digest) {
  const { approved, pending } = run.protection || {};
  requireThat(
    pending &&
      digest === pending.digest &&
      pending.scope === scope(run) &&
      pending.graph === run.graph.digest &&
      pending.version === run.graph.version &&
      pending.previous === (approved?.digest ?? null),
    "Stale proposal. Reopen the current contract.",
  );
  requireThat(
    actor.role === "reviewer" &&
      ![pending.author, run.actor, run.graph.actor].includes(actor.name),
    "A separate contract reviewer is required.",
  );
  validateContract(pending.contract, run.graph);
  // The contract is independent of implementation. A valid obligation can fail
  // today. Approval must never turn those failures green.
  return { ...pending, reviewer: actor.name, approvedAt: Date.now() };
}
export function protectionReport(run) {
  if (!run.graph) return { failures: [] };
  const { approved, pending } = run.protection || {};
  const failures = [];
  if (pending) failures.push("A proposed contract awaits a separate reviewer.");
  if (!approved) {
    if (!pending)
      failures.push("Submit a behavioral contract for independent approval.");
    return { failures };
  }
  if (scope(run) !== approved.scope)
    failures.push(
      "Intent, implementation contract or live probe changed. Request fresh contract approval.",
    );
  try {
    const report = assess(run.graph, approved.contract);
    return { ...report, failures: [...failures, ...report.failures] };
  } catch (e) {
    return {
      failures: [
        ...failures,
        "Approved contract no longer matches this graph. " + e.message,
      ],
    };
  }
}
