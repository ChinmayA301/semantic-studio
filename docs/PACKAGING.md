# Install and package Semantic Studio

## Public preview

The [GitHub releases page](https://github.com/ChinmayA301/semantic-studio/releases) provides the macOS app, editor extension, and SHA-256 checksums. The preview runs on the same computer as the browser and connects only to loopback by default.

- On an Apple Silicon Mac, unzip the build and open **Semantic Studio.app**. It starts a private per-user workspace or opens an existing local instance. The app is ad hoc signed for pilot use. It has no Apple notarization.
- In Cursor or VS Code, use **Extensions: Install from VSIX** and select the release’s VSIX. Start Studio and use **Semantic Studio: Open Workspace** or **Open Current GitHub Repository**. The commands open the corresponding browser view.
- The standalone profile lives in `~/Library/Application Support/Semantic Studio Standalone`. Git is required for imports. Connect your own provider for agent calls. Chrome is optional for managed browser observation.
- The blog preview uses a Python installation with Flask. Set `SS_FLASK_PYTHON` to its absolute path in the private profile file `data/studio/.env`, then restart Studio.

## Build

Use Node.js 24 and install locked dependencies with `npm ci` and `npm --prefix apps/repository ci`. Run `npm run verify` and `npm run test:repository`. Run the VS Code packaging CLI from `extensions/vscode` to generate the VSIX. On a supported Mac, run `packaging/macos/build.sh OUTPUT_DIRECTORY NODE_LICENSE_FILE` using the official license for the bundled Node version.

The public repo vendors the independent Viz-dev showcase source under `apps/viz-dev`. [Viz-dev’s original repository](https://github.com/ChinmayA301/viz-dev) remains public and can deploy on its existing cadence. Its license remains in that directory.

For hosted use or broad production distribution, validate tenant isolation, secret storage, backup and restore, signed upgrades, and clean-machine accessibility. The public preview has no shared remote execution service.
