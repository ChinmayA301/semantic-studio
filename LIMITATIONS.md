# Limitations

The sections below describe the original deterministic compiler lab. The new prompt-first workspace adds bounded agent orchestration and configured live connections around that compiler. Its distinct operational limits, local-only server model, incomplete vendor support, and unverified live-model integration are documented in [WORKSPACE.md](docs/WORKSPACE.md). The five-program benchmark still measures only compiler-lab correctness on its supplied fixtures.

- Five toy programming benchmarks do not prove general-purpose language completeness. The 48 fixtures are deliberately small and finite, and favor rule-oriented semantic programs.
- No loops, recursion, concurrency, distributed systems, user-defined functions, arbitrary JavaScript/Python, production model integration or production effects are supported.
- Visual programming may become unwieldy at scale. Capability groups and contract zoom help inspection but have not been evaluated on large systems. Layout is manual, and dense graphs still require panning.
- Semantic abstractions can hide important implementation details. IR, source and traces expose the implemented details; they do not remove the obligation to inspect them.
- Natural-language intent remains ambiguous. V1 stores and displays intent; executable meaning comes from typed contracts and structured rules. This is a constrained language, not unconstrained English programming.
- Generated code quality is not inherently better than hand-written code. It is verbose and imports shared value/builtin helpers. Runtime/code equivalence shares those helpers and is therefore not proof that all compiler or helper bugs have been eliminated.
- MODEL execution is not deterministic in general. The only implemented provider is a deterministic keyword mock, which neither demonstrates production model accuracy nor captures sampling, retries, prompt injection or model drift.
- Money is a nominal numeric port type, not a complete financial arithmetic model. It uses JavaScript finite numbers without currencies, decimal precision or rounding policies. All effects are simulated.
- Absent nullable program inputs normalize to null. Absent nonnullable inputs fail clearly. The demo routes a missing or null expected amount to human review.
- Expression typing is deliberately small. It checks input names, operand kinds and output compatibility, but does not prove nonzero denominators, refine nullable values across guards, or statically prove exclusive output alternatives. Runtime checks cover finite arithmetic and final-output cardinality.
- Static blast radius is conservative graph/output reachability. It does not solve predicates. The benchmark reports baseline path membership separately from failing tests and after-mutation paths. Reported precision is lower than 100%; unseen inputs may follow different paths.
- The UI reruns the complete small evaluation suite after each accepted edit, not just the predicted subset. Mutation experiments independently run the impacted subset and full suite for comparison.
- Example evaluation isolates a block's transformation; a constraint example observes its Boolean `passed` assertion result. Program evaluations exercise routing, attached constraints and full behavior. Local example success is not an end-to-end guarantee.
- Snapshots live in local browser storage with no database, collaborative editing, authentication, cloud sync or merge support. Unsaved text drafts are not persisted. Version comparisons default to the preceding snapshot.
- The semantic projection normalizes whitespace and directive ordering. Comments are not retained as semantic data. Rich configurations and test fixtures use JSON substructures within the textual language.
- Semantic identity uses a deterministic noncryptographic IR fingerprint for local trace correlation. Generated file verification uses SHA-256 and comparison to regeneration, not the IR fingerprint. Neither mechanism is a signed trust or supply-chain system.
- V1 is not a replacement for software engineers. Competence implications are hypotheses, not established findings. No human-participant study, baseline usability experiment, accessibility certification or longitudinal evaluation has been conducted.

### Frontend applications

The app interface is a schema-driven React renderer, not arbitrary frontend code generation or a production website builder. Definitions and run history live in browser storage; app JSON export requires this renderer and local backend. Run history keeps the most recent ten runs from both Studio and generated apps. Calendar files do not send invitations; checklist completion is browser-local. Notes are supplied by the user, not captured from a meeting. The everyday calendar/task operations are generic HTTP contracts with disabled live configurations. Its demo responses remain fixed fixtures regardless of edited natural-language inputs. See docs/APP_INTERFACES.md.
