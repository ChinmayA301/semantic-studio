# Semantic Studio

The [Wild AI checkpoint](docs/WILD_AI_CHECKPOINT.md) records the frozen demo, agent permissions and verification. The [post-event plan](docs/POST_WILD_AI.md) is conditional on builder interest.

Use [behavioral contracts and evidence](docs/BEHAVIORAL_CONTRACTS.md) to review repository decisions, test domain relationships, inspect changes outside the graph and export original compiler constraints.

For a Mac with the login services installed, use the [owner launcher and mission guide](docs/AGENT_WORKSPACE.md).

For the local combined build, start with the [unified workspace and architecture guide](docs/UNIFIED_WORKSPACE.md). Use `npm run workspace` after installing both sets of dependencies and building the original frontend.

Semantic Studio is a prompt-first agent workspace with a visual layer for understanding, editing, debugging, and demonstrating executable workflows. Describe an outcome or edit blocks; inspect the same workflow structure, connect external data and tools, and follow live outputs.

**Live studio** adds balanced source and frontend panes, actual React compilation, per-step execution controls, and progressively updated app results. See the [live workspace guide](docs/LIVE_STUDIO.md).

The original deterministic compiler and benchmark editor remain available as the **Compiler lab**. See [the workspace guide](docs/WORKSPACE.md) for prompting, agent orchestration, model setup, MCP, databases, ERP/cloud connections, live runs, and implementation limits.

The research question is: **Can programming move from directly writing implementation toward manipulating typed executable meaning?** This repository is a new local prototype. It does not depend on, modify, or build on `viz-dev`.

The [event-driven extensions brief](docs/EVENT_DRIVEN_EXTENSIONS.md) connects the compiler and Studio workspace to independent creator micro-apps, Weekend, Connect, and logistics. The runnable reference experiment exercises one event-to-state contract across three domains using `npm run experiment:events`.

The [micro-app host](micro-host/README.md) publishes self-contained HTML apps with a share link, shared SQLite state and automatic expiry. It runs locally or as a standalone container with persistent storage.

**GTA Creator Desk** puts the creator behavior experiment into a playable app. Make a fictional news card or build a recurring GTA VI criminal dossier from gameplay. Launch it from **Starting points**. [Creator desk source and build guide](micro-apps/gta/README.md).

## Desktop and editor

