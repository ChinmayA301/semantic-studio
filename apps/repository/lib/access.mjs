import { randomBytes, createHash } from "node:crypto";
const random = () => randomBytes(32).toString("base64url");
const hash = (s) => createHash("sha256").update(s).digest("base64url");
const cookie = (req, key) =>
  req.headers.cookie
    ?.split("; ")
    .find((c) => c.startsWith(key + "="))
    ?.slice(key.length + 1);
export async function githubIdentity(token, org, team, request = fetch) {
  async function get(path) {
    const r = await request("https://api.github.com" + path, {
      headers: {
        authorization: "Bearer " + token,
        accept: "application/vnd.github+json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) throw Error("GitHub membership could not be confirmed.");
    return r.json();
  }
  const user = await get("/user");
  const o = encodeURIComponent(org);
  if (
    !user.id ||
    !user.login ||
    (await get("/user/memberships/orgs/" + o)).state !== "active"
  )
    throw Error("Active organization membership required.");
  if (
    team &&
    (
      await get(
        "/orgs/" +
          o +
          "/teams/" +
          encodeURIComponent(team) +
          "/memberships/" +
          encodeURIComponent(user.login),
      )
    ).state !== "active"
  )
    throw Error("Active team membership required.");
  return user;
}
export function access(port) {
  const invites = new Map(),
    sessions = new Map(),
    states = new Map();
  const origin = "http://127.0.0.1:" + port;
  const {
    SS_GH_ID: id,
    SS_GH_SECRET: secret,
    SS_GH_ORG: org,
    SS_GH_TEAM: team,
  } = process.env;
  if ([id, secret, org, team].some(Boolean) && !(id && secret && org))
    throw Error(
      "Incomplete GitHub configuration. Set SS_GH_ID, SS_GH_SECRET and SS_GH_ORG.",
    );
  const callback = origin + "/github/callback";
  const gate = org ? org + (team ? "/" + team : "") : "";
  function issue(name, role) {
    if (
      typeof name !== "string" ||
      !/^[a-z0-9][a-z0-9-]{0,38}$/i.test(name) ||
      !["builder", "reviewer", "owner"].includes(role)
    )
      throw Error("Use a GitHub login and a valid role.");
    name = name.toLowerCase();
    if (role !== "owner" && name === "owner") throw Error("Reserved name.");
    const token = random();
    invites.set(hash(token), { name, role, expires: Date.now() + 1800000 });
    return origin + "/join#" + token;
  }
  const owner = issue("owner", "owner");
  function who(req) {
    const session = sessions.get(hash(cookie(req, "ss_team") || ""));
    return session?.expires > Date.now() ? session : null;
  }
  function session(res, key, identity) {
    const invitation = invites.get(key);
    if (!invitation || invitation.expires <= Date.now())
      throw Error("Invitation invalid or expired.");
    if (identity && invitation.name !== identity.login.toLowerCase())
      throw Error("Sign in with the invited account.");
    if (
      identity &&
      [...sessions.values()].some(
        (s) => s.githubId === identity.id && s.expires > Date.now(),
      )
    )
      throw Error(
        "This GitHub identity is already active. Revoke its old seat first.",
      );
    invites.delete(key);
    const sid = random();
    const actor = {
      name: invitation.name,
      role: invitation.role,
      githubId: identity?.id,
      expires: Date.now() + 8 * 3600000,
    };
    sessions.set(hash(sid), actor);
    res.setHeader(
      "Set-Cookie",
      "ss_team=" + sid + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800",
    );
    return actor;
  }
  async function handle(req, res, url, body, json) {
    const path = url.pathname;
    if (req.method === "POST" && path === "/join") {
      const { token } = await body(req);
      const key = hash(String(token)),
        invite = invites.get(key);
      if (!invite || invite.expires <= Date.now())
        return json(res, 403, { error: "Expired or used invitation." });
      if (!gate || invite.role === "owner") {
        session(res, key);
        return json(res, 200, { next: "/" });
      }
      const state = random(),
        verifier = random(),
        binding = random();
      states.set(state, {
        key,
        verifier,
        binding,
        expires: Date.now() + 600000,
      });
      res.setHeader(
        "Set-Cookie",
        "ss_flow=" +
          binding +
          "; HttpOnly; SameSite=Lax; Path=/github; Max-Age=600",
      );
      const q = new URLSearchParams({
        client_id: id,
        redirect_uri: callback,
        scope: "read:org",
        state,
        code_challenge: hash(verifier),
        code_challenge_method: "S256",
      });
      return json(res, 200, {
        next: "https://github.com/login/oauth/authorize?" + q,
      });
    }
    if (path === "/github/callback" && req.method === "GET") {
      const state = url.searchParams.get("state"),
        flow = states.get(state);
      if (
        !flow ||
        flow.binding !== cookie(req, "ss_flow") ||
        flow.expires <= Date.now()
      )
        throw Error("Restart sign-in from the invitation.");
      states.delete(state);
      const r = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { accept: "application/json" },
        body: new URLSearchParams({
          client_id: id,
          client_secret: secret,
          redirect_uri: callback,
          code: url.searchParams.get("code"),
          code_verifier: flow.verifier,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      const t = await r.json();
      if (!r.ok || !t.access_token) throw Error("GitHub rejected sign-in.");
      session(res, flow.key, await githubIdentity(t.access_token, org, team));
      res.writeHead(200, {
        "content-type": "text/html",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      });
      return res.end('<a href="/">Open Semantic Studio</a>');
    }
    if (req.method === "POST" && path === "/logout") {
      sessions.delete(hash(cookie(req, "ss_team") || ""));
      return json(res, 200, {});
    }
  }
  return {
    owner,
    gate,
    issue,
    handle,
    who,
    members: () => [...sessions.values()].filter((s) => s.expires > Date.now()),
    revoke: (name) => {
      if (name === "owner") throw Error("Cannot remove the owner.");
      for (const list of [sessions, invites])
        for (const [k, v] of list) if (v.name === name) list.delete(k);
    },
  };
}
