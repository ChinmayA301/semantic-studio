# Event-driven extensions for Semantic Studio

This brief combines the event-driven micro-app thesis in Project Memory 02 with the Weekend, Connect, and logistics directions in Handoff 3. The recommendation is to use Semantic Studio as a **workbench for authoring and verifying behavior**, and to test a small portable decision contract across products. Each product owns its interface, deployment, data, and authority to act. A shared runtime earns its place only if two independent products need the same execution guarantees.

The first hosting extension is a [deployable micro-app service](../micro-host/README.md). It gives each published HTML app a separate shared document, a link, a finish credential, and an expiry. A Weekend poll exercises this anonymous hosting model. Persistent private groups and enterprise actions retain their own identity and storage requirements.

## Four product directions

| Product | User value and operating model | Candidate reuse | Product-owned capabilities |
| --- | --- | --- | --- |
| Semantic Studio | Build and inspect enterprise and agent workflows. Correctness, traceability and human oversight drive adoption. | Typed inputs, deterministic constraints, action bindings, fixture replay, evidence and visual inspection. | Authoring, workflow versions, execution trace UX and approval policies for configured tools. |
| Cultural mini-app engine | Give creators a format they can make and share in seconds while a conversation is active. Individual apps can be disposable. | Trigger and lifecycle contracts, synthetic context fixtures, render requests, result receipts, metric definitions. | Cultural research, humor, content format, design, asset rights, moderation, sharing, referrals and distribution. |
| Weekend | Help private friend groups complete outings. Build and ship the mobile PWA on its own path. | Deadline events, vote closure and fallback transitions, outcome records. | Invitations, groups, preferences, recommendations, ballots, consensus rules, maps, parking, memories and recap clips. |
| Connect | Help people coordinate around a shared activity or intention. Retention, trust, consent and group quality matter. | Activity lifecycle, participation requests and auditable state decisions if validated in Weekend. | Identity and trust, visibility and matching, attendance, communication, cancellations, disputes and moderation. |

**Creator experiment.** Start with one Vice City News Network format. A creator describes an in-game moment, receives a fictional breaking-news card, and can download, share, or remix the format. Character records and fictional radio are additional format hypotheses. Test them after measuring the first format. A shared fictional media universe could help creators reference one another, but each template needs its own voice. Use original assets, clear fictional framing and attribution. Begin with text input and deterministic image assembly. Add footage, voice and video where rights, render cost and creator demand justify them. World Cup, film releases and meme cycles are additional context adapters. Homestead still needs a defined interaction.

The distribution hypothesis is **10,000 genuine users in 24 hours**. Count qualifying distinct visits with an explicit bot and repeat-visit rule, then measure creation starts, outputs completed, confirmed referrals and return usage. Separate download or share-button clicks from measured audience referrals. Recruit creators for the initial test, use tagged links, and compare cohorts. A repeatable creator-to-audience-to-creator loop is a stronger result than one spike. Premium formats, sponsorship and usage-based generation are pricing hypotheses for sustained use.

**Weekend and Connect.** Ship private groups, a weekly shortlist, votes and a fallback first. Include at-home options. Keep itinerary, maps, memory and recap features behind actual usage signals. Connect can later support four explicit modes: private circles, filling an existing group, public activity matching and separately opted-in activity-based dating. Professional event discovery, small-group conversations and contact sharing fit as a separate event context. Keep LifeOS and behavioral personal intelligence outside the architecture.

## What to share

The smallest common unit is **a versioned transition decision**. A trusted host normalizes an event, reads an entity snapshot, checks a rule and receives an accepted or rejected decision with evidence. Each domain defines its own entities, states, event data and rules. The common vocabulary is intentional: logistics exceptions, group plans and media drafts can use the same contract without using the same tables, identities, approvals or user interface.

