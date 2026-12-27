import { createHash } from "node:crypto";
import { codeRev } from "./decisions.mjs";
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function viewKey(url) {
  const u = new URL(url);
  return hash([u.origin, u.pathname, u.search, u.hash]);
}
export function browserProposal(run, d, info) {
  const current = run.protection?.approved?.browser || [];
  if (!d.browser) return current;
  const { node, id, screen } = d.browser;
  if (d.browser.remove === true) {
    if (!current.some((x) => x.key === id))
      throw Error("No such approved browser check.");
    return current.filter((x) => x.key !== id);
  }
  if (!run.graph.nodes.some((x) => x.id === node))
    throw Error("Choose a current decision.");
  const pair = info?.temporal?.relations.find((x) => x.id === id);
  if (
    !info?.active ||
    info.mode !== "local" ||
    !screen ||
    screen !== info.temporal?.screen ||
    !pair
  )
    throw Error("Reopen the current observed relationship.");
  const [, left, right] = pair.id.split("|");
  const key = hash([screen, node, left, right]);
  if (current.some((r) => r.key === key) || current.length >= 12)
    throw Error("Check already approved or browser limit reached.");
  return [
    ...current,
    {
      key,
      node,
      screen,
      left,
      right,
      from: pair.from,
      to: pair.to,
      region: pair.region,
      family: pair.family,
      graceMs: 850,
      ...(pair.authority ? { authority: pair.authority } : {}),
    },
  ];
}
export function keyFor(run) {
  return [
    run.id,
    run.graph?.version,
    run.protection?.approved?.digest,
    codeRev(run),
  ].join("|");
}
export function browserReport(run) {
  const approval = run.protection?.approved;
  const out = [];
  for (const rule of approval?.browser || []) {
    const row = run.browserEvidence?.[rule.key];
    const state =
      approval.graph !== run.graph.digest
        ? "reapprove"
        : row?.revision === keyFor(run)
          ? row.state
          : "untested";
    out.push({
      ...rule,
      state,
      seen: row?.revision === keyFor(run) ? row : null,
    });
  }
  return out;
}
export function failures(run) {
  return browserReport(run)
    .filter((x) => x.state !== "passed")
    .map(
      (x) =>
        x.node +
        " browser check · " +
        x.state +
        " · " +
        x.from +
        " / " +
        x.to +
        (x.state === "stale"
          ? " · Server revision " +
            x.seen.latest +
            " differs from this page or response. Refresh the page and rerun the action."
          : x.state === "unverified"
            ? " · Reopen the observed page and verify its server revision."
            : x.state === "failed"
              ? " · Correct the draft and repeat the transition."
              : x.state === "reapprove"
                ? " · Renew the contract for this graph."
                : " · Observe a matching result, then change the context and refresh."),
    );
}
export function recordBrowser(run, event) {
  if (
    event.revision !== keyFor(run) ||
    !run.protection?.approved?.browser?.some((r) => r.key === event.key)
  )
    return false;
  const old = run.browserEvidence?.[event.key];
  if (
    old?.revision === event.revision &&
    (old.state === "failed" ||
      (old.state === event.state &&
        ["left", "right", "latest", "result"].every(
          (k) => old[k] === event[k],
        )))
  )
    return false;
  (run.browserEvidence ??= {})[event.key] = event;
  if (event.state !== "passed") {
    run.review = null;
    run.liveFailure = (run.liveFailure || 0) + 1;
  }
  return true;
}
// A fresh baseline alone cannot satisfy a transition check. Evaluate the
// approved coordinates directly even if the page is mismatched on first load.
export function invalidateBrowser(run, publish = recordBrowser) {
  if (!run || run.status === "applied") return;
  for (const rule of browserReport(run)) {
    if (rule.state === "passed")
      publish(run, {
        revision: keyFor(run),
        key: rule.key,
        node: rule.node,
        at: Date.now(),
        state: "unverified",
      });
  }
}
export function browserMonitor(publish) {
  let sessions = new Map(),
    prior,
    last;
  return function sample(
    run,
    screen,
    frame,
    now = Date.now(),
    sources = new Map(),
  ) {
    const approval = run.protection?.approved;
    if (!approval?.browser?.length) return;
    const revision = keyFor(run),
      bucket = revision + "|" + screen;
    if (
      !Array.isArray(frame) ||
      prior !== bucket ||
      now - last > 1800 ||
      now < last
    ) {
      sessions.clear();
      invalidateBrowser(run, publish);
    }
    prior = bucket;
    last = now;
    if (!Array.isArray(frame) || approval.graph !== run.graph.digest) return;
    const values = new Map(
      frame.map((x) => [
        [x.region, x.role, x.index, x.slot, x.family].join(":"),
        x.value,
      ]),
    );
    for (const r of approval.browser) {
      if (screen !== r.screen) continue;
      const a = values.get(r.left),
        b = values.get(r.right);
      let s = sessions.get(r.key);
      if (!s) {
        s = {};
        sessions.set(r.key, s);
      }
      const source = sources.get(r.key);
      const { latest, result } = source || {};
      const send = (state) => {
        const signature = JSON.stringify([state, a, b, latest, result]);
        if (s.signature === signature) return;
        s.signature = signature;
        s.state = state;
        publish(run, {
          revision,
          key: r.key,
          node: r.node,
          at: now,
          state,
          baseline: s.base,
          left: a,
          right: b,
          latest,
          result,
        });
      };
      if (r.authority) {
        if (!Number.isSafeInteger(latest)) {
          s.same = s.diff = undefined;
          send("unverified");
          continue;
        }
        if (s.latest !== latest) {
          if (
            s.latest !== undefined ||
            run.browserEvidence?.[r.key]?.state === "passed"
          ) {
            send("refreshing");
          }
          s.latest = latest;
          s.same = undefined;
        }
        // An old page can be internally consistent, even with no table at all.
        if (
          Number.isSafeInteger(a) &&
          a !== latest &&
          (!Number.isSafeInteger(b) || a === b)
        ) {
          s.same = s.diff = undefined;
          send("stale");
          continue;
        }
        if (a === b && a === latest && result !== latest) {
          s.same = s.diff = undefined;
          send(Number.isSafeInteger(result) ? "stale" : "waiting");
          continue;
        }
      }
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
        s.same = s.diff = undefined;
        if (r.authority || s.state === "passed" || s.base !== undefined)
          send("waiting");
        continue;
      }
      if (a !== b) {
        s.same = undefined;
        s.diff ??= now;
        send(now - s.diff >= r.graceMs ? "failed" : "refreshing");
        continue;
      }
      s.diff = undefined;
      if (s.value !== a || s.same === undefined) {
        if (s.state === "passed" && s.value !== a) send("refreshing");
        s.same = now;
        s.value = a;
      }
      if (now - s.same < 350) continue;
      if (s.base === undefined) {
        s.base = a;
        send("baseline");
      } else if (a !== s.base || s.passed) {
        s.passed = true;
        send("passed");
      } else send("baseline");
    }
  };
}
