# V1 verification record

The deterministic verification entry point is `make verify`. It checks generated schema types, engine tests, TypeScript type checking, production bundling, all benchmark experiments, generated implementation hashes and byte equality of benchmark artifacts.

## Engine and representation

21 engine tests cover immutable IR, all shared fixtures, the 10/12 → 12/12 refund repair, type failures, missing inputs, nullable normalization, cycles and dangling ports, unsupported block kinds, safe expression syntax and precedence, structured model outputs, nested contracts, constraint failures, assertion examples, simulated receipts, failure routing, projection round trips, provenance, static impact and generated-file tampering.

## Browser acceptance exercised

- Edited the demo's refund tolerance in the block inspector, saved it, and observed 12/12 tests after the initial 10/12.
- Inspected semantic diff with before/after rules and regression totals.
- Replayed a failing prior-version case after the repair. WHY showed the historical 5% branch, skipped blocks, the checked invariant, the simulated refund receipt and exact output origins.
- Removed the FizzBuzz combined-divisor rule through semantic text and observed 4/6 passing cases; repaired it through the inspector and observed 6/6.
- Connected compatible Number ports by dragging graph handles and observed a new AST version with passing tests.
- Attempted a Text-to-Number cyclic connection; the editor rejected it with both type and cycle errors, retaining the valid version.
- Rechecked all 48 fixtures inside the browser against the semantic runtime, reference functions and generated TypeScript; all matched.
- Inspected the editor and results page at desktop and 390-pixel widths. Narrow layouts stack the inspector, retain pannable graphs and scroll data tables internally.

This is a manual browser acceptance record, not an automated usability or accessibility study. Benchmark and engine checks are independently repeatable through the repository commands. Browser local-storage edits are separate from the committed fixtures.

## Prompt-first workspace extension

- `/` loads the workspace; `/editor` preserves the compiler lab.
- Support operations demo completes with fixture labels, step events, and visible final data.
- Live Inspect agent memory executes SQLite and renders returned rows (or a truthful empty state).
- Graph supports overview/focus, data ports, and selected-block inspection. Desktop and mobile viewport checks pass without page overflow.
- Model-provider and external-connection setup are explicit. This environment has no configured live provider, ERP, or MCP endpoint.
- `tests/workspace.test.ts` adds 14 tests covering orchestration and integration boundaries; total suite is 35 tests.

## v0.3 application layer

- 39 automated tests pass (four new interface/everyday-flow tests); build, schema drift, and existing benchmark artifact verification pass.
- Real browser exercise: New → import/validate/apply assistant-authored proposal → inspect rule → customize frontend → standalone app → 90-minute failure → 30-minute success → calendar download → linked notes app → task checklist → visual run overview → connection setup.
- Desktop 1440×1000 and mobile 390×844 checked. Mobile document width 379px at 390px viewport; completion focuses Application results at viewport top and exposes a polite completion announcement.
- Independent bounded frontend review: Pass after resolving secondary text contrast and completion navigation. No live provider/calendar/task account was exercised.
