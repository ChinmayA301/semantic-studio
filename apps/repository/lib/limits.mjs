import { randomUUID } from "node:crypto";
import { route } from "./routing.mjs";

const defaults = {
  paused: false,
  ownerOnly: true,
  daily: 200000,
  launches: 8,
  reserve: 40000,
  compact: true,
  maxOutput: 8192,
  requireCap: false,
};
const counts = new Map(
  Object.entries({
    start: 2,
    launch: 2,
    retry: 1,
    review: 1,
    proposeGraph: 1,
    build: 1,
    pipeline: 2,
    policy: 2,
    code: 1,
  }),
);
const day = () => Math.floor(Date.now() / 86400000) * 86400000;
function validate(p) {
  p = {
    ...p,
    maxOutput: p?.maxOutput ?? defaults.maxOutput,
    requireCap: p?.requireCap ?? false,
  };
  if (
    !p ||
    typeof p.requireCap !== "boolean" ||
    !Number.isSafeInteger(p.maxOutput) ||
    p.maxOutput < 64 ||
    p.maxOutput > 8192 ||
    typeof p.paused !== "boolean" ||
    typeof p.ownerOnly !== "boolean" ||
    typeof p.compact !== "boolean" ||
    ![p.daily, p.launches, p.reserve].every(Number.isSafeInteger) ||
    p.daily < 0 ||
    p.daily > 100000000 ||
    p.launches < 0 ||
    p.launches > 1000 ||
    p.reserve < 1000 ||
    p.reserve > 10000000
  )
    throw Error(
      "Use whole numbers. Choose 0–1000 starts and a reserve of at least 1,000 tokens. Output must be between 64 and 8,192.",
    );
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, p[k]]));
}
// Each ticket is bound to an authenticated session, action, model and limits.
// Reservations survive restarts. No usage report keeps the full reservation.
export function limits(db, current, meter, log) {
  db.exec(`CREATE TABLE IF NOT EXISTS spending_control(id INTEGER PRIMARY KEY, config TEXT);
 CREATE TABLE IF NOT EXISTS model_starts(id TEXT PRIMARY KEY, stamp INTEGER, task TEXT, provider TEXT, model TEXT, held INTEGER, tokens INTEGER);`);
  const tickets = new Map(),
    q = (s) => db.prepare(s);
  const config = () =>
    validate(
      JSON.parse(
        q("SELECT config FROM spending_control WHERE id=1").get()?.config ||
          JSON.stringify(defaults),
      ),
    );
  function status() {
    const { rules, policyId } = current(),
      settings = config(),
      usage = meter();
    const since = day();
    const rows = q(
      "SELECT provider,model,count(*) AS starts,sum(held) AS held,sum(coalesce(tokens,0)) AS reported FROM model_starts WHERE stamp>=? GROUP BY provider,model",
    ).all(since);
    const pending = q(
      "SELECT count(*) AS n,coalesce(sum(held),0) AS held FROM model_starts WHERE stamp>=? AND tokens IS NULL",
    ).get(since);
    const recorded = q(
      "SELECT count(*) AS n FROM audit WHERE stamp>=? AND json_type(usage)='object' AND coalesce(json_extract(usage,'$.input_tokens'),0)+coalesce(json_extract(usage,'$.output_tokens'),0)>0",
    ).get(since).n;
    const starts = recorded + pending.n,
      cap = Math.min(settings.daily, rules.maxTokens);
    return {
      settings,
      policyId,
      usage,
      rows,
      starts,
      held: pending.held,
      cap,
      ai: rules.ai,
      remaining: Math.max(0, cap - usage.input - usage.output - pending.held),
      reset: since + 86400000,
    };
  }
  function estimate(settings, task, plan) {
    return plan.map(({ provider, model }) => {
      const cli = ["codex", "claude"].includes(provider);
      if (cli && settings.requireCap)
        throw Error(
          "Output caps required. Choose an API provider or local Ollama.",
        );
      // Recent peak per worker, including cached input. A CLI build carries
      // substantially more context than a single structured replacement.
      const peak =
        q(
          "SELECT max(tokens) AS peak FROM (SELECT tokens FROM model_starts WHERE provider=? AND model=? AND task=? AND tokens>0 ORDER BY stamp DESC LIMIT 12)",
        ).get(provider, model, task).peak || 0;
      const startup =
        provider === "codex"
          ? task === "build"
            ? 56000
            : 40000
          : provider === "claude"
            ? 24000
            : 0;
      return Math.max(settings.reserve, startup, Math.ceil(peak * 1.2));
    });
  }
  function check(s, actor, task, n, tokens = 0) {
    if (
      actor.role !== "owner" &&
      (actor.role !== "builder" || s.settings.ownerOnly || task !== "pipeline")
    )
      throw Error("Only the host can start model work under these limits.");
    if (!s.ai || s.settings.paused)
      throw Error("New model work is paused. Local checks remain available.");
    if (s.starts + n > s.settings.launches)
      throw Error("Daily model start limit reached. Check AI budget.");
    if (tokens > s.remaining)
      throw Error(
        "Insufficient unreserved tokens. Check AI budget or reduce the number of workers.",
      );
  }
  function action(actor, d) {
    if (d.op === "save") {
      if (actor.role !== "owner") throw Error("Host only.");
      const settings = validate(d.settings);
      q("INSERT OR REPLACE INTO spending_control VALUES(1,?)").run(
        JSON.stringify(settings),
      );
      tickets.clear();
      log(
        actor,
        "AI budget",
        "Updated workspace controls " + JSON.stringify(settings),
      );
      return status();
    }
    const s = status();
    if (d.op === "status" && actor.role === "owner") return s;
    const n = counts.get(d.task);
    if (!n || d.op !== "quote") throw Error("Unknown budget action.");
    if (actor.role !== "owner" && d.llm !== undefined)
      throw Error("Host only.");
    const plan = route(d.task, d.llm, n),
      llm = plan[0];
    const estimates = estimate(s.settings, d.task, plan),
      total = estimates.reduce((a, b) => a + b, 0);
    check(s, actor, d.task, n, total);
    for (const [id, t] of tickets)
      if (t.until <= Date.now()) tickets.delete(id);
    if (tickets.size >= 128)
      throw Error("Close pending requests and retry in a minute.");
    const ticket = randomUUID();
    tickets.set(ticket, {
      actor,
      estimates,
      plan,
      task: d.task,
      ...llm,
      until: Math.min(Date.now() + 60000, s.reset),
      policy: s.policyId,
    });
    return {
      ticket,
      plan,
      n,
      llm,
      remaining: s.remaining,
      held: s.held,
      reserve: total,
      estimates,
      maxOutput: s.settings.maxOutput,
      starts: s.starts,
      launches: s.settings.launches,
      compact: s.settings.compact,
    };
  }
  function reserve(actor, d, task, llm) {
    const t = tickets.get(d.ticket);
    if (
      !t ||
      t.actor !== actor ||
      t.task !== task ||
      t.model !== llm.model ||
      t.provider !== llm.provider ||
      t.until <= Date.now()
    )
      throw Error("Confirm this model action again.");
    tickets.delete(d.ticket);
    const n = counts.get(task),
      ids = Array.from({ length: n }, () => randomUUID());
    db.exec("BEGIN IMMEDIATE");
    let s;
    try {
      s = status();
      if (t.policy !== s.policyId)
        throw Error("Policy changed. Confirm again.");
      const latest = estimate(s.settings, task, t.plan);
      if (latest.some((v, i) => v > t.estimates[i]))
        throw Error("Estimate increased. Confirm the updated budget.");
      check(
        s,
        actor,
        task,
        n,
        t.estimates.reduce((a, b) => a + b, 0),
      );
      for (const [slot, id] of ids.entries())
        q("INSERT INTO model_starts VALUES(?,?,?,?,?,?,NULL)").run(
          id,
          Date.now(),
          task,
          t.plan[slot].provider,
          t.plan[slot].model,
          t.estimates[slot],
        );
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return {
      compact: s.settings.compact,
      plan: t.plan,
      execution(slot) {
        const hold = t.estimates[slot];
        return (text) => {
          // Preflight the actual serialized prompt before starting a worker.
          // Bytes are a conservative input allowance, not a provider tokenizer.
          const provider = t.plan[slot].provider;
          const overhead =
            provider === "codex"
              ? task === "build"
                ? 44000
                : 16000
              : provider === "claude"
                ? 12000
                : 512;
          const available = hold - overhead - Buffer.byteLength(text);
          if (available < 64) {
            q("DELETE FROM model_starts WHERE id=? AND tokens IS NULL").run(
              ids[slot],
            );
            throw Error(
              "Prompt exceeds its reservation. Narrow the decision context or increase the minimum reserve.",
            );
          }
          return {
            output: Math.min(available, s.settings.maxOutput),
            total: hold,
          };
        };
      },
      checkNext() {
        const x = status();
        if (x.policyId !== s.policyId || x.reset !== s.reset)
          throw Error("Policy or UTC day changed. Start a new request.");
        check(x, actor, task, 0);
        if (x.usage.input + x.usage.output + x.held > x.cap)
          throw Error("No room left for evaluation.");
        if (
          q("SELECT tokens FROM model_starts WHERE id=?").get(ids[0])?.tokens ==
          null
        )
          throw Error("Usage unreported. Evaluation paused.");
      },
      unused(i) {
        q("DELETE FROM model_starts WHERE id=? AND tokens IS NULL").run(ids[i]);
      },
      reported(i, u) {
        const count = u?.input_tokens + u?.output_tokens;
        if (Number.isSafeInteger(count) && count > 0)
          q(
            "UPDATE model_starts SET held=0,tokens=coalesce(tokens,0)+? WHERE id=?",
          ).run(count, ids[i]);
      },
    };
  }
  return { action, reserve, status };
}
