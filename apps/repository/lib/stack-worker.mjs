import { generateFiles } from "./file-response.mjs";
import { spawn } from "node:child_process";
import {
  realpathSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  openSync,
  closeSync,
  fstatSync,
  constants,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
export const names = ["ui.html", "api.json", "permissions.js", "backend.js"];
export const sample =
  "Build an access request inbox called Keydesk. Members submit a resource and reason. Both roles can see the queue. Only a reviewer can approve a pending item. Show the approve button for both roles so we can test denials. Use GET and POST /requests and POST /approve. Make the compact interface polished, light with deep teal accents.";
const contract = `You implement a full stack mini app for Semantic Studio. Write only these four files in this empty or prefilled directory, one file at a time using apply_patch. No external commands, network, dependencies, tests, or other files. Do not modify unrelated behavior. Actual platform contract:
api.json is a JSON object mapping "GET /path" or "POST /path" to a unique simple camelCase handler name string, no nested paths or parameters. Lowercase paths, letters and hyphens only. 
permissions.js defines function authorize(action, role, input) returning {allow:boolean,reason:string}. role is 'member' or 'reviewer' chosen by the Studio tester. Deny unknown actions.
backend.js defines function handle(action, rows, input, role) returning {status:number,body:object,rows?:array}. rows is a JSON array of stored records initially empty. Return the entire new rows array only on successful POST writes. Return {status:200,body:{items:rows}} for list. Validate inputs server side. IDs are strings. Backend and permissions run separately in isolated synchronous JS, pure JS only, no imports, no exports, no host APIs. No trust in user input.
ui.html is complete HTML with inline CSS and inline script at bottom. Studio injects window.studio.role and async window.studio.call("GET /path",{}) or window.studio.call("POST /path",input) returning {status,body}. Denied or invalid calls include body.error. Show inline errors, refresh list on successful write. No role picker (host provides it). No external assets, fetch, navigation, localStorage, or form reloads. Escape untrusted values via textContent. Fit a 420px wide embedded pane, no large intro, readable system font. End with a very short summary.\nTask: `;
export async function worker(files, prompt, emit, signal, options = {}) {
  const scope = options.scope || names;
  if (options.llm && options.llm.provider !== "codex") {
    const instructions =
      options.responseInstructions ||
      "Build a full-stack mini app. " +
        contract.slice(contract.indexOf("Actual platform contract:"));
    return generateFiles(files, prompt, emit, signal, {
      ...options,
      scope,
      instructions,
    });
  }
  if (process.env.SS_CODEX !== "1") throw Error("Codex disabled.");
  const limits = options.execution?.(
    (options.instructions || contract) + prompt + JSON.stringify(files),
  );
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "studio-build-")));
  const seen = { ...files };
  let child, timer;
  function scan() {
    for (const name of scope) {
      let fd;
      try {
        if (realpathSync(dirname(join(dir, name))) !== dirname(join(dir, name)))
          continue;
        fd = openSync(
          join(dir, name),
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > 48000 || stat.nlink !== 1) continue;
        const text = readFileSync(fd, "utf8");
        if (text !== seen[name]) {
          seen[name] = text;
          emit("file", name, text);
        }
      } catch (e) {
        if (e.code !== "ENOENT") emit("warning", name + " unreadable");
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    }
  }
  try {
    for (const name of scope)
      if (files[name] !== undefined) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), files[name]);
      }
    const args = [
      "exec",
      "--sandbox",
      "workspace-write",
      "--ignore-user-config",
      "--ignore-rules",
      "--ephemeral",
      "--skip-git-repo-check",
      "--json",
      "-",
    ];
    const model = options.llm?.model ?? process.env.SS_CODEX_MODEL;
    if (model && model !== "default") args.splice(-1, 0, "--model", model);
    const env = Object.fromEntries(
      ["HOME", "USER", "PATH", "TMPDIR", "LANG", "CODEX_HOME"]
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    );
    child = spawn("codex", args, {
      cwd: dir,
      detached: !!options.control,
      env,
      signal: AbortSignal.any([signal, AbortSignal.timeout(240000)]),
      stdio: ["pipe", "pipe", "ignore"],
    });
    if (options.control && child.pid) options.control(child.pid);
    const exit = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    timer = setInterval(scan, 200);
    let done = false,
      exhausted = false,
      spent = 0,
      stopped = false;
    createInterface({ input: child.stdout }).on("line", (line) => {
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        return;
      }
      const item = obj.item;
      if (obj.type === "turn.started" && exhausted) {
        stopped = true;
        child.kill();
        return;
      }
      if (obj.type === "turn.started") emit("worker", "Codex session started");
      if (obj.type === "turn.completed") {
        done = true;
        emit("usage", "Codex build", obj.usage);
        const count = obj.usage?.input_tokens + obj.usage?.output_tokens;
        spent += count;
        exhausted =
          !!limits &&
          (!Number.isSafeInteger(spent) || count <= 0 || spent >= limits.total);
      }
      if (obj.type === "item.started" && item?.type === "file_change")
        emit("worker", "Applying a patch");
      if (obj.type === "item.completed") {
        scan();
        if (item?.type === "agent_message")
          emit("worker", item.text.slice(0, 400));
        if (item?.type === "command_execution")
          emit("worker", "Command finished · exit " + item.exit_code);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end((options.instructions || contract) + prompt);
    const code = await exit;
    scan();
    if (stopped)
      throw Error(
        "Codex stopped before another turn. Check usage and reserve.",
      );
    if (code !== 0 || !done)
      throw Error(
        "Codex did not finish. Check sign-in and connectivity, or retry.",
      );
    return seen;
  } finally {
    clearInterval(timer);
    if (child && child.exitCode === null && child.signalCode === null) {
      if (options.control && child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      } else child.kill();
    }
    rmSync(dir, { recursive: true, force: true });
  }
}
