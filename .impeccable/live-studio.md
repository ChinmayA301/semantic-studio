# Live studio surface brief

## Authority and direction

Existing-world Operate extension of the Light laboratory workbench in `DESIGN.md`. The direction contract in `index.html` connects semantic source to visible runtime results: inspect files, change the manifest, compile the frontend, then watch operations reveal data. The requested first viewport has a project-file rail, equally weighted source and working frontend panes, and a build/run console below. Preserve the existing restrained Avenir/monospace, indigo tooling, and green application identity. No new visual world or imagery was selected.

## Implemented composition and interaction

- The file rail groups the canonical editable manifest, generated source, and compiled assets. Source and frontend have equal desktop width. The console spans both panes below; all share a single flat bordered enclosure.
- Apply & build validates and saves the manifest. Generated files remain read only, downloadable, and explicitly labeled. An unapplied draft or newer saved version visibly makes the retained preview stale. A failed build leaves the last successful preview available with error/version context.
- The preview loads an actual React bundle produced by esbuild. Selecting a step file highlights the frontend operation, and View source opens its source file. Follow execution defaults on and follows step events.
- Guided execution defaults on in the compiled preview. The visible operation sequence pairs intent, textual state, result disclosures, and progress counts. A waiting step exposes Run next step in a sticky strip. Outputs become visible as their bindings resolve; partial results remain labeled until completion.
- At 720px and below, file rail, source, preview, and console stack. Files scroll within 140px, followed by 400px source, 620px frontend, and 205px console areas. Navigation wraps within a content-sized header. The app inside the iframe uses a single-column form/operations/results sequence.

## Evidence and limits

The generated app is built from fixed templates around `WorkflowApp`, a schema-driven renderer. Step source modules carry workflow data interpreted by the runner. The editable surface is the manifest; there is no arbitrary source editing or unconstrained screen generation. The console is a bounded build/run event viewer with `build`, `clear`, and `help`, not a general shell. External integration behavior was checked using explicitly labeled synthetic fixtures, not live external accounts.

The scoped verification record is [.impeccable/review/live-verification.md](review/live-verification.md). It records actual compilation, guided gates, early/partial output, manifest validation and rebuilding, source-to-operation selection, and desktop/mobile inspection. Documentation was checked against `LiveStudio.tsx`, `live-studio.css`, `WorkflowApp.tsx`, `app-interface.css`, and `server/build-project.ts`; verification results are attributed to that record rather than rerun by the documentation pass.

## Finish disposition

**Ship.** The independent finish review reported only mobile navigation containment, now resolved with content-sized navigation/header height. The recorded 390 × 844 check has no page-level horizontal overflow and places navigation within the header. No material findings remain in that scoped review. Existing unrelated palette/type sidecar drift was reported and left untouched; this documentation pass does not imply that drift was repaired.
