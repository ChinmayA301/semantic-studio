import { limits } from "./limits.mjs";
import { selection, modelLabel, catalog as modelCatalog } from "./models.mjs";
import { policy, initial, evaluate, checkPolicy } from "./pipeline.mjs";
import { agents } from "./agents.mjs";
import { validate, execute } from "./runtime.mjs";
import { randomUUID } from "node:crypto";
const encode = JSON.stringify;
const assert = (b, m) => {
  if (!b) throw Error(m);
};
export function organization({ db, commit, latest, version }, access) {
  const q = (s) => db.prepare(s);
  db.exec(`CREATE TABLE IF NOT EXISTS policies(id INTEGER PRIMARY KEY, rules TEXT);
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, stamp INTEGER,actor TEXT,stage TEXT,detail TEXT,usage TEXT,run TEXT);
 CREATE TABLE IF NOT EXISTS proposals(id INTEGER PRIMARY KEY,kind TEXT,author TEXT,policyId INTEGER,status TEXT,payload TEXT,reviewer TEXT);
 CREATE TABLE IF NOT EXISTS deliveries(id INTEGER PRIMARY KEY, destination TEXT, batch TEXT);
 CREATE TABLE IF NOT EXISTS appReviews(proposal INTEGER PRIMARY KEY,policyId INTEGER,run TEXT, result TEXT);
 CREATE TABLE IF NOT EXISTS artifacts(run TEXT PRIMARY KEY, payload TEXT);
 CREATE TABLE IF NOT EXISTS drafts(id INTEGER PRIMARY KEY, plan TEXT);`);
  q("INSERT OR IGNORE INTO policies VALUES(1,?)").run(encode(policy));
  q("INSERT OR IGNORE INTO drafts VALUES(1,?)").run(encode(initial));
  const current = () => {
    const s = q("SELECT * FROM policies ORDER BY id DESC LIMIT 1").get();
    return { rules: { ...policy, ...JSON.parse(s.rules) }, policyId: s.id };
  };
  const mapping = () => {
    const s = q("SELECT * FROM drafts ORDER BY id DESC LIMIT 1").get();
    return { plan: JSON.parse(s.plan), planId: s.id };
  };
  const log = (actor, stage, detail, usage = null, run = "") =>
    q(
      "INSERT INTO audit(stamp,actor,stage,detail,usage,run) VALUES(?,?,?,?,?,?)",
    ).run(
      Date.now(),
      actor.name,
      stage,
      String(detail).slice(0, 600),
      encode(usage ?? null),
      run,
    );
  const meter = () =>
    q(
      `SELECT COALESCE(sum(json_extract(usage,'$.input_tokens')),0) AS input,COALESCE(sum(json_extract(usage,'$.output_tokens')),0) AS output,COALESCE(sum(json_extract(usage,'$.cached_input_tokens')),0) AS cached FROM audit WHERE stamp>=?`,
    ).get(Math.floor(Date.now() / 86400000) * 86400000);
  const spending = limits(db, current, meter, log);
  function budget() {
    const { rules } = current(),
      used = meter();
    assert(rules.ai, "AI use is paused by organization policy.");
    assert(
      used.input + used.output < rules.maxTokens,
      "Daily AI admission limit reached.",
    );
  }
  function rowsFor(data) {
    if (!data.source) return data.rows;
    if (/^batch:\d+$/.test(data.source)) {
      const item = q("SELECT destination,batch FROM deliveries WHERE id=?").get(
        Number(data.source.slice(6)),
      );
      assert(item, "Unknown released batch.");
      assert(
        data.plan?.from === item.destination,
        "The source team must match the previous receiving team.",
      );
      return JSON.parse(item.batch);
    }
    const row = q("SELECT rows FROM projects WHERE id=?").get(data.source);
    assert(row, "Choose a valid app source.");
    return JSON.parse(row.rows);
  }
  function appChecks(data, rules) {
    const routes = validate(data.files);
    const head = version(latest(data.project));
    assert((head?.id || 0) === data.base, "Stale app revision.");
    const checks = [{ label: "Syntax and route contract", passed: true }];
    const before = head ? JSON.parse(head.files["api.json"]) : {};
    if (rules.protectApprovals) {
      for (const [route, action] of Object.entries({ ...before, ...routes })) {
        if (
          !/approve|accept|reject/i.test(
            action + " " + route + " " + (before[route] || ""),
          )
        )
          continue;
        const steps = [];
        const out = execute(
          data.files,
          route,
          "member",
          { id: "1" },
          () => [{ id: "1", status: "pending" }],
          () => {},
          steps,
        );
        checks.push({
          label: "Member blocked before storage · " + route,
          passed:
            !routes[route] ||
            (out.status === 403 && !steps.some((s) => s.layer === "SQLite")),
        });
      }
    }
    return checks;
  }
  function decide(id, actor, approve) {
    db.exec("BEGIN IMMEDIATE");
    try {
      release(id, actor, approve);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function reviewFor(id, policyId) {
    const r = q(
      "SELECT result FROM appReviews WHERE proposal=? AND policyId=?",
    ).get(id, policyId);
    return r ? JSON.parse(r.result) : null;
  }
  function release(id, actor, approve) {
    const item = q("SELECT * FROM proposals WHERE id=?").get(id);
    assert(item?.status === "pending", "Proposal closed or missing.");
    const { rules, policyId } = current();
    if (approve) {
      assert(
        policyId === item.policyId,
        "Policy changed. Resubmit for evaluation.",
      );
      assert(
        !rules.independent || item.author !== actor.name,
        "Another reviewer must sign off.",
      );
      const data = JSON.parse(item.payload);
      if (item.kind === "app") {
        assert(
          !rules.codeReview || reviewFor(id, policyId)?.pass === true,
          "A passing AI code review of this revision is required.",
        );
        assert(
          appChecks(data, rules).every((c) => c.passed),
          "App check failed.",
        );
        commit(data.project, data.files, data.label);
      } else {
        const evaluation = evaluate(data.plan, data.rows, rules);
        assert(evaluation.allowed, "Pipeline check failed.");
        q("INSERT INTO deliveries VALUES(?,?,?)").run(
          id,
          data.plan.to,
          encode(evaluation.output),
        );
      }
    }
    const status = approve ? "released" : "rejected";
    q("UPDATE proposals SET status=?,reviewer=? WHERE id=?").run(
      status,
      actor.name,
      id,
    );
    log(actor, approve ? "Released" : "Rejected", item.kind + " #" + id);
  }
  function submit(actor, kind, payload) {
    const { policyId, rules } = current();
    const passed = payload.checks.every((c) => c.passed);
    if (kind === "pipeline" && !passed) {
      delete payload.rows;
      delete payload.output;
    }
    const id = q(
      "INSERT INTO proposals(kind,author,policyId,status,payload) VALUES(?,?,?,?,?)",
    ).run(
      kind,
      actor.name,
      policyId,
      passed ? "pending" : "blocked",
      encode(payload),
    ).lastInsertRowid;
    log(
      actor,
      passed ? "Submitted" : "Blocked",
      kind +
        " #" +
        id +
        " · " +
        payload.checks
          .filter((c) => !c.passed)
          .map((c) => c.label)
          .join(", "),
    );
    if (passed && !rules.human && !rules.independent) decide(id, actor, true);
    return {
      id,
      status: q("SELECT status FROM proposals WHERE id=?").get(id).status,
    };
  }
  function stackSave(actor, data) {
    const checks = appChecks(data, current().rules);
    return submit(actor, "app", {
      ...data,
      checks,
      previous: version(latest(data.project))?.files,
    });
  }
  let working = false;
  async function action(actor, data) {
    const { rules, policyId } = current();
    const owner = actor.role === "owner";
    const editor = actor.role !== "reviewer";
    const op = data.op;
    if (op === "artifact") {
      const r = q("SELECT payload FROM artifacts WHERE run=?").get(data.run);
      return r
        ? JSON.parse(r.payload)
        : { message: "No completed review for this run." };
    }
    if (op === "state") {
      const proposals = q("SELECT * FROM proposals ORDER BY id DESC LIMIT 60")
        .all()
        .map(({ payload, ...r }) => {
          const { rows, ...safe } = JSON.parse(payload);
          return {
            ...r,
            ...safe,
            review: r.kind === "app" ? reviewFor(r.id, r.policyId) : null,
          };
        });
      return {
        models: owner ? modelCatalog() : undefined,
        actor,
        gate: access.gate,
        members: access.members(),
        ...current(),
        ...mapping(),
        working,
        proposals,
        usage: meter(),
        audit: q("SELECT * FROM audit ORDER BY id DESC LIMIT 100")
          .all()
          .map((r) => ({ ...r, usage: JSON.parse(r.usage) })),
        apps: q(
          "SELECT project,max(id) AS id,label FROM revisions GROUP BY project",
        ).all(),
        batches: q(
          "SELECT d.*, json_extract(p.payload,'$.source') AS source,json_extract(p.payload,'$.plan.from') AS sender,json_extract(p.payload,'$.plan.intent') AS intent,p.policyId,p.reviewer FROM deliveries d JOIN proposals p ON p.id=d.id ORDER BY d.id DESC LIMIT 30",
        )
          .all()
          .map((r) => ({ ...r, batch: JSON.parse(r.batch) })),
      };
    }
    if (op === "invite" || op === "revoke") {
      assert(owner, "Owner only.");
      if (op === "revoke") {
        access.revoke(data.name);
        log(actor, "Revoked", data.name);
        return {};
      }
      assert(["reviewer", "builder"].includes(data.role), "Invalid role.");
      const link = access.issue(data.name, data.role);
      log(actor, "Invited", data.name + " · " + data.role);
      return { link };
    }
    if (op === "decide") {
      assert(actor.role !== "builder", "Reviewer role required.");
      assert(typeof data.approve === "boolean", "Select an outcome.");
      decide(data.id, actor, data.approve);
      return {};
    }
    if (op === "policy") {
      assert(owner, "Owner only.");
      assert(data.policyId === policyId, "Stale policy. Reload first.");
      const next = checkPolicy(data.rules);
      const id = q("INSERT INTO policies(rules) VALUES(?)").run(
        encode(next),
      ).lastInsertRowid;
      log(
        actor,
        "Policy v" + id,
        Object.keys(next)
          .filter((k) => rules[k] !== next[k])
          .map((k) => k + " → " + next[k])
          .join(" · "),
      );
      return {};
    }
    if (op === "preview") {
      const ev = evaluate(data.plan, rowsFor(data), rules);
      return {
        ...ev,
        selected: ev.output.length,
        output: ev.allowed ? ev.output : [],
      };
    }
    assert(editor, "Builder role required.");
    assert(
      policyId === data.policyId,
      "Policy changed. Reload before editing.",
    );
    if (op === "plan" || op === "submit") {
      const rows = rowsFor(data);
      const ev = evaluate(data.plan, rows, rules);
      const saved = mapping();
      assert(
        saved.planId === data.planId,
        "Another teammate changed the mapping. Reload before editing.",
      );
      const definition = { ...data.plan, connection: data.source || "" };
      if (encode(saved.plan) !== encode(definition)) {
        const v = q("INSERT INTO drafts(plan) VALUES(?)").run(
          encode(definition),
        ).lastInsertRowid;
        log(actor, "Mapping v" + v, data.plan.intent);
      }
      if (op === "plan") return {};
      return submit(actor, "pipeline", {
        plan: data.plan,
        rows,
        source: data.source || "Inline records",
        ...ev,
      });
    }
    if (op === "ai") {
      assert(data.kind === "pipeline" || owner, "Owner only.");
      assert(!working, "Agent pair is busy.");
      assert(
        owner || data.llm === undefined,
        "Only the host can switch models.",
      );
      const llm = selection(data.llm);
      budget();
      const run = randomUUID();
      const step = (stage, detail, usage) =>
        log(actor, stage, detail, usage, run);
      working = true;
      try {
        let app;
        assert(
          ["code", "policy", "pipeline"].includes(data.kind),
          "Choose a task.",
        );
        if (data.kind === "code") {
          const item = q(
            "SELECT payload FROM proposals WHERE kind='app' AND id=?",
          ).get(data.id);
          assert(item, "No app revision found.");
          const { previous, files, checks } = JSON.parse(item.payload);
          app = {
            id: data.id,
            baseline: previous,
            proposal: files,
            checks,
            policy: rules,
          };
        }
        const charge = spending.reserve(actor, data, data.kind, llm);
        step("Model", modelLabel(llm));
        const result = await agents(
          {
            llm,
            prompt: data.prompt,
            plan: data.plan,
            rows: rowsFor(data),
            rules,
            kind: data.kind,
            app,
          },
          step,
          budget,
          charge,
        );
        q("INSERT INTO artifacts VALUES(?,?)").run(
          run,
          encode({
            kind: data.kind,
            policyId,
            request: data.prompt,
            baseline: app
              ? "See code change #" + app.id
              : data.kind === "policy"
                ? rules
                : data.plan,
            ...result,
          }),
        );
        assert(
          current().policyId === policyId,
          "Policy changed during generation. Retry.",
        );
        if (app) {
          assert(
            typeof result.review?.pass === "boolean",
            "Invalid review result.",
          );
          q("INSERT OR REPLACE INTO appReviews VALUES(?,?,?,?)").run(
            app.id,
            policyId,
            run,
            encode(result.review),
          );
        }
        return result;
      } catch (e) {
        step("Stopped", e.message);
        throw e;
      } finally {
        working = false;
      }
    }
    throw Error("Unknown team action.");
  }
  return {
    action,
    stackSave,
    budget,
    log,
    current,
    meter,
    spending,
    mappingVersion: () => mapping().planId,
  };
}
