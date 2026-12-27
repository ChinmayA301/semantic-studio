import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
const db = new DatabaseSync("org.sqlite", { readOnly: true });
const { snapshot } = db
  .prepare("SELECT snapshot FROM repo_runs ORDER BY rowid DESC LIMIT 1")
  .get();
const r = JSON.parse(snapshot);
const patch = Object.values(r.patches).join("");
const digest = createHash("sha256").update(patch).digest("hex");
if (!r.review?.pass || r.review.digest !== digest)
  throw Error("No reviewed patch");
const cwd = "../viz-preview";
if (existsSync(cwd)) throw Error("Preview already exists");
execFileSync("git", ["clone", "--no-hardlinks", "../viz-dev", cwd]);
const git = (...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
if (git("rev-parse", "HEAD") !== r.head) throw Error("Wrong preview base");
git("switch", "-c", "codex/verify-" + digest.slice(0, 10));
git(
  "remote",
  "set-url",
  "origin",
  "https://github.com/ChinmayA301/viz-dev.git",
);
execFileSync("git", ["apply", "--check", "-"], { cwd, input: patch });
execFileSync("git", ["apply", "-"], { cwd, input: patch });
for (const [path, text] of Object.entries(r.files)) {
  if (readFileSync(cwd + "/" + path, "utf8") !== text)
    throw Error("Unexpected file contents");
}
writeFileSync("../../outputs/visual-os-review.patch", patch);
writeFileSync("../preview-revision.json", JSON.stringify({ id: r.id, digest }));
console.log(git("diff", "--stat"));
