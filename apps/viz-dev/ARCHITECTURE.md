# ARCHITECTURE.md

## File tree — the package boundary is the load-bearing part

```
visual-ops-os/
├── Makefile                       dev · seed · verify · test · build · fmt
├── Dockerfile                     multi-stage: vite build → static files served by FastAPI
├── README.md                      incl. the n8n/Camunda/Temporal comparison and the demo script
├── DATA_MODEL.md                  the DGP, written before the generator, binding on it
├── LIMITATIONS.md                 hand-authored graphs first, then everything else
├── ARCHITECTURE.md                this file
│
├── schema/
│   ├── intent-graph.schema.json   ◀── SINGLE SOURCE OF TRUTH for TS + Pydantic
│   ├── deployment.schema.json     append-only deployment records incl. forecast + grade
│   ├── signals.json               logical signal → physical column + normaliser registry
│   ├── world.json                 response model + demurrage tiers — assumptions, as data
│   └── exceptions.json            six detection rules — world facts, not workflow outputs
│
├── contracts/
│   └── shipment_events.schema.json   the boundary for imported data, in DCSA vocabulary
│
├── golden/
│   ├── demo_script.json           the scripted demo, as data
│   └── demo_results.json          `make verify` writes it; the README renders numbers FROM it
│
├── tools/
│   ├── codegen.py                 schema → generated Pydantic + TS
│   ├── verify.py                  regenerates every demo number, diffs against golden/
│   └── export_contract.py         seed → contract-conforming CSV (the ask to a forwarder)
│
├── backend/
│   ├── data/seed.sqlite           COMMITTED. Immutable at runtime. Baked into the image.
│   │
│   ├── seedgen/            ╔══════════════ DGP PACKAGE ══════════════╗
│   │   ├── params.py       ║  Every parameter in DATA_MODEL.md.      ║
│   │   ├── generate.py     ║  The ONLY place numpy.random is used.   ║
│   │   └── capabilities/   ║  documentation_late.v1 · vessel_delay.v1║
│   │                       ╚═════════════════════════════════════════╝
│   │
│   │        ▲  NO IMPORTS ACROSS THIS LINE, IN EITHER DIRECTION.
│   │        │  Enforced by backend/tests/test_isolation.py (AST scan), which also covers
│   │        │  adapters/ and forbids randomness anywhere under sim/.
│   │        ▼
│   │
│   ├── adapters/           synthetic | csv_import — chosen by VOS_ADAPTER
│   │
│   ├── sim/                ╔══════════ INTERPRETER PACKAGE ══════════╗
│   │   ├── expr.py         ║  the one `when` / `if` grammar          ║
│   │   ├── evaluate.py     ║  vectorised evaluation (selectors)      ║
│   │   ├── dataset.py      ║  read-only SQLite loader                ║
│   │   ├── rows.py         ║  columns → per-shipment rows, cached    ║
│   │   ├── signals.py      ║  logical→physical, from schema/signals  ║
│   │   ├── compile.py      ║  intent graph  →  Workflow IR           ║
│   │   ├── ir.py           ║  IR dataclasses + YAML round-trip       ║
│   │   ├── interpret.py    ║  executes THE IR, never the graph       ║
│   │   ├── effects.py      ║  outreach response model (assumption)   ║
│   │   ├── world.py        ║  docs→entry→release→pickup→demurrage    ║
│   │   ├── metrics.py      ║  every metric carries formula + n       ║
│   │   └── behavior.py     ║  behavior-test evaluation               ║
│   │                       ╚═════════════════════════════════════════╝
│   │
│   ├── app/
│   │   ├── main.py                 FastAPI; serves the built frontend in the container
│   │   ├── overlay.py              session-scoped graph overlay, 2h TTL, append-only
│   │   ├── provenance.py           the Provenanced envelope
│   │   ├── models/generated.py     GENERATED — do not edit
│   │   ├── artifacts/generate.py   Level 9 panes (deterministic, no LLM)
│   │   ├── diffengine/
│   │   │   ├── semantic.py         behavioral diff: what changed, who moved, what broke
│   │   │   └── tiering.py          change_tier from the diff — deterministic, no model
│   │   ├── grading/forecast.py     forecast on history, graded on holdout
│   │   ├── views/project.py        semantic zoom L1–L4 + the level-4 binding lint
│   │   ├── llm/interpret.py        the ONLY endpoint that may call a model; MOCK_LLM=1 default
│   │   └── api/  board · edit · simulate · runs
│   │
│   └── tests/
│       ├── test_schema.py          both authored graphs validate; every identifier resolves
│       ├── test_seed.py            params.py == the tables in DATA_MODEL.md; committed DB matches
│       ├── test_isolation.py       the package boundary, AST-enforced
│       ├── test_board.py           exception detection rules
│       ├── test_views.py           semantic zoom projections + the binding lint
│       ├── test_edit.py            versioning, session isolation, tiering
│       ├── test_simulate.py        determinism, IR round-trip, the response/outcome models
│       ├── test_golden.py          make verify vs golden/demo_results.json
│       ├── test_diff.py            the semantic diff
│       ├── test_runs.py            traces and the why panel
│       ├── test_artifacts.py       Level 9 badges and Verify
│       ├── test_interpret.py       the /interpret safety envelope
│       ├── test_grading.py         forecast vs holdout
│       ├── test_contract.py        the data contract, adapters, hashing
│       └── test_provenance.py      every number badged — API boundary and source audit
│
└── frontend/src/
    ├── types/generated.ts          GENERATED — do not edit
    ├── api.ts                      the only place fetch is called
    ├── components/Provenance.tsx   the only component allowed to render a metric or a badge
    ├── board/                      exception board, six cards
    ├── canvas/                     React Flow, semantic zoom L1–L4, deterministic layout
    ├── panels/                     inspector · editors · delta · diff · runs · interpret · break-it
    └── level9/                     generated-artifact panes + Verify

Everything in the original build order is now implemented. The observation layer is fixtures
rather than ingestion, deliberately — see `LIMITATIONS.md`.
```

