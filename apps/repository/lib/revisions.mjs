// The private URL registry lives only for the lifetime of this observation.
// Never use a path from an RPC request, a saved run or a page-supplied redirect.
import { createHash } from "node:crypto";
const revision = (n) => Number.isSafeInteger(n) && n >= 0 && n < 10_000_000;
const id = (url) => createHash("sha256").update(url).digest("hex");
const allowed =
  /^(?:(?:intent|active|current|resource|document|entity|candidate|result|data|selected)_?)?(?:version|revision|rev)$/i;
export function revisionSources(origin, read) {
  const seen = new Map(),
    cache = new Map();

  const learned = new Map();
  // Passive mode uses only successful responses the app already received.
  // A peer response is evidence for a warning, never authority for a pass.
  function receipt(url, method, body) {
    if (
      !valid(url) ||
      !body ||
      !["PUT", "POST", "PATCH", "DELETE"].includes(method)
    )
      return;
    for (const link of learned.values()) {
      const get = seen.get("GET " + link.binding.source);
      const n = body[link.binding.field];
      if (
        get &&
        (url === get.url || url.startsWith(get.url + "/")) &&
        revision(n)
      )
        link.latest = n;
    }
  }
  function trace(pairs, frame, screen) {
    const key = (x) => [x.region, x.role, x.index, x.slot, x.family].join(":");
    const values = new Map(frame.map((x) => [key(x), x.value]));
    for (const pair of pairs) {
      const binding = suggest(pair, screen);
      if (!binding) continue;
      const [, a, b] = pair.id.split("|");
      if (!learned.has(a) && learned.size < 12)
        learned.set(a, {
          binding,
          screen,
          a,
          b,
          latest: pair.left,
          region: pair.region,
          from: pair.from,
          to: pair.to,
        });
    }
    const rows = [];
    for (const item of learned.values()) {
      if (item.screen !== screen) continue;
      const { binding, latest, region, from, to } = item;
      const selected = values.get(item.a),
        displayed = values.get(item.b);
      const response = seen.get(binding.method + " " + binding.result)?.fields[
        binding.output
      ];
      const state =
        selected === undefined
          ? "unobserved"
          : selected !== latest
            ? "stale"
            : displayed === undefined
              ? "waiting"
              : response !== latest || displayed !== latest
                ? "stale"
                : "aligned";
      rows.push({
        region,
        from,
        to,
        latest,
        selected,
        response,
        displayed,
        state,
        field: binding.field,
        output: binding.output,
      });
    }
    return rows;
  }
  function valid(raw) {
    const u = new URL(raw);
    return (
      u.origin === origin &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.pathname.length < 512
    );
  }
  function observe(url, method, path, body, screen) {
    if (!valid(url)) return;
    if (!body || Array.isArray(body) || typeof body !== "object") {
      seen.delete(method + " " + id(url));
      return;
    }
    receipt(url, method, body);
    if (method === "GET")
      for (const item of learned.values()) {
        if (
          item.binding.source === id(url) &&
          revision(body[item.binding.field])
        )
          item.latest = body[item.binding.field];
      }
    const fields = Object.keys(body)
      .slice(0, 60)
      .filter((k) => allowed.test(k) && revision(body[k]));
    const key = method + " " + id(url);
    if (!fields.length && !seen.has(key)) return;
    seen.delete(key);
    seen.set(key, {
      url,
      path,
      method,
      screen,
      at: Date.now(),

      fields: Object.fromEntries(fields.map((k) => [k, body[k]])),
    });
    if (seen.size > 80) seen.delete(seen.keys().next().value);
  }
  function suggest(pair, screen) {
    if (pair.family !== "revision" || pair.left !== pair.right) return;
    const matches = [];
    for (const get of seen.values()) {
      if (
        get.method !== "GET" ||
        get.screen !== screen ||
        Date.now() - get.at > 120000
      )
        continue;
      for (const [field, value] of Object.entries(get.fields)) {
        if (value !== pair.left) continue;
        for (const result of seen.values()) {
          if (
            result.screen !== screen ||
            !result.url.startsWith(get.url + "/") ||
            !["GET", "POST"].includes(result.method)
          )
            continue;
          for (const [output, n] of Object.entries(result.fields)) {
            if (n !== value) continue;
            matches.push({
              source: id(get.url),
              path: get.path,
              field,
              result: id(result.url),
              method: result.method,
              resultPath: result.path,
              output,
            });
          }
        }
      }
    }
    // A candidate/result version is stronger evidence than a second
    // unrelated GET carrying the document version. Never break ties by order.
    const specific = matches.filter((x) =>
      /^(candidate|result)/i.test(x.output),
    );
    const unique = specific.length ? specific : matches;
    if (unique.length === 1) return unique[0];
  }
  function dirty(url, method) {
    if (!valid(url) || ["GET", "HEAD", "OPTIONS"].includes(method)) return;
    for (const key of cache.keys()) {
      const get = seen.get("GET " + key);
      if (get && (url === get.url || url.startsWith(get.url + "/")))
        cache.delete(key);
    }
  }
  async function snapshot(binding, screen, force = false) {
    const get = seen.get("GET " + binding.source);
    if (!get || get.screen !== screen) return {};
    let entry = cache.get(binding.source);
    if (!entry || force || Date.now() - entry.at >= 2000) {
      entry = { at: Date.now(), promise: read(get.url).catch(() => null) };
      cache.set(binding.source, entry);
    }
    const data = await entry.promise;
    if (cache.get(binding.source) !== entry || Date.now() - entry.at > 3500)
      return {};
    const latest = data?.[binding.field];
    const res = seen.get(binding.method + " " + binding.result);
    const result =
      res?.screen === screen ? res.fields[binding.output] : undefined;
    return {
      latest: revision(latest) ? latest : undefined,
      result,
    };
  }
  return {
    observe,
    dirty,
    suggest,
    snapshot,
    receipt,
    trace,
    clear() {
      cache.clear();
      seen.clear();
      learned.clear();
    },
  };
}
