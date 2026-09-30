# Live studio verification · 2026-09-30

- `npm run verify`: 43/43 tests, schema type drift check, TypeScript, Vite production build, and committed benchmark artifacts pass.
- Tests compile actual React assets and step modules; reject invalid/cancelled build output and asset traversal; verify guided gates and cancellation; verify progressive data binding.
- Browser: imported everyday email/meeting/notes demo; 90-minute duration fails before calendar steps; 30-minute run completes through five actual gates; extraction summary appears before final meeting; follow-up compiles linked notes app with meeting context; task checklist appears before final sync; all three notes steps complete.
- Browser: invalid manifest draft preserves preview, title change applies a new version and rebuilds the iframe, source selection highlights the frontend operation.
- Desktop viewport: 1440 × 960, equal code/frontend panes. Mobile: 390 × 844, stacked panes and no horizontal page overflow.
- Finish reviewer found narrow navigation overflow. Fixed with content-sized header/navigation. Verified header bottom 120px, navigation bottom 119px, content starts at 132px.
- Detector ran once: 49 advisory palette/type findings against existing design sidecar, no blocking findings. Pre-existing design-sidecar drift was reported; no unrelated repair performed.
- Model and external integrations were exercised in labeled synthetic demo mode, not with live accounts.

Final independent review disposition: **ship**. Mobile navigation containment: **resolved**. No material findings remain.
