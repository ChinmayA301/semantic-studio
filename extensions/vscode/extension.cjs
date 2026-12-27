const vscode = require("vscode");
const {
  githubOrigin,
  findSocket,
  openLink,
  rpcAt,
} = require("./studio-client.cjs");

function open(socket, target) {
  return openLink(socket, target).then((url) =>
    vscode.env.openExternal(vscode.Uri.parse(url)),
  );
}

async function useStudio(action) {
  try {
    const socket = await findSocket();
    if (!socket)
      throw Error(
        "Start the Semantic Studio desktop app or your installed workspace first.",
      );
    await action(socket);
  } catch (error) {
    void vscode.window.showErrorMessage("Semantic Studio: " + error.message);
  }
}

async function currentRepo(socket) {
  const extension = vscode.extensions.getExtension("vscode.git");
  if (!extension) return open(socket, {});
  const git = (await extension.activate()).getAPI(1);
  const candidates = git.repositories.flatMap((repo) => {
    const url = githubOrigin(
      repo.state.remotes.find((r) => r.name === "origin")?.fetchUrl,
    );
    return url ? [{ label: url.slice("https://github.com/".length), url }] : [];
  });
  if (!candidates.length)
    throw Error("Open a Git workspace with a GitHub origin.");
  const selected =
    candidates.length === 1
      ? candidates[0]
      : await vscode.window.showQuickPick(candidates, {
          placeHolder: "Choose a GitHub repository to open in Semantic Studio",
        });
  if (!selected) return;
  const { repo } = await rpcAt(socket, {
    op: "repoForGithub",
    github: selected.url,
  });
  return open(socket, repo ? { repo } : { importRepo: selected.label });
}

function activate(context) {
  for (const [name, action] of Object.entries({
    openWorkspace: (socket) => open(socket, {}),
    openRepository: currentRepo,
  })) {
    context.subscriptions.push(
      vscode.commands.registerCommand("semanticStudio." + name, () =>
        useStudio(action),
      ),
    );
  }
}
module.exports = { activate };
