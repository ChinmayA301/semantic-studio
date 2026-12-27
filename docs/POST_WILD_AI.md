# Post–Wild AI development order

**Status — paused.** Keep the browser workspace for the demo. Resume if builders want to connect their own repositories or use Studio during a real review. Ask them to bring a change they found hard to understand, name their agent and editor, and identify the point where they wanted to intervene.

## Build in this order if there is demand

1. **Local CLI and background service.** Give the existing local engine one stable interface for attaching a repo, following a run, inspecting decisions, resolving a proposal and running checks. Share the same authorization and audit records with the browser. First verify a signed-in provider on a disposable repo and measure quality, tokens and latency against the same task.
2. **Git and CI.** Bind a decision change, approved contracts and evidence to an exact revision. Produce a local diff report and a repeatable CI result. A missing required check or a changed patch must invalidate the result.
3. **Codex and Claude Code integrations.** Start with observation. Connect supported execution events and explicit tool approval requests to the same decision history. Show which actions Studio can block and which it can only observe. Test cancellation, reconnects and duplicate events.
4. **VS Code and Cursor extension.** Surface decision impact, affected files, pending approvals and failed checks beside the code. Open the existing browser graph for deeper tracing. Keep permissions and execution in the local service.
5. **Optional desktop packaging.** Prioritize a signed installer, upgrades, diagnostics, uninstall and data recovery if users report setup friction. Keep a standalone browser path for builders using different editors.

After each step, ask a builder to identify an unintended change and correct it in their own repo. Track review time, missed regressions, false alarms and model usage. Stop when the next step has no clear user need. A standalone IDE remains outside this plan.
