import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  rmSync,
  realpathSync,
  readFileSync,
  lstatSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const exec = promisify(execFile);
export const home =
  process.env.SS_REPO_HOME || fileURLToPath(new URL("../../", import.meta.url));
export const branch = "codex/studio-handoffs";
export const legacy = {
  id: "visual",
  github: "https://github.com/ChinmayA301/viz-dev",
  root: join(home, "viz-dev"),
  ref: "main",
};
export function githubUrl(input) {
  const match =
    typeof input === "string" &&
    /^(?:https:\/\/github\.com\/|git@github\.com:)?([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/?$/i.exec(
      input.trim(),
    );
  const name = match && match[2].replace(/\.git$/i, "");
  if (!name || /^\.+$/.test(name))
    throw Error(
      "Use owner/repository or a GitHub repository URL without credentials.",
    );
  return "https://github.com/" + match[1] + "/" + name;
}
const flags = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "protocol.allow=never",
  "-c",
  "protocol.https.allow=always",
  "-c",
  "http.followRedirects=false",
];
const env = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GIT_LFS_SKIP_SMUDGE: "1",
};
export function git(root, ...args) {
  try {
    return execFileSync("git", [...flags, "--no-optional-locks", ...args], {
      cwd: root,
      env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 12000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trimEnd();
  } catch {
    throw Error(
      "Cannot read this checkout. Check its local folder or import a fresh copy.",
    );
  }
}
export async function tip(config) {
  try {
    const { stdout } = await exec(
      "git",
      [
        ...flags,
        "ls-remote",
        config.github + ".git",
        "refs/heads/" + config.ref,
      ],
      { env, timeout: 15000 },
    );
    if (/^[a-f0-9]{40}\s/.test(stdout)) return stdout.slice(0, 40);
  } catch {}
  throw Error(
    "Cannot check the upstream branch. Check GitHub access and connectivity.",
  );
}
export function candidate(path) {
  return (
    typeof path === "string" &&
    path.length <= 300 &&
    !/(^|\/)(?:\.|node_modules\/|vendor\/|dist\/|build\/|target\/|__pycache__\/)|[\x00-\x1f\\:]|(?:secret|credential|password|passwd|private[_-]?key|id_rsa|access[_-]?token)|\.(?:pem|p12|key|crt|der|jks|pfx|env|lock|png|webp|woff2?|jpe?g|ico|gif|mp[34]|mov|pdf|zip|gz|bin|wasm|sqlite|db|exe|dll|so|class|jar|ttf)$/i.test(
      path,
    ) &&
    !path.startsWith("-") &&
    path
      .split("/")
      .every(
        (p) =>
          p.trim() === p &&
          p &&
          !["__proto__", "constructor", "prototype"].includes(p),
      )
  );
}
export function tracked(root) {
  return git(root, "ls-files", "--stage", "-z")
    .split("\0")
    .flatMap((row) =>
      /^100(644|755) [a-f0-9]+ 0\t/.test(row)
        ? [row.slice(row.indexOf("\t") + 1)]
        : [],
    );
}
export function source(root, path, limit = 46000) {
  const full = join(root, path);
  if (
    !candidate(path) ||
    realpathSync(full) !== resolve(full) ||
    !lstatSync(full).isFile() ||
    lstatSync(full).size > limit
  )
    throw Error(
      "Select a regular text file up to " +
        limit / 1000 +
        " KB instead of " +
        path,
    );
  const data = readFileSync(full);
  if (data.includes(0) || !Buffer.from(data.toString()).equals(data))
    throw Error("Only UTF-8 text files can be edited.");
  return data.toString();
}
function realpathSyncIfPresent(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
export function catalog(db, base = join(home, "repositories")) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS repo_sources(id TEXT PRIMARY KEY,github TEXT,ref TEXT)",
  );
  const list = () => [
    legacy,
    ...db
      .prepare("SELECT * FROM repo_sources ORDER BY rowid DESC")
      .all()
      .map((r) => ({ ...r, root: join(realpathSyncIfPresent(base), r.id) })),
  ];
  let busy = false;
  async function add(input, ref, commit) {
    const github = githubUrl(input);
    if (
      ref &&
      (typeof ref !== "string" ||
        !/^[\w][\w./-]{0,199}$/.test(ref) ||
        ref.includes(".."))
    )
      throw Error("Invalid branch.");
    if (commit && !/^[a-f0-9]{40}$/.test(commit)) throw Error("Invalid commit.");
    if (busy) throw Error("Wait for the previous import to finish.");
    const id = randomUUID(),
      root = join(base, id);
    busy = true;
    try {
      mkdirSync(base, { recursive: true, mode: 0o700 });
      await exec(
        "git",
        [
          ...flags,
          "clone",
          "--depth=1",
          "--single-branch",
          "--no-tags",
          ...(ref ? ["--branch", ref] : []),
          "--",
          github + ".git",
          root,
        ],
        { env, timeout: 120000, maxBuffer: 1024 * 1024 },
      );
      const upstream = git(root, "branch", "--show-current");
      if (!upstream) throw Error("No branch");
      if (commit && git(root, "rev-parse", "HEAD") !== commit) {
        await exec("git", [...flags, "fetch", "--depth=1", "--no-tags", "origin", commit],
          { cwd: root, env, timeout: 120000, maxBuffer: 1024 * 1024 });
      }
      if (upstream !== branch)
        git(root, "switch", "-c", branch, ...(commit ? [commit] : []));
      else if (commit && git(root, "rev-parse", "HEAD") !== commit)
        throw Error("Could not pin the dedicated checkout.");

      git(root, "rev-parse", "HEAD");
      db.prepare("INSERT INTO repo_sources VALUES(?,?,?)").run(
        id,
        github,
        upstream,
      );
      return id;
    } catch {
      rmSync(root, { recursive: true, force: true });
      throw Error(
        "GitHub import failed. Check the URL, branch, local Git credentials and connectivity. Select a repository with a commit.",
      );
    } finally {
      busy = false;
    }
  }
  return { list, add };
}

export function assertNew(root, name) {
  if (!candidate(name) || !/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(name))
    throw Error("Use a regular relative path for new source files.");
  const full = join(root, name);
  if (!full.startsWith(root + "/")) throw Error("Outside checkout.");
  let dir = full;
  while (dir !== root) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat && (dir === full || !stat.isDirectory() || stat.isSymbolicLink()))
      throw Error("New file conflicts with an existing path: " + name);
    dir = dirname(dir);
  }
}