| Layer | Share now | Extract only when demonstrated | Domain owner |
| --- | --- | --- | --- |
| Semantic definition | Event envelope, entity references, states, transition IDs, schema validation and fixture format. | Authoring UI for event/state transitions and compiler targets. | Entity relationships, goals, domain schemas, guard policies and success measures. |
| Behavior execution | Pure guard and transition evaluation, evidence shape and a proposed action identifier. | Transaction adapter, scheduling, durable retries and approval interfaces based on recurring concrete needs. | Identity, authority, database, effects, reconciliation and incident response. |
| Experience generation | Existing Studio form/output renderer for internal inspection. | Small proven widgets such as polls, output cards and share exports. | Creative formats, mobile PWA flows, private group coordination and domain-specific UX. |
| Domain context | Adapter conventions for mapping source input into typed events. | A reusable adapter only when a second integration needs it. | Cultural calendars, local inventory, group data, matching signals and ERP schemas. |
| Distribution and feedback | Define how to measure an accepted outcome and where a receipt comes from. | Proven publishing, referrals and experiment tools. | Hosting, privacy, analytics consent, distribution, retention and commercial model. |

```mermaid
flowchart LR
  A["Creator: generate card"] --> H1["Creator app host"]
  B["Weekend: vote deadline"] --> H2["Private group host"]
  C["Logistics: reviewer decision"] --> H3["Operations host"]
  H1 --> D["Same decision contract / library"]
  H2 --> D
  H3 --> D
  D --> O["Decision, next state, proposed action, evidence"]
  O -. "returns to calling host" .-> H1
  O -. "returns to calling host" .-> H2
  O -. "returns to calling host" .-> H3
```

The diagram represents code reuse inside each host. Each host has its own storage and credentials. Use temporary creator session and artifact identifiers in the anonymous app. Weekend needs authenticated group membership, scoped invitations and private plan history. Connect needs independent consent and visibility checks for each context. Public and dating experiences never inherit private membership, location, media, availability or communication access. Before stranger participation, implement verification, participant approval, reporting, moderation and reconciliation. Consider attendance signals, optional introductions and deposits only when their value and operational requirements are understood. Keep safety reports confidential and reliability signals private. Avoid public scores or review walls for individuals.

## Versioned behavior contract

A definition carries an ID, version, intent, entity type, states, event schemas and transitions. A transition declares `from`, `on`, `to`, an optional Boolean guard and an optional logical action ID. A snapshot pins the definition and contains scope, entity identity, current state and revision. Relationships remain in the host's domain database. Guards receive only validated facts prepared by the host. When multiple transitions match the same state and event, exactly one guard must pass. Overlapping guards produce a rejection.

