# Prompt-first workspace

Semantic Studio now has an agent workspace at `/` and the original deterministic compiler lab at `/editor`. The workspace lets people describe outcomes, inspect the resulting structure, configure connections, and follow actual runs. The compiler lab remains available for inspecting typed semantic programs, generated TypeScript, constraints, benchmark evaluations, and historical WHY traces.

## Start

Use Node.js 24 and `make install`, then `npm run dev`. The app and its local API share the loopback server. `npm run build && npm run preview` also serves the local API; serving `dist/` alone only serves the frontend. Nothing is deployed.

Choose a starting point:

- **Support operations**: two agent roles, an amount constraint, deterministic routing, and an ERP output operation.
- **Research and review**: SQLite memory → researcher with optional MCP search → reviewer → cloud output.
- **Inspect agent memory**: an actual local database read that works in live mode without a model API key.

**Demo** mode uses fixed illustrative model outputs and connection responses. Deterministic rules still execute against the supplied input. Demo agent text does not adapt to changed inputs. Events explicitly identify fixtures; no model or remote tool is called.

**Live** mode invokes the configured provider and enabled connections. Required connection configuration is checked before execution. Missing configuration fails explicitly; live mode never silently falls back to fixtures.

## Configure AI prompting and agents

Copy `.env.example` to `.env.local` and set `OPENAI_API_KEY` and `OPENAI_MODEL` to a Responses API model available to your account. Restart the server. Never prefix secrets with `VITE_`; Vite exposes such variables to the browser. The app only receives the configured status and model name, not the key.

Prompt the whole workflow, or select a block and choose **Selected block**. A useful request describes:

1. The outcome and input fields.
2. Agent responsibilities and required tools.
3. Deterministic rules and constraints.
4. Output fields and destination connection IDs.

Example: “For support operations, route billing amounts above $250 to specialist review. Keep the rest of the workflow unchanged.”

The provider returns JSON containing a complete workflow proposal and summary. The server validates it against the workflow schema, validates embedded semantic programs and expressions, and rejects cyclic or missing dependencies. A block-scoped proposal must preserve all content outside that block. The client shows a proposal, including the full proposed structure; **Apply proposal** records a new version. Applying a proposal never executes it. A stale proposal cannot overwrite intervening edits.

The provider uses JSON mode plus local schema validation, not a claim that every first response will satisfy the schema. Invalid or incomplete responses and refusals preserve the last valid workflow. There is no hidden model-backed repair retry or unbounded planning loop.

## Connections

Open **Connections**, select or create a named operation, define its contracts, and save. Workflows reference a connection by ID. The model cannot edit server connection settings or choose a new endpoint at runtime.

| Transport | Implemented behavior | Limits |
|---|---|---|
| HTTP JSON API | GET query parameters or JSON POST/PUT/PATCH/DELETE body; optional bearer token from a named server environment variable | One configured URL and method per operation; redirects rejected; JSON objects expected, arrays wrapped as `{data: [...]}`; no OAuth flow or arbitrary authentication scripts |
| MCP Streamable HTTP | Initialize, negotiate protocol/session, send initialized notification, invoke a configured tool, parse JSON or SSE response, close session | No stdio, old SSE transport, sampling, elicitation, discovery UI, resumability, or automatic tool-call retry; an interrupted response is a failure |
| SQLite | Local persistent `memory` table; prepared SQL with bound positional parameters; database files confined to the studio data directory | Local SQLite only; native PostgreSQL/MySQL drivers are not included; use their HTTP API or an MCP operation |

Database, ERP, and cloud are categories, not claims of native vendor integrations. Their HTTP endpoints can be configured as named operations. An ERP or cloud service that needs OAuth, request signing, custom payload transformation, or a native SDK requires an adapter extension. `invokeConnection` is the server-side transport boundary for that extension.

**Enable** makes an operation eligible for live use. **Allow external actions** is additionally required for non-GET HTTP requests, every MCP tool invocation, and database writes. MCP annotations are not used to grant write permissions. Read-only SQLite connections open the database read-only and only accept SELECT statements. Enabling a connection does not mean it has been verified; **Run connection** tests the saved operation. Its mode selector explicitly separates fixtures from real calls.

Connection authentication fields contain environment variable names, never secret values. Connection definitions persist under `work/studio/connections.json`, excluded from Git. SQLite files live under `work/studio/`; the local `memory` table is initialized automatically. A process-level `STUDIO_DATA_DIR` can relocate this data. No credentials, customer records, or test memory databases are included in the source archive.

The local memory schema is:

```sql
CREATE TABLE memory (
  id INTEGER PRIMARY KEY,
  content TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
```

`agent_memory` reads recent rows. `memory_write` stores a supplied observation using `INSERT INTO memory(content) VALUES (?) RETURNING id`; input is `{"params":["observation text"]}`. Write access starts disabled.

## Agent orchestration

