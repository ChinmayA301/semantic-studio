import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";

const gitCommand = promisify(execFile);

async function git(cwd, ...args) {
  const { stdout } = await gitCommand("git", ["--no-optional-locks", ...args], {
    cwd,
    maxBuffer: 512_000,
    timeout: 5000,
  });
  return stdout;
}

export function visiblePaths(status) {
  const entries = status.split("\0");
  const files = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    if (/[RC]/.test(code)) index += 1;
    const sensitive = path
      .split("/")
      .some((part) =>
        /^(?:\.env(?:$|\.)|.*(?:secret|credential|password|token)|.*\.(?:pem|key|p12)$)/i.test(
          part,
        ),
      );
    if (!sensitive && path.length <= 140 && !/[\u0000-\u001f\u007f]/.test(path))
      files.push(`${code.trim()} ${path}`);
  }
  return files.sort();
}

async function main() {
  const input = process.argv.slice(2);
  const once = input.includes("--once");
  const directory = input.find((arg) => arg !== "--once") ?? ".";
  const token = process.env.SS_BRIDGE_TOKEN;
  const livePort = Number(process.env.SS_PORT ?? "4175");
  if (!token)
    throw new Error("Set SS_BRIDGE_TOKEN to the local Studio bridge token.");
  if (!Number.isInteger(livePort) || livePort < 1024 || livePort > 65535)
    throw new Error("Invalid SS_PORT.");
  const worktree = (
    await git(directory, "rev-parse", "--show-toplevel")
  ).trim();
  const origin = (
    await git(worktree, "remote", "get-url", "origin").catch(() => "")
  ).trim();
  const githubOrigin = origin
    .match(
      /^(?:https:\/\/github\.com\/|git@github\.com:)([a-z\d][a-z\d_.-]{0,99}\/[a-z\d][a-z\d_.-]{0,99})$/i,
    )?.[1]
    ?.replace(/\.git$/, "");
  let previous;
  do {
    const [status, branch, head] = await Promise.all([
      git(worktree, "status", "--porcelain=v1", "-z", "-uall"),
      git(worktree, "rev-parse", "--abbrev-ref", "HEAD").catch(
        () => "(unborn)",
      ),
      git(worktree, "rev-parse", "--short", "HEAD").catch(() => "no commit"),
    ]);
    const files = visiblePaths(status);
    const signatures = await Promise.all(
      files.map(async (entry) => {
        const path = entry.slice(entry.indexOf(" ") + 1);
        const info = await lstat(join(worktree, path)).catch(() => null);
        return [entry, info?.mtimeMs, info?.size];
      }),
    );
    const fingerprint = JSON.stringify({ branch, head, signatures });
    if (previous !== fingerprint) {
      const detail = [
        [githubOrigin, branch.trim(), head.trim()].filter(Boolean).join(" · "),
        files.length
          ? files.slice(0, 10).join(" · ")
          : "No visible changed paths",
      ].join(" — ");
      const response = await fetch(`http://127.0.0.1:${livePort}/api/bridge`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-studio-bridge-token": token,
        },
        body: JSON.stringify({
          kind: "bridge",
          paths: files
            .slice(0, 250)
            .map((entry) => entry.slice(entry.indexOf(" ") + 1)),
          truncated: files.length > 250,
          label: previous
            ? "Worktree activity detected"
            : "Local worktree connected",
          detail,
        }),
        signal: AbortSignal.timeout(3500),
        redirect: "error",
      });
      if (!response.ok)
        throw new Error(
          `Studio rejected the worktree event (HTTP ${response.status}).`,
        );
      previous = fingerprint;
      console.log(detail);
    }
    if (!once) await setTimeout(1500);
  } while (!once);
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
