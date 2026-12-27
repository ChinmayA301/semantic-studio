// Runs inside the trusted local application's top frame. Return only small,
// typed counters and structural coordinates, never HTML, labels or form values.
export function readSignals(origin) {
  if (location.origin !== origin || document.visibilityState === "hidden")
    return null;
  const root = "section,article,form,dialog,[role=region],[role=group],main";
  const sections = new Map(
    Array.from(document.querySelectorAll(root))
      .slice(0, 250)
      .map((el, i) => [el, i + 1]),
  );
  const nodes = document.querySelectorAll(
    "button,[role=button],[aria-current],h1,h2,h3,h4,summary,legend,caption,th,[role=columnheader],output,[role=status],dd,[aria-live],time,[data-version],[data-revision]",
  );
  const signals = [],
    counts = new Map();
  for (
    let i = 0;
    i < Math.min(nodes.length, 700) && signals.length < 120;
    i++
  ) {
    const el = nodes[i];
    if (
      el.closest(
        "input,textarea,[contenteditable],[hidden],[aria-hidden=true],script,style",
      )
    )
      continue;
    const parent = el.closest(root);
    const region = parent ? sections.get(parent) : 0;
    if (region === undefined) continue;
    const role = el.matches("button,[role=button]")
      ? "action"
      : el.matches("[aria-current],h1,h2,h3,h4,summary,legend")
        ? "context"
        : el.matches("th,[role=columnheader]")
          ? "column"
          : "output";
    const id = region + ":" + role;
    const index = 1 + (counts.get(id) || 0);
    counts.set(id, index);
    if (
      !el.getClientRects().length ||
      getComputedStyle(el).visibility !== "visible"
    )
      continue;
    const raw = el.hasAttribute("data-version")
      ? "version " + el.getAttribute("data-version")
      : el.hasAttribute("data-revision")
        ? "revision " + el.getAttribute("data-revision")
        : el.innerText;
    if (!raw || raw.length > 220) continue;
    const re =
      /\b(version|revision|rev|v|generation|build|epoch|page|step|snapshot|release)\s*[#.:=-]?\s*(\d{1,7})(?![\w.]|,\d)/gi;
    let n = 0;
    for (const m of raw.matchAll(re)) {
      const k = m[1].toLowerCase();
      const family = ["v", "version", "rev", "revision"].includes(k)
        ? "revision"
        : k;
      signals.push({
        region,
        role,
        index,
        slot: ++n,
        family,
        value: Number(m[2]),
      });
      if (n >= 5) break;
    }
  }
  return signals;
}

const valid = (x) =>
  x &&
  ["action", "context", "column", "output"].includes(x.role) &&
  [
    "revision",
    "generation",
    "build",
    "epoch",
    "page",
    "step",
    "snapshot",
    "release",
  ].includes(x.family) &&
  [x.region, x.index, x.slot, x.value].every(
    (n) => Number.isSafeInteger(n) && n >= 0 && n < 10000000,
  );
const address = (x) => [x.region, x.role, x.index, x.slot, x.family].join(":");
const label = (x) =>
  x.role + " " + x.index + (x.slot > 1 ? " (marker " + x.slot + ")" : "");
const driver = (x) => x.role === "action" || x.role === "context";
const fieldFamily = (key) => {
  const kind = key
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split("_")
    .at(-1);
  return ["version", "rev"].includes(kind) ? "revision" : kind;
};

// Learn only after equality has been stable. A missing output or navigation
// retires the pair instead of inventing a mismatch. Inferences never authorize
// edits and never silently create contract obligations.
export function timeline({
  settleMs = 350,
  graceMs = 850,
  onChange = () => {},
} = {}) {
  const pairs = new Map(),
    events = [],
    responses = [];
  let lastFrame,
    generation = 0;
  function response(item, body) {
    if (
      item.to !== "App" ||
      item.status < 200 ||
      item.status >= 300 ||
      !body ||
      Array.isArray(body) ||
      typeof body !== "object"
    )
      return;
    for (const key of Object.keys(body).slice(0, 60)) {
      if (
        !/^[a-zA-Z_]\w{0,40}$/.test(key) ||
        /auth|secret|token|pass|cookie|key|private/i.test(key)
      )
        continue;
      const family = fieldFamily(key),
        value = body[key];
      if (
        ![
          "revision",
          "generation",
          "build",
          "epoch",
          "page",
          "step",
          "snapshot",
          "release",
        ].includes(family) ||
        !Number.isSafeInteger(value) ||
        value < 0 ||
        value > 9999999
      )
        continue;
      responses.unshift({
        key,
        family,
        value,
        path: item.path,
        at: Date.now(),
      });
    }
    responses.length = Math.min(64, responses.length);
  }
  function hints(family, value, now) {
    return [
      ...new Set(
        responses
          .filter(
            (x) =>
              x.family === family && x.value === value && now - x.at <= 12000,
          )
          .map((x) => x.path + " · " + x.key),
      ),
    ].slice(0, 4);
  }
  function describe(p) {
    return {
      id: p.id,
      region: p.a.region,
      family: p.a.family,
      from: label(p.a),
      to: label(p.b),
      aligned: p.aligned,
      left: p.left,
      right: p.right,
      since: p.since,
      state: p.state,
      source: p.source,
      latest: p.latest,
    };
  }
  function record(p, state, at) {
    p.state = state;
    const event = { ...describe(p), at };
    events.unshift(event);
    events.length = Math.min(48, events.length);
    onChange(event);
  }
  function retire(key, p, now) {
    pairs.delete(key);
    if (p.state === "stale") record(p, "ended", now);
  }
  function reset(now = Date.now()) {
    for (const [key, p] of pairs) retire(key, p, now);
    responses.length = 0;
    lastFrame = undefined;
    generation++;
  }
  function sample(frame, now = Date.now()) {
    if (
      !Array.isArray(frame) ||
      (lastFrame != null && (now - lastFrame > 1800 || now < lastFrame))
    )
      reset(now);
    if (!Array.isArray(frame)) return;
    lastFrame = now;
    const values = new Map(
      frame
        .slice(0, 120)
        .filter(valid)
        .map((x) => [address(x), x]),
    );
    for (const [id, p] of pairs) {
      const a = values.get(address(p.a)),
        b = values.get(address(p.b));
      // During a refresh an action often switches to a short loading label.
      // Keep a confirmed warning briefly if the old output is still present.
      if (!a && b && p.state === "stale" && p.right === b.value) {
        p.absent ??= now;
        if (now - p.absent < 1400) continue;
      }
      p.absent = undefined;
      if (!a || !b) {
        retire(id, p, now);
        continue;
      }
      const changed = p.left !== a.value || p.right !== b.value;
      p.left = a.value;
      p.right = b.value;
      if (p.left === p.right) {
        if (changed) {
          p.since = now;
          p.latest = hints(a.family, a.value, now);
        }
        if (p.state === "stale") record(p, "recovered", now);
        if (p.state === "learning" && changed) p.start = now;
        if (p.state === "learning" && now - p.start >= settleMs) {
          p.source = hints(a.family, a.value, now);
          record(p, "aligned", now);
        }
        p.aligned = p.left;
        p.diverged = null;
      } else if (p.state === "learning") {
        pairs.delete(id);
      } else {
        if (changed || p.diverged === null) {
          p.diverged = now;
          p.since = now;
          p.latest = hints(
            a.family,
            p.left === p.aligned ? p.right : p.left,
            now,
          );
        }
        if (p.state !== "stale" && now - p.diverged >= graceMs)
          record(p, "stale", now);
      }
    }
    // Candidate pairs come from value agreement in the same UI region.
    const active = [...values.values()].filter(driver);
    const results = [...values.values()].filter((x) => !driver(x));
    for (const a of active)
      for (const b of results) {
        if (pairs.size >= 48) return;
        if (
          a.region !== b.region ||
          a.family !== b.family ||
          a.value !== b.value
        )
          continue;
        const compatible = (x) =>
          x.region === a.region && x.family === a.family && x.value === a.value;
        if (
          results.filter(compatible).length !== 1 ||
          active.filter(compatible).length !== 1
        )
          continue;
        const id = generation + "|" + address(a) + "|" + address(b);
        if (!pairs.has(id))
          pairs.set(id, {
            id,
            a,
            b,
            left: a.value,
            right: b.value,
            aligned: a.value,
            start: now,
            since: now,
            state: "learning",
            diverged: null,
            source: [],
            latest: [],
          });
      }
  }
  function state() {
    return {
      relations: [...pairs.values()]
        .filter((p) => p.state !== "learning")
        .map(describe),
      events: events.slice(),
      settleMs,
      graceMs,
    };
  }
  return { sample, response, state, reset };
}
