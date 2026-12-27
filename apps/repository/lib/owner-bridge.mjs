import { createServer } from "node:net";
import { dirname } from "node:path";
import { lstatSync, unlinkSync } from "node:fs";

function requireMatch(ok) {
  if (!ok) throw Error("Private local socket required.");
}

const identifier = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function checkoutForGithub(db, github) {
  if (
    typeof github !== "string" ||
    !/^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(
      github,
    )
  )
    return null;
  const match = db
    .prepare(
      "SELECT id FROM repo_sources WHERE github = ? COLLATE NOCASE ORDER BY rowid DESC LIMIT 1",
    )
    .get(github);
  return match && identifier.test(match.id) ? match.id : null;
}

export function listen(path, db, gate) {
  const s = lstatSync(dirname(path));
  requireMatch(
    s.isDirectory() && s.uid === process.getuid() && (s.mode & 0o077) === 0,
  );
  const old = lstatSync(path, { throwIfNoEntry: false });
  if (old) {
    requireMatch(old.isSocket() && old.uid === process.getuid());
    unlinkSync(path);
  }
  let busy = false;
  const server = createServer((socket) => {
    socket.setTimeout(5000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    let buf = "",
      done = false;
    socket.setEncoding("utf8");
    socket.on("data", async (data) => {
      if (done) return;
      buf += data;
      if (buf.length > 32000) return socket.destroy();
      if (!buf.includes("\n")) return;
      done = true;
      const reply = (v) => socket.end(JSON.stringify(v) + "\n");
      if (busy) return reply({ error: "busy" });
      busy = true;
      try {
        const m = JSON.parse(buf);
        if (m.op === "open")
          return reply({ url: gate.issue("owner", "owner") });
        if (m.op === "health") return reply({ ready: true });
        if (m.op === "repoForGithub") return reply({ repo: checkoutForGithub(db, m.github) });
        if (m.op === "recentRepo") {
          const latest = db.prepare(`
            SELECT s.id AS repo FROM repo_runs r
            JOIN repo_sources s ON s.id = json_extract(r.snapshot, '$.repoId')
            ORDER BY r.rowid DESC LIMIT 1
          `).get();
          return reply({ repo: latest?.repo || null });
        }
        return reply({ error: "unsupported_operation" });
      } catch {
        reply({ error: "studio_unavailable" });
      } finally {
        busy = false;
      }
    });
  });
  server.listen(path);
  return server;
}