The local experiment uses an event with `id`, `scope`, `entityType`, `entityId`, `expectedRevision`, `type` and `data`. A production adapter would also attach trusted source, actor, versioned event schema, occurrence and receipt times, and correlation and causation IDs. Keep delivery IDs stable through retry. Include scope in deduplication and entity lookup. CloudEvents is a candidate wire format once there is an external interoperability requirement. The local envelope is specific to this experiment. [CloudEvents specification overview](https://cloudevents.io/).

Example declarations, shortened from the runnable definitions:

| Definition and trigger | Transition and guard | Proposed action and observable outcome |
| --- | --- | --- |
| `creator.news-card` · `creator.generation-requested` with a short clip description | `draft → render_requested`; description schema validated | `render_fictional_card`; a separate renderer receipt advances to `ready`. |
| `weekend.close-vote` · `weekend.vote-deadline-reached` with tallied votes | `voting → fallback_pending` when `votes < quorum` | `suggest_private_fallback`; acceptance of the fallback remains a group decision. |
| `logistics.exception-review` · `logistics.reviewer-accepted` | `awaiting_review → update_pending` when the host supplies an authorized reviewer fact | `record_approved_exception`; an operations receipt advances to `resolved`. |

```ts
{
  id: 'request_fallback',
  from: 'voting',
  on: 'weekend.vote-deadline-reached',
  to: 'fallback_pending',
  guard: 'votes < quorum',
  action: 'suggest_private_fallback',
}
```

Runnable definitions, payload schemas, and explicit rejection reasons live in [the experiment](../experiments/event-behavior/). Run `npm run experiment:events`. The existing schema validator and expression evaluator do the validation and predicate evaluation. The three examples run in memory and print decisions. The revision check models a decision precondition. It has no durable atomicity, and the scope and reviewer checks cannot authenticate events. A production host must derive those facts server-side, keep the workflow action registry private, and repeat authorization before execution.

For a durable host, treat receiving the event, checking the expected revision, updating state and storing any action request as one transactional operation. A separate dispatcher uses an effect-specific idempotency key and records a receipt or a terminal failure. External calls may have succeeded when the response is lost. Where an endpoint offers no idempotency mechanism, reconcile before retrying a consequential action. Versioned migrations must explicitly handle entities pinned to older definitions. Store a minimal trace with event and definition IDs, prior revision, transition, reason, action and receipt references. Keep raw payloads separate with domain-specific access and retention. Use historical facts and recorded receipts for replay, with external tools disabled.

```mermaid
sequenceDiagram
  participant A as Domain adapter
  participant H as Product host
  participant D as Decision function
  participant S as Host database
  participant X as Action dispatcher
  A->>H: Normalize and authorize event
  H->>D: Event + pinned snapshot + allowed facts
  D-->>H: Reject or propose transition and action
  alt Accepted
    H->>S: Dedupe + compare revision + write state and decision
    opt Action proposed
      Note over H,S: Write action request in the same transaction
      S-->>X: Pending action request
      X->>X: Recheck authority and reconcile idempotency key
      X-->>A: Authorized result or failure receipt
    end
  else Rejected
    H->>S: Record permitted rejection evidence
  end
```

## Integration with the existing repository

The compiler lab already compiles typed semantic programs to IR and conventional TypeScript, with fixtures and change-impact tests. The workspace has a different versioned workflow manifest, dependency evaluation, schema-checked model/tool calls, and streamed events. Live studio compiles a React frontend from that manifest and follows execution. Browser run history and the in-memory guided pause are suitable for inspection and demos. They do not establish durable ingestion, scheduling, replay or authenticated approval.

1. Keep the current workflow manifest as the action/workflow format. Keep domain events separate from the existing `run.started`, `step.output` and other execution telemetry.
2. Start with the files in `experiments/event-behavior/` and fixtures in `tests/event-behavior.test.ts`. These define candidate semantics without changing the existing app or API.
3. For the logistics proof, map an approved action ID to a reviewed `studio-workflow/1` definition in the host allowlist. Pass the case ID and pinned approval reference as typed inputs. Check the approver, scope, version and digest of the specific action. Attach the domain event and decision IDs to the run trace without exposing sensitive payloads. Use the current runner in demo mode first. Verify that a direct request, changed proposal or stale approval cannot cause an effect.
4. Compare the declarative decision to equivalent direct TypeScript, then try generating a TypeScript reducer if authoring or portability matters. Reuse the same fixture and trace contract. A rich statechart library is only useful if examples need hierarchy or parallel state regions.
5. Add the event-to-trace projection in Live studio after the first workflow link runs. Show incoming event, state before/after, guard result, approval scope and eventual receipt. A generated frontend can form an internal operations view. Product frontends retain full control of their experience.

Keep the Studio repository modular and deploy each experiment independently. Current layout:

```text
semantic-studio/
  src/core/, src/compiler/        existing semantic program language and compiler
  src/workspace/, server/        existing workflow authoring and execution
  experiments/event-behavior/   candidate pure decision contract and examples
  tests/                        reference fixtures and negative cases
  docs/                         product context, architecture and evidence
```

If reuse is proven, extract the pure contract and compiler to one versioned package with no React, persistence or provider dependency. Creator, Weekend and Connect can then import a pinned version in their own repos. Keep connectors with product hosts unless a shared integration justifies an adapter package. Running a central event service introduces an availability and trust dependency for all products, so require evidence of an operational need first.

## Technology choices

| Need | Start with | Buy or adopt when |
| --- | --- | --- |
| Editable state decisions | TypeScript functions and existing JSON Schema validation and safe expressions. Compare equivalent handwritten code. | Evaluate XState when nested, timed or concurrent state regions are needed. [XState state machine docs](https://stately.ai/docs/xstate/v5/machines). |
| Persistence and deadlines | In-memory fixtures in Studio. For a real host, use its existing database and schedule `deadline.reached` through a host job with a stable idempotency key. SQLite fits a single local writer. Use managed Postgres for a deployed PWA needing concurrent membership and vote updates. | Adopt durable workflow infrastructure when operations need resumable waits, retries and handling of external failures across process restarts. Evaluate Temporal for that workload. [SQLite transaction model](https://www.sqlite.org/lang_transaction.html), [Temporal documentation](https://docs.temporal.io/). |
| Product interfaces | Commodity web/PWA hosting and each app's own React or conventional web frontend. Use Studio for authoring and evidence. | Adopt reusable UI components once the same interaction has worked in two products. Keep design/branding product-owned. |
| Media and distribution | Local template rendering for a share card, temporary object storage when needed, link attribution, and small privacy-aware measurement. | Buy rendering/transcoding capacity and established identity, payments or moderation services where operational load justifies them. Retain the access policy and product data model. |

Ordinary frameworks and AI coding agents will likely build the first product fastest. Workflow engines solve operational durability and general UI libraries solve presentation. Studio's potential advantage is the workflow from **change a versioned policy → preview its behavior → inspect execution evidence → reuse the test across implementations**. If maintaining semantic specifications and code duplicates effort or if evidence is rarely inspected, conventional application code plus fixtures is the stronger option. A developer product should be justified by repeated demand for authoring and debugging, not by the scope of the shared engine.

## Proof plan and decision gates

| Priority | Independent deliverable | Exit evidence |
| --- | --- | --- |
| Now, in parallel | Ship a single no-signup creator format and the Weekend private-group MVP through their normal stacks. Use the three checked-in fixtures to agree on the behavior boundary. | Creator can finish and share in seconds. A group can close a vote and confirm a plan. Neither release depends on Studio. |
| First integration | Connect the logistics fixture to an existing Studio workflow with a mock action, explicit review, and an evidence trace. | Compare accepted, declined, stale, duplicate and out-of-order cases. Kill and restart the host during an approval and during a pending effect. Verify no unauthorized effect and reconcile lost receipts. |
| Second integration | Move one real creator transition and one real Weekend transition behind the same contract as parallel experimental implementations. | Replay the same acceptance cases against the existing product code. Test privacy, duplicate delivery and competing events in the Weekend host. Compare engineering cost with the same product features and tests. |
| Extraction decision | Publish a shared package only after the independent integrations validate measurable savings. Evaluate Connect privately as demand for public activities emerges. | At least two products benefit and can still release alone. Public/dating requires separately tested consent and safety operations. |

Before each comparison, write the scenarios and expected outcomes, freeze the scope, and record which AI tools and prompts were used. Compare handwritten product code against the smallest semantic implementation including its adapters, debugging and maintenance. Use a fresh builder or counterbalanced task order to reduce learning bias. Measure time to first correct run, time to patch two representative policy changes, time to diagnose a failed case, changed files and code/spec locations, and fixture parity. Measure p50/p95 render or decision latency, cost per completed output, and the clean restart, duplicate-delivery and authorization cases. Include time spent maintaining the abstraction. Separate the event decision cost from model calls, rendering and provider latency.

A proposed extraction gate is **25% less total implementation and change time in at least two domains** against the conventional baseline, with equal acceptance results, no extra persistent infrastructure and no material end-to-end latency regression. Agree per-product latency budgets before trials. If the data is noisy, repeat on a second policy change and report the raw measurements. The current experiment proves fixture compatibility only. It does not establish cost, performance, distribution or commercial advantage.

Product success measures differ. Creator needs completed outputs, creation latency, referred genuine visitors, remixes and repeat creator use. Weekend needs plans confirmed and completed, time to decide and returning groups. Connect needs safe successful activities and repeat participation, with safety and consent incidents tracked separately. Logistics needs correct decisions, audit completeness, review time and reconciled effects.

**Risks.** False reuse hides domain complexity and can lead to one slow launch path. Hard-code the first creative format where that saves time. Model outputs introduce variable cost, latency and content risk. Start with deterministic templates and record cost per completed asset before expanding. Group identity and consent errors can expose sensitive relationships. Keep authorization and storage in the domain host. Enterprise audit work can expand into a compliance platform before there is customer demand. Test one mock action and one real policy change first. Release-window virality can be a one-off and does not imply willingness to pay. Separate creator retention and purchasing experiments from a launch spike.

**Long-term thesis.** Keep the event and experience infrastructure internal while testing distribution and product fit. If multiple teams repeatedly need to edit, replay and explain behavior across independently deployed apps, offer Studio as a developer-facing authoring and evidence workbench with portable output. Its strongest candidate is the ability to inspect why a policy produced a result and change it with tests intact. Shared hosting or orchestration would require separate evidence.