## Expression grammar (`sim/expr.py`)

Used by edge `when`, rule `if`, trigger `condition`, policy `check`, and behavior-test `given`.
One grammar, one parser, one place to be wrong.

```
expr    := or
or      := and ( "or" and )*
and     := not ( "and" not )*
not     := "not" not | primary
primary := "(" expr ")" | comparison
comparison := ident op operand
op      := "==" | "!=" | "<" | "<=" | ">" | ">=" | "in"
operand := number | string | "true" | "false" | list
list    := "[" operand ( "," operand )* "]"
ident   := [a-z][a-z0-9_]* ( "." [a-z][a-z0-9_]* )*
```

No arithmetic. No function calls. No assignment (rule `then` is a separate, stricter production:
`ident = literal`). Anything outside this fails **parse-time**, surfaced as a schema validation
error in the UI, never as a runtime crash — which is the point of the `Break it` affordance.

Identifiers resolve in three scopes, checked in order: decision-local outputs (`escalate`,
`docs_complete`), signals declared in `data_bindings`, and derived signals in
`schema/signals.json`. An unresolvable identifier is a validation error naming the identifier
and listing what *is* available.

## Formalization: FEEL and Cedar

The grammar above and the policy model were both invented for this build, which is a problem
they share: their meaning is whatever this codebase happens to do, and a reader has nothing to
check them against. Two standards already cover this ground, so the notations are mapped onto
them — not to add features, but to give the semantics an external referent.

**`sim/feel.py` — the grammar as a subset of DMN FEEL.** FEEL is the expression language of the
OMG's DMN standard, the notation decision tables are already written in. `to_feel()` renders any
parsed expression; `parse_feel()` reads it back. The property asserted is *losslessness*: the
round trip returns the identical AST, over every expression in every capability graph plus a
corpus of edge cases. Three concrete-syntax divergences, and nothing else:

| construct       | this grammar  | FEEL       |
|-----------------|---------------|------------|
| equality        | `==`          | `=`        |
| string literal  | `'iso'`       | `"iso"`    |
| negation        | `not x`       | `not(x)`   |

