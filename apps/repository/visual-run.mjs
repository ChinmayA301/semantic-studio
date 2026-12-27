import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const db = new DatabaseSync("org.sqlite", { readOnly: true });
const pin = JSON.parse(readFileSync("../preview-revision.json"));
const run = JSON.parse(
  db.prepare("SELECT snapshot FROM repo_runs WHERE id=?").get(pin.id).snapshot,
);
if (pin.digest !== run.review?.digest || !run.review.pass)
  throw Error("Preview no longer matches the reviewed run.");
const cwd = "../viz-preview";
if (
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim() !== run.head
)
  throw Error("Changed preview base.");
for (const [path, text] of Object.entries(run.files)) {
  if (readFileSync(cwd + "/" + path, "utf8") !== text)
    throw Error(path + " differs from the reviewed run.");
}
console.log(run.id);
