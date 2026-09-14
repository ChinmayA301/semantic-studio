# Workflow applications

Semantic Studio now includes a working frontend layer. Open **App interface** on any workflow to preview its app; **Customize interface** changes titles, field labels, and output components. **Open app** opens `/app/<workflow-id>` without the editor panels.

A workflow's optional `ui` specification binds form fields to its `inputSchema` and components to its named `outputs`. Without a specification, Studio infers a basic interface. The same server runner executes the form submission, so constraints, dependencies, bounded agents, and connection behavior remain shared with the graph.

Supported fields: text, multiline text, numbers, booleans, string enums, and JSON objects/arrays. Supported results: text, JSON, tables, metrics, meeting cards, and task checklists. The editor exposes label and output-component customization; advanced input widgets and linked-app bindings are available in Structure and agent proposals.

A meeting card accepts `title`, `start`, `end`, and optional `id`/`agenda`. Its calendar download creates an actual UTC `.ics` file. Downloading never sends invitations or changes a calendar account. Task checkmarks persist in this browser and do not update a task service. Export app downloads the workflow plus its interface specification as JSON; it is not a separately bundled website.

## Everyday demonstration

The new example is supplied in `demos/everyday-assistant.proposal.json`. Start a **New** workflow, expand **Import agent proposal**, paste the file, validate it, and apply the proposal. This installs a main workflow and its linked post-meeting workflow. The import path is for proposals authored by an external coding agent; it performs local validation and does not pretend to call a model. Studio's existing **Propose** action calls the configured model provider when credentials are available.

1. **Email to meeting:** paste a meeting request and duration. The flow checks duration, extracts the request, checks availability, requires an open slot, and invokes the calendar creation connection.
2. **Meeting notes to actions:** after the meeting, follow the app's action button. Meeting ID/title are bound into the next app; supply notes or a transcript. A notes agent summarizes decisions, an action agent extracts commitments, and the task connection receives the tasks.

Try a duration of 90 minutes to observe a real constraint failure before the calendar operation. Set it back to 30 to complete the demo. All model and service responses in demo mode are fixed fixtures; changing the email or notes does not generate new model responses. Deterministic validation and dependency execution are real.

Three disabled connection definitions are included: `calendar_availability`, `calendar_create`, and `task_sync`. They declare HTTP JSON contracts, not provider-specific Google/Microsoft integrations. Point them at compatible APIs/adapters (or configure an MCP operation with the corresponding contract). Configure server-side credentials and deliberately enable live writes before using Live mode. Existing saved connection definitions are preserved when new defaults are introduced.

## Boundaries

This is a local research prototype, with browser-stored app definitions and a loopback backend. App URLs work only where that browser has imported the workflow. There is no hosted app registry, authentication, multi-user access, production deployment, arbitrary React/CSS generation, WYSIWYG page builder, inbox watcher, meeting attendance bot, live transcription, or automatic cross-service identity resolution. Frontend submissions and workspace executions share browser-saved Run history. An app's **Inspect this run in Studio** link opens its exact workflow version, output, and step trace in the visual workspace.

The two-app design intentionally leaves time for the real meeting. It does not fabricate a transcript immediately after scheduling. Adding live services requires real account configuration; none were used in the recorded demonstration.