The workspace manifest has the same five kind names, with explicit workspace semantics:

| Kind | Workspace execution |
|---|---|
| MODEL | Configured Responses API call with role instructions, output contract, optional connection tools, and a turn limit; fixed fixture in demo mode |
| FUNCTION | Safe expressions, or an embedded canonical semantic program through its compiler and interpreter |
| DECISION | Safe expressions that produce named routing values; downstream steps can have Boolean run conditions |
| EFFECT | A named connection invocation; fixed connection fixture in demo mode |
| CONSTRAINT | Boolean predicate over bound inputs; anything other than `true` fails the step |

Dependencies derive from data bindings. `dependsOn` adds explicit sequencing. Independent ready steps run in batches of up to the selected concurrency (1–4). A batch settles before the next starts. Each agent gets only its selected, configured tools; the server validates tool arguments and results. Agent instructions plus previous outputs coordinate researcher/reviewer or other specialist handoffs.

Limits are 40 workflow steps, 6 model turns per agent, 12 tool calls per agent, 30 seconds per remote connector, 120 seconds per model request, and 5 minutes per run. The agent cannot execute additional tools after its final permitted model turn. There is no dynamic agent spawning, self-modifying running workflow, durable queue, scheduler, automatic retry policy, compensation, or distributed execution.

Stopping aborts outstanding local requests and stops scheduling further work. An external action may already have completed. A failed step stops subsequent batches; independent operations already in flight are not rolled back. Attach required constraints as upstream dependencies of every protected action.

## Data boundaries and visual inspection

Every input binding is either a data reference or a literal:

```json
{
  "question": {"from": "input.question"},
  "findings": {"from": "research.findings"},
  "entire_result": {"from": "research"},
  "limit": {"value": 10}
}
```

Drag output ports to existing input ports to update bindings. The **all data** port binds the full output object. Add fields or sequencing dependencies in the Data inspector or by prompting. The input boundary owns the run input and its schema; the output boundary owns exported data bindings. These are manifest boundaries, not additional semantic block kinds. A downstream connection block delivers those outputs to another service or feature. The local run API can also accept input from another local application.

**Overview** fits the full graph; **Focus block** makes the selected block readable. Selecting a block exposes its purpose, instructions, data bindings, configuration, and observed events. Embedded semantic programs expose their exact IR and generated TypeScript under Logic. Arbitrary agent behavior and external services do not have generated deterministic TypeScript; their inspectable representation is the workflow manifest, bounded provider/tool loop, and recorded I/O.

Run events stream from the server as execution occurs. Agent events report model turns and provider-reported usage when available. Tool calls expose arguments and outputs. Live output renders final strings, numbers, JSON objects, and record arrays as tables. It does not fabricate streaming tokens or timing. **Presentation view** hides authoring panels for demonstrations. **Runs** opens the exact saved workflow version and event history read-only.

Workflow revisions and the last ten runs persist in this browser. Twenty undo snapshots are retained in memory for the current workflow. Export workflows and traces for portable records. These local stores are not a collaborative database, immutable audit service, or long-term backup.

## Local API

The same implementation powers UI and API use:

- `GET /api/studio/status`: model configuration status, connection definitions/readiness, limits.
- `GET /api/studio/schema`: canonical workspace schema.
- `POST /api/studio/plan`: `{prompt, current, scope?}` → validated proposal.
- `POST /api/studio/run`: `{workflow, input, mode: "demo" | "live"}` → newline-delimited JSON events.
- `POST /api/studio/connections`: save a complete named connection.
- `POST /api/studio/connection/run`: `{id, input, mode}` → operation response.

POST requests require `Content-Type: application/json` and `X-Studio-Client: workspace`. Host and Origin checks restrict the API to its local workspace. These are local-development boundaries, not production authentication. Do not expose this server publicly. Remote authentication, tenants, and public webhook ingestion are not implemented.

## Validation evidence

`make verify` runs 35 tests, TypeScript checks, the production frontend build, and all original benchmark equivalence/artifact checks. New tests cover full fixture workflows, constraint gating, dependency validation, concurrency, tool allowlists, bounded turns, provider output validation, scoped proposal rejection, HTTP request contracts, MCP JSON/SSE/session behavior, SQLite persistence/read-only access, origin checks, and cancellation.

Browser acceptance confirmed a complete support demo with visible outputs and step events, plus a real live SQLite read. HTTP/MCP transport and provider-loop tests use controlled response fixtures. No real model account, external MCP server, ERP, or cloud endpoint was configured or verified in this environment. End-to-end model generation quality and actual vendor interoperability remain unmeasured. The original 48-case correctness benchmark does not measure agent efficiency.

Implementation references: [Responses function calling](https://developers.openai.com/api/docs/guides/function-calling), [JSON mode and validation](https://developers.openai.com/api/docs/guides/structured-outputs#json-mode), [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).
