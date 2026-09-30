# Live studio

Open a workflow in Workspace, then choose **Live studio** in the main navigation. The desktop layout gives code and the working frontend equal space, with a project file tree and build/run console. On narrow screens the panes stack.

## Build and inspect

1. The local server validates the workflow, writes generated TypeScript for each block, emits JavaScript, and bundles the React application and styles with esbuild.
2. Files and compiler events appear as those operations complete. The frontend appears after a successful bundle. There are no artificial delays or staged animations pretending to compile.
3. Edit **workflow.json** and choose **Apply & build**, or return to **Edit with prompt or blocks**. A successful edit creates a workflow version and rebuilds the preview. Invalid drafts retain the last successful preview and are marked unapplied.
4. Generated files are read-only projections. Use **Download selected file** to inspect a source or compiled artifact elsewhere.

Builds are stored locally under `work/studio/builds/<build-id>/` (or `STUDIO_DATA_DIR/builds`). They are ignored by Git and currently retained until manually removed. These generated files use the Studio runtime and build aliases; downloading one source file is not a standalone application export.

The compilation boundary matters: the frontend is a real bundled React application. Per-block TypeScript exports semantic descriptors, and the existing server runner interprets their behavior. This does not turn model prompts into independently generated function implementations. esbuild transpiles TypeScript syntax; the repository's `npm run build` separately checks TypeScript types. See the [esbuild API](https://esbuild.github.io/api/).

## Watch execution

**Pause before each step** defaults on in Live studio. Start the app, then use **Run next step** to release one operation. The server actually waits, serializing guided runs even when the workflow permits parallel steps. Turn this off before starting for ordinary execution with the declared concurrency.

The frontend shows Waiting, Ready, Working, Done, Skipped, Failed, or Stopped status for each block. Output values arrive with real `step.output` events; final output widgets resolve independently as their upstream data becomes available. Partial results remain labeled until the workflow completes. A failed constraint stops downstream execution.

**Follow execution** selects the relevant source file. Selecting a step's source highlights its frontend operation; **View source** goes in the other direction. The console records actual compiler and runner events. It supports `build`, `clear`, and `help`; it is not an operating-system terminal.

**Stop** aborts the run and any pending step gate. Already completed external actions cannot be rolled back. The existing five-minute run timeout includes time spent paused. Rebuilding or leaving the live workspace unloads its preview; finish or stop a run before navigating away.

## Everyday walkthrough

Import `demos/everyday-assistant.proposal.json` through Workspace's **Import agent proposal**, apply it, and open Live studio.

- Enter a 90-minute meeting and run the duration step: the constraint fails before calendar operations.
- Change the duration to 30 minutes and run again. Advance through duration, email extraction, availability, open-slot check, and meeting creation.
- The request summary appears before the meeting. At completion the meeting card offers a calendar file.
- Choose **After the meeting: turn notes into tasks**. Live studio opens and compiles the linked workflow, carrying meeting ID and title into its form.
- Run the notes and action agents. The task checklist appears before task synchronization completes. Advance once more for sync status.

Demo mode uses labeled synthetic model and connector responses. No email, calendar invitation, or external task is created. The checklist stores completion in this browser; it does not sync task completion. Live mode and free-form prompting require configured services and model credentials, as described in [WORKSPACE.md](WORKSPACE.md).

## Scope

This is an IDE-style semantic workflow prototype: editable manifest, generated files, actual frontend compilation, interactive forms/results, and visible execution. It does not include arbitrary source editing/execution, an unrestricted shell, custom React component authoring, hot module replacement within a running generated app, live inbox watching, or meeting recording. The current frontend remains schema-driven; a general frontend component model and isolated execution environment would be separate extensions.

## Verification

`npm run verify` passes 43 tests plus schema drift checks, TypeScript checking, production build, and committed benchmark verification. New tests build and read actual React assets, reject invalid/cancelled builds and path traversal, verify real guided-step suspension/cancellation, and confirm partial results only use available data. Browser checks cover invalid edits, frontend title rebuild, duration failure, guided execution, partial meeting/task results, linked workflow navigation, source selection, and responsive layouts.