The subset excludes FEEL's arithmetic, function invocation, comprehensions, date/time literals
and ranges. Those are enforced absences, not gaps: a graph that can do arithmetic is one where a
threshold's meaning stops being inspectable.

**`app/policy/cedar.py` — policies as Cedar.** Cedar is AWS's authorization language, with an
evaluator formally verified in Lean. An operational invariant maps onto authorization as
`principal` = the actor, `action` = the node it is enforced at, `resource` = the shipment,
`context` = the signals the check reads. Invariants render as `forbid ... when { !(check) }`
over an explicit base `permit`, which together reproduce the interpreter's semantics: allowed
unless a specific invariant is violated.

Both are now differential-tested against a real, independent engine — the same move, made twice:

- **Cedar**, against `cedarpy` (dev dependency, absent from the deployed image): for every
  authored policy over generated boundary contexts, Cedar's allow/deny is compared against
  `sim/expr.py`'s own evaluation. This found a real defect on the first run — a `forbid`-only set
  denies everything, because Cedar denies by default — which reading the output would not have
  surfaced.
- **FEEL**, against `pySFeel` (same status: dev dependency, absent from the image) — a real
  S-FEEL parser/evaluator. `tests/test_feel_differential.py` substitutes each identifier's
  candidate value directly into the rendered FEEL text (pySFeel has no ad hoc variable-binding
  entry point the way Cedar's `context` object does) and compares the result to the
  interpreter's own evaluation, over every authored expression. This also found a real defect: a
  bare comparison combined with `and`/`or` parsed without error and silently evaluated to `None`
  rather than a boolean. `to_feel()` now parenthesises every operand of `and`/`or` individually.

Neither claim is a DMN or Cedar conformance certification — one independent engine agreeing on
every generated case is real evidence, not a standards-body sign-off, and `LIMITATIONS.md` is
explicit about the difference for both.

Neither is executed at replay time. The interpreter evaluates conditions through `sim/expr.py`,
because putting a Rust extension in the deterministic replay path would trade reproducibility —
the thing this build is actually about — for a formalism it does not yet need. Both appear at
Level 9 badged `Mock`, which is what they are.

## Execution: graph → IR → run

`compile.py` lowers the intent graph into a flat, ordered Workflow IR: resolved signal reads with
their freshness checks, evaluated decisions with normalised weights, guarded transitions. The
interpreter executes **the IR**, and Level 9 shows **that IR** — which is what makes the
`Executed` badge on the Workflow IR pane a checkable claim rather than a decoration. The `Verify`
button re-parses the YAML text displayed on screen, runs it, and asserts the metrics match.

Determinism is structural, not seeded: there are no random draws anywhere in `sim/`. Same IR +
same rows ⇒ identical output, and `test_simulate.py::test_repeated_runs_are_byte_identical` asserts byte equality of the serialised
run record across repeated executions.

## Change tiering — governance derived from the representation

`/diff` returns a `change_tier` alongside the behavioral diff. It is computed from the diff,
deterministically, with no model involved. Rules are evaluated in order and the **highest tier
wins**:

| Tier | Triggered when the diff touches | Path shown in UI |
|---|---|---|
| **3** | a new capability · a new `systems_affected` entry · a new `data_binding` | `Human-initiated only` |
| **2** | any `policies[]` entry · any `action` node whose `exposure` is `customer_facing`, `financial` or `regulatory` · any rule marked `authoritative` · any `human_task` role change | `Approval + named owner` |
| **1** | node added or removed · any edge or `when` condition changed · a threshold moved outside its declared envelope · any weight or threshold changed with **no** envelope declared | `Approval required` |
| **0** | a weight, or a threshold, moved **inside** its declared envelope, with all behavior tests passing | `Auto-deployable` |

Two decisions here go beyond what the addendum specified, both deliberate:

1. **`exposure` is a declared node field, not an inferred property.** "Money- or customer-facing"
   has to be decided somewhere. Pattern-matching integration names inside the diff engine would
   bury the classification in code and make it unauditable; a schema field puts it in the
   artifact where a reviewer can read it, and makes a change to a node's blast radius itself a
   visible diff.

2. **Tier 0 is provisional until the behavior tests run.** Tier 0's definition includes "all
   behavior tests passing", which is a *simulation* result, not a structural property of the
   diff. So `/diff` computes a structural tier and returns `change_tier_provisional`; a
   structurally-tier-0 change whose behavior tests fail is promoted to tier 1 and the reason is
   shown. Failing open here would be the single worst bug in the tiering, so it fails closed in
   both directions: no envelope ⇒ no tier 0, and no green tests ⇒ no tier 0.

**Tier 0 means reversible and within declared bounds. It does not mean good.** The clearest
demonstration is in `Vessel Delay & ETA Slip`: raising the `carrier_history` weight sits inside
its envelope and computes as tier 0, while simultaneously trading missed escalations for false
escalations. Auto-deployable and beneficial are different claims, and only the simulator makes
the second one.

Surfaced in three existing places, no new screens: a tier badge with a one-line reason at the
top of the semantic diff panel, a deploy button whose label changes by tier, and a `?` on the
badge listing the specific diff elements that produced it.

## Signal normalisation

A decision input contributes `normalise(value) × weight`, negated as `1 − normalise(value)` when
`direction` is `higher_decreases`; weights are normalised to sum to 1 at evaluation time, so the
stored graph always shows what the user typed. Normalisers are declared per signal in
`schema/signals.json` (`identity_unit`, `linear_clip {lo, hi}`, `boolean`) and are what the `?`
popover renders as the formula behind a score.

One signal class is registry-restricted rather than convention-restricted:
`export.pending_at_48h` declares `usable_in: ["selector"]`, so behavior tests may describe
cohorts by export-clearance ground truth but no score or edge condition can read it.
`test_ground_truth_signals_cannot_be_scored_or_branched_on` enforces this. A graph able to
consult that field would be an oracle, and the demo's second edit would be a rigged win.

## Semantic zoom (`app/views/project.py`)

Four projections of one graph, computed server-side so the diff engine and Level 9 can share
graph semantics rather than reimplementing them in TypeScript.

| Level | Shows | Hides |
|---|---|---|
| 1 Outcome | entry events and terminal states, plus the outcome statement and policies | everything between |
| 2 Workflow | the operational sequence | decision nodes, folded into branch labels |
| 3 Decisions | the whole artifact | nothing |
| 4 Data | level 3 plus every signal each node reads, its source and its measured freshness | nothing |

**Folding is path-preserving.** If the full graph can get from A to B through hidden nodes, the
view keeps an edge from A to B carrying the labels it passed through. Two tests hold the line:
one asserts no reachable pair is ever lost, the other that no edge is ever invented. A view that
quietly drops a branch is a lie about behavior, which is worse than a busy canvas. Where several
routes fold onto the same pair they merge into one edge labelled `N paths`, because overlapping
lines with colliding labels read as one messy edge rather than as three.

The **level-4 lint** is the payoff. For every binding it measures, against the seeded
population, the share of shipments served a value older than the SLA the graph itself declares —
then flags bindings that promise `on_breach: fallback`, demonstrably go stale, are actually read
by someone, and whose readers declare no fallback on *that signal's* staleness condition.
Matching is per-signal, not per-node: a decision that falls back on ETA staleness has said
nothing about the freshness of the other three signals it reads. Nothing in the lint names a
signal or a defect, and on the hero capability it finds the seeded one on its own.

### Viewport

The canvas sets its viewport from the layout's exact bounds rather than calling `fitView`.
React Flow derives bounds from `node.measured`, which is never populated for fully-controlled
nodes with no `onNodesChange` to deliver measurements — its own Fit View button is inert for the
same reason. Computing the transform from the (deterministic) layout also makes the viewport
reproducible, so the same graph always screenshots identically.

## Provenance is a type, not a convention

```ts
type Provenanced<T> = { value: T; badge: 'Computed'|'Executed'|'Estimated'|'Mock';
                        formula?: string; numerator?: number; denominator?: number; n?: number }
```

API responses return `Provenanced` values; `<Provenance>` is the only component that renders one.
`/interpret` prose is stripped of numerals server-side before it reaches the client, so a model
cannot emit a number into a metrics panel even if it tries.
