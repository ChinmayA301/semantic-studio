const { connect } = require("node:net");
const { lstat } = require("node:fs/promises");
const { homedir } = require("node:os");
const { dirname, join } = require("node:path");

const loopback = "http://127.0.0.1:4182";
const id = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const slug = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;

function profiles(home = homedir()) {
  const support =
    process.platform === "darwin"
      ? join(home, "Library", "Application Support")
      : join(home, ".local", "share");
  return [
    join(support, "Semantic Studio"),
    join(support, "Semantic Studio Standalone"),
  ];
}

function githubOrigin(value) {
  if (typeof value !== "string") return null;
  const name =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9_.\/-]+)\/?$/i
      .exec(value.trim())?.[1]
      ?.replace(/\.git$/i, "");
  return name && slug.test(name) ? "https://github.com/" + name : null;
}

async function rpcAt(socketPath, payload) {
  if (process.getuid === undefined)
    throw Error("Studio's local bridge requires a Unix user session.");
  const [socket, directory] = await Promise.all([
    lstat(socketPath),
    lstat(dirname(socketPath)),
  ]);
  if (
    !socket.isSocket() ||
    !directory.isDirectory() ||
    socket.uid !== process.getuid() ||
    directory.uid !== process.getuid() ||
    (directory.mode & 0o077) !== 0
  )
    throw Error("Studio's local bridge is not owner-private.");
  return new Promise((resolve, reject) => {
    const connection = connect(socketPath);
    let buffer = "";
    const fail = (error) => {
      connection.destroy();
      reject(error);
    };
    connection.setTimeout(3500, () =>
      fail(Error("The Studio bridge timed out.")),
    );
    connection.on("error", fail);
    connection.on("end", () =>
      fail(Error("The Studio bridge closed without a reply.")),
    );
    connection.once("connect", () =>
      connection.write(JSON.stringify(payload) + "\n"),
    );
    connection.setEncoding("utf8");
    connection.on("data", (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 96000)
        return fail(Error("Studio bridge reply is too large."));
      const i = buffer.indexOf("\n");
      if (i < 0) return;
      try {
        const reply = JSON.parse(buffer.slice(0, i));
        if (reply.error)
          return fail(
            Error(
              reply.error === "busy"
                ? "Studio is busy. Try again shortly."
                : "The Studio bridge is unavailable.",
            ),
          );
        connection.destroy();
        resolve(reply);
      } catch {
        fail(Error("Invalid reply from the Studio bridge."));
      }
    });
  });
}

async function findSocket(candidates = profiles()) {
  for (const folder of candidates) {
    const path = join(folder, "engine.sock");
    try {
      if ((await rpcAt(path, { op: "health" })).ready) return path;
    } catch (error) {
      if (!["ENOENT", "ECONNREFUSED"].includes(error.code)) throw error;
    }
  }
  return null;
}

async function openLink(socket, target = {}) {
  const { url } = await rpcAt(socket, { op: "open" });
  const parsed = new URL(url);
  if (
    parsed.origin !== loopback ||
    parsed.pathname !== "/join" ||
    parsed.search ||
    !/^#[A-Za-z0-9_-]{43}$/.test(parsed.hash) ||
    parsed.username ||
    parsed.password
  )
    throw Error("Studio returned an invalid local sign-in address.");
  if (id.test(target.repo ?? "")) {
    parsed.searchParams.set("repo", target.repo);
    if (id.test(target.run ?? "")) parsed.searchParams.set("run", target.run);
  } else {
    parsed.searchParams.set("repo", "");
    if (slug.test(target.importRepo ?? ""))
      parsed.searchParams.set("import", target.importRepo);
  }
  return parsed.href;
}

module.exports = { profiles, githubOrigin, rpcAt, findSocket, openLink };