Use the [packaging guide](docs/PACKAGING.md) to build the macOS app or install the Cursor and VS Code extension. All entry points use the same local workspace. The [Wild AI blog](demos/wild-ai-blog.md) runs from the repository picker. See the [public preview releases](https://github.com/ChinmayA301/semantic-studio/releases) for installer files.

## Run locally

Requires Node.js 24, npm and optionally Make. Demo runs, the compiler lab, and local SQLite reads require no API key. Free-form prompting and live agent execution require a configured model; see [model setup](docs/WORKSPACE.md#configure-ai-prompting-and-agents).

```sh
make install
npm run dev
```

Open the localhost URL printed by Vite. `/` is the prompt-first workspace, `/editor` is the compiler lab, and `/results` presents the committed benchmark snapshot. The server binds to loopback. Nothing is deployed.

```sh
make test
make benchmark
make verify
```

`make verify` checks generated schema types, runs engine, orchestration, and connector tests, type-checks and builds the frontend, executes all benchmarks, and compares regenerated results, semantic projections, generated sources and SHA-256 manifests with their committed equivalents. It fails on any mismatch without overwriting results. `make benchmark` intentionally regenerates those artifacts; review and commit the diff.

Individual experiments are also available:

```sh
npm run benchmark:change
npm run benchmark:roundtrip
```

These commands use the same complete deterministic runner so the result snapshot never mixes experiments from different versions. `npm run benchmark` includes runtime/reference and generated-code equivalence.

## Compiler lab: what a Semantic Block means

A block is a stable-ID, versioned unit of typed behavior. Intent, contracts, executable logic, examples, evaluations, failure routes and constraint attachments form one structured AST. It is not a prompt that generates an arbitrary function body.

| Kind | Executable meaning |
|---|---|
| MODEL | Structured transformation with a declared model strategy and output contract. V1 uses a deterministic keyword mock. |
| FUNCTION | Output expressions in the safe expression language. |
| DECISION | Ordered Boolean conditions with an explicit final otherwise rule. |
| EFFECT | Simulated state-changing behavior returning an `EffectReceipt`. No external writes. |
| CONSTRAINT | An independently visible assertion checked before each attached target. A failed assertion prevents that target's execution. |

The compiler lab stays deterministic and reproducible offline after installation. Its MODEL blocks use keyword mocks and its EFFECT blocks remain simulated. The separate workspace supports configured live agent and connection execution, documented in [WORKSPACE.md](docs/WORKSPACE.md). Deterministic semantic blocks are compiled from declared semantics, without an LLM.

## Explore the compiler-lab demo

Open `/editor` or choose **Compiler lab** from the workspace.

1. Open **Support Refund**. The initial 5% tolerance intentionally passes 10 of 12 tests.
2. Select **three percent regression** in Evaluations. Observe the simulated refund, then select **WHY?** for skipped branches, input values, constraints and output provenance.
3. Select **Refund Decision**. In Logic, change rule 3 from `variance <= 0.05` to `variance <= 0.02`, then **Save changes**.
4. All 12 tests now pass. The inspector shows 12 potentially affected tests and downstream effects. **Semantic diff** compares the rule and regression counts across versions.
5. Open **Semantic text** to edit the same AST. **Apply to AST** validates and versions the change. Formatting normalizes; meaning is preserved.
6. Open **Generated** or **Execution IR** to descend into implementation. Both are read-only and exportable.
7. Select **Contract** zoom to connect typed ports. Drag nodes to change layout. **System** zoom groups capabilities; double-click a group to return to blocks.
8. Open FizzBuzz or Refund Eligibility, change a rule, click a failing case and repair it. Use **Input** for custom run values.
9. Run `make benchmark`, then open `/results`. **Recheck in browser** reruns the 48 shared fixtures against runtime, references and generated TypeScript; the CLI is authoritative for the complete artifact-producing experiment.

Add any of the five block kinds from the toolbar. New blocks begin with minimal valid semantics. Edit inputs/outputs/bindings in Contract; attach constraints reciprocally through semantic text (`MUST`, `APPLIES TO`, program `CONSTRAINTS`). The new-program control starts a one-block identity program. All tests, program inputs, output alternatives and graph topology can be authored through semantic text without editing conventional source.

Accepted edits append full AST snapshots to local browser storage. Invalid edits show validation errors and preserve the last valid AST. Transient input fields and unsaved text are drafts, not a second program. Export the AST to retain or share a file. Browser versions do not overwrite benchmark fixtures on disk.

## Architecture

```text
JSON Schema → generated TypeScript types
                    ↓
           canonical Semantic AST
           ↙         ↓          ↘
   semantic text   React graph   inspector
                    ↓
        schema + type + graph validation
                    ↓
         immutable explicit execution IR
              ↙                 ↘
    trace-producing runtime   TypeScript generator
```

- `schema/`: versioned program, block, evaluation and trace JSON Schemas. `npm run schema:types` derives TypeScript definitions; no independently maintained Python model.
- `src/core/`: expression parser/type checker, structured value validation, text projection, versioning, semantic diff and static impact analysis.
- `src/compiler/`: validation, topological compilation and TypeScript emission.
- `src/runtime/`: IR definitions and execution independent of React.
- `generated/`: readable emitted programs with semantic block IDs and a SHA-256 manifest.
- `benchmarks/basic-programming/`: five canonical JSON programs, normalized semantic text, shared fixtures and ordinary TypeScript references.
- `src/ui/`: graph, inspector and results interface.

The runtime never reads React Flow nodes. Edges bind output ports to input ports. Explicit external bindings connect program inputs. Constraints are scoped separately and cannot become ordinary data edges. Guards select branch blocks. Alternative program-output sources must produce exactly one active value. Missing required values, ambiguous outputs and constraint violations yield structured failures. Failure routes are dependency-ordered and cycle-checked.

Generated TypeScript contains native emitted expressions and control flow; it does **not** call the semantic interpreter. It shares contract checking, numeric checks, builtins and the deterministic mock helper with the runtime. This shared trusted base limits the independence of equivalence evidence. Exported generated modules expect the repository's `src/core/value` helper; they are not standalone deployment bundles.

## Language

See [docs/LANGUAGE.md](docs/LANGUAGE.md) for the exact grammar and supported expressions. `INTENT` is descriptive structured English; it is not automatically interpreted as executable rules. Changing an intent updates the AST and its history, but changing behavior requires changing a rule, expression or structured configuration.

## What the benchmark establishes

Read [benchmark-results.md](benchmark-results.md) and [benchmark-results.json](benchmark-results.json) for measured results. The runner validates each AST, compiles it, executes the exact shared fixtures against the runtime and reference, then executes generated TypeScript against those inputs. It also checks text and visual-edit round trips, injects one semantic mutation per task, and measures impact prediction against actual baseline execution paths.

Static prediction includes all tests that observe an output reachable from the changed block. It deliberately overestimates branch-specific effects. Precision/recall use tests that actually executed the changed block, not just failing tests. Reports separately list regressions and paths after the mutation. Timing is omitted from artifacts to make byte comparison deterministic; displayed runtime latencies are observations, not speed comparisons.

These fixtures do not prove general-purpose completeness or usability. See [LIMITATIONS.md](LIMITATIONS.md) and [docs/COMPETENCE_HYPOTHESIS.md](docs/COMPETENCE_HYPOTHESIS.md).

## Implementation references

The editor uses [React Flow custom nodes](https://reactflow.dev/learn/customization/custom-nodes) and [typed connection validation](https://reactflow.dev/examples/interaction/validation). Schema validation follows [Ajv's JSON Schema support](https://ajv.js.org/json-schema.html). These libraries provide infrastructure; the semantic language, compiler, interpreter, projections and experiments live in this repository.

## Success criteria for the prototype

Can someone implement, modify, test and debug the five benchmark programs without directly editing conventional source code?

The structured text, contracts, rules and graph controls support those operations on the five shipped programs. Browser acceptance exercised cross-projection regression and repair; this establishes a working prototype flow, not usability for every person.

Can an engineer descend through every abstraction and inspect the exact generated representation and runtime behavior?

AST export, immutable IR, read-only generated TypeScript, input/output provenance, constraint events and historical traces expose those layers. Shared helper functions remain inspectable in `src/core/value.ts`.

## Working frontend applications (v0.3)

Workflows now have an **App interface**: typed forms, result components, meeting downloads, task checklists, and linked follow-up apps. The graph and frontend execute the same workflow. See [App interfaces](docs/APP_INTERFACES.md), and import [the everyday assistant proposal](demos/everyday-assistant.proposal.json) to try email → meeting → notes → action tasks. The supplied demo is synthetic; live services require configuration.

Runs from the app interface are saved alongside workspace runs. Use **Inspect this run in Studio** to open its exact workflow snapshot and visual execution trace.

## Recorded everyday workflow demo

[Watch the narrated demo](demos/semantic-studio-demo.mp4) · [Walkthrough and setup](demos/DEMO-GUIDE.md) · [Import the example](demos/everyday-assistant.proposal.json)

The demo covers creation, validation, frontend customization, an input failure and repair, calendar download, and meeting-note conversion into task checklists. It uses explicitly labeled synthetic AI and service responses.

## Release information

Read the [accessibility notes](ACCESSIBILITY.md), [security reporting guide](SECURITY.md), and [notices](NOTICE).
