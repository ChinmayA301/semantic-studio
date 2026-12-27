# Develop against a repository

Start Semantic Studio from the macOS app or run `npm run build` and `npm run workspace` from a source checkout. Use the one-use sign-in page to open the repository workspace.

1. Import an authorized GitHub repository. Studio scans tracked files for supported dependency patterns.
2. Enter the desired change and edit its decision rules. Attach examples with expected outcomes.
3. Assign a small set of distinct paths to each developer. Review the contract and worker context.
4. Compile a draft. When you choose **Start both agents**, check the provider, model, scope, and budget in the approval dialog. **Follow scoped changes** allows validated proposals to enter the Studio draft. Uncheck it to review each batch before acceptance.
5. Inspect the proposed diff, run the repository’s normal checks, and review the result before applying it locally. GitHub retains its own branch and merge controls.

Provider calls can send the selected prompt, decision context, and assigned files to the account you configure. Use a trusted project for local execution. Studio limits files and approval scope, while project scripts and generated code still need review. Local previews are temporary and run with your OS account.

The public workspace supports local Codex and Claude Code where those CLIs are installed, configurable API providers, and local Ollama. Each user signs in with their own access. To configure model routing, use the protected profile environment file and set the relevant `SS_CODEX_ROUTE_IMPLEMENT`, `SS_CODEX_ROUTE_INTERFACE`, `SS_CODEX_ROUTE_ROUTINE`, `SS_CODEX_ROUTE_ARCHITECTURE`, `SS_CODEX_ROUTE_REVIEW`, or `SS_CODEX_ROUTE_EXCEPTIONAL` variables to available model identifiers. Studio shows its planned assignments before launching.

For a concrete exercise use the [Wild AI blog walkthrough](../demos/wild-ai-blog.md). Use [release packaging](PACKAGING.md) for the desktop app and editor extension.
