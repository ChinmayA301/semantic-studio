---
name: Semantic Studio
description: A restrained light laboratory workbench for inspectable workflows.
colors:
  accent: "#5753b8"
  accent-hover: "#474399"
  selected-border: "#675bbc"
  selected-surface: "#eeedf8"
  selected-text: "#51459b"
  canvas: "#f8f9fb"
  graph-canvas: "#f8f9fc"
  surface: "#fff"
  prompt-surface: "#fcfcfe"
  graphite: "#293245"
  muted: "#677285"
  line: "#e1e5ec"
  field-line: "#d8dde7"
  good: "#357255"
  bad: "#a23e43"
  app-accent: "#245b45"
  app-canvas: "#f7f8f5"
  app-ink: "#24342f"
  app-muted: "#56644f"
  app-description: "#5d6d63"
  app-panel-line: "#d8dfd6"
  app-field-line: "#cbd4c9"
  app-focus: "#6e997f"
  app-soft-green: "#eaf0e6"
  app-notice: "#f3eddf"
  app-notice-ink: "#66502a"
typography:
  title:
    fontFamily: "'Avenir Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "21px"
    fontWeight: 600
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'Avenir Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "13px"
  label:
    fontFamily: "'Avenir Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "12px"
  code:
    fontFamily: "'SFMono-Regular', Consolas, monospace"
    fontSize: "11px"
  app-title:
    fontFamily: "'Avenir Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "32px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-1px"
  app-description:
    fontFamily: "'Avenir Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "15px"
    lineHeight: 1.6
  app-output-label:
    fontFamily: "'Avenir Next', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "11px"
    letterSpacing: "1px"
rounded:
  code: "4px"
  field: "5px"
  button: "6px"
  node: "9px"
  app-date: "7px"
  app-panel: "10px"
  app-symbol: "12px"
spacing:
  compact: "8px"
  field: "10px"
  inset: "16px"
  panel: "20px"
  section: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.button}"
    padding: "8px 11px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "#455067"
    rounded: "{rounded.button}"
    padding: "8px 11px"
  button-text:
    backgroundColor: "transparent"
    padding: "5px 0"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.field}"
    padding: "8px 10px"
  navigation-active:
    backgroundColor: "transparent"
    textColor: "{colors.accent}"
  version-chip:
    textColor: "{colors.muted}"
    rounded: "{rounded.code}"
    padding: "2px 5px"
  connection-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.node}"
    padding: "25px"
  workflow-node:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.node}"
    padding: "13px 14px 0"
    width: "222px"
  app-button-primary:
    backgroundColor: "{colors.app-accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.button}"
    padding: "8px 12px"
  app-results:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.app-ink}"
    rounded: "{rounded.app-panel}"
    padding: "25px"
---

# Design System: Semantic Studio

## Overview

**Creative North Star: "Light laboratory workbench"**

A restrained technical editor uses pale neutral canvas, white tooling surfaces, graphite type, indigo selection, and quiet categorical colors. Graph geometry is the primary visual material. Borders group the interface, and decorative imagery has no role in this established editor world.

The workspace extension keeps this identity while composing a prompt builder, editable workflow graph, live output, and block inspector around one workflow manifest. Technical details remain readable and close to the controls they explain. The engineering editor retains its library, graph, inspector, and evaluation/trace areas; progressive disclosure through System, Blocks, and Contract remains specific to that editor.

The App interface extends this world into a quiet green Operate surface. It inherits Avenir typography and flat bordered tooling, while shifting attention to schema-driven forms and usable result components. The purple workbench remains the editing identity; green is scoped to the application and its interface controls. This is a code-led extension of the incumbent system, with no new image composition or identity tournament.

**Key Characteristics:**
- Pale canvas and flat white tools with thin dividing lines.
- Graphite text, restrained indigo selection, and quiet semantic status colors.
- Compact sans-serif controls with monospace contracts and output data.
- Explicit execution mode, named operations, and inspectable event history.
- Quiet green application forms with useful results and visible synthetic-data boundaries.

## Colors

The palette is cool and restrained; color explains selection, semantic kind, and execution state.

### Primary

- **Workbench Indigo** (`accent`): primary actions, active navigation, caret, and keyboard focus.
- **Deep Indigo** (`accent-hover`): primary action hover.
- **Selection Indigo** (`selected-border`): graph selection border and outline.
- **Pale Indigo / Indigo Ink** (`selected-surface`, `selected-text`): selected connection library entry.

### Secondary

- **Operate Green** (`app-accent`): application run and follow-up actions, navigation, and checklist accent; scoped to the App interface.
- **Focus Sage** (`app-focus`): the application's visible keyboard outline.
- **Soft Green** (`app-soft-green`): the app symbol and calendar-date month strip.
- **Synthetic Parchment / Notice Ink** (`app-notice`, `app-notice-ink`): the persistent execution-mode notice with explicit explanatory copy.

### Neutral

- **Cool Paper** (`canvas`, `graph-canvas`): application and dotted graph backgrounds.
- **Tool White** (`surface`): controls, graph nodes, inspector, and connection form.
- **Prompt Paper** (`prompt-surface`): subtle distinction for the prompt builder.
- **Graphite** (`graphite`): readable headings, node titles, and field values.
- **Slate** (`muted`): secondary explanations and metadata.
- **Hairline / Field Stroke** (`line`, `field-line`): panel divisions and input boundaries.

The App interface adds **Warm Paper** (`app-canvas`), **Forest Ink** (`app-ink`), **Olive Slate** (`app-muted`), and **Description Sage** (`app-description`). White form/results panels retain subtle boundaries through `app-panel-line` and `app-field-line`. Olive Slate keeps small required labels, result labels, task metadata, download caveats, and footer text readable.

Success and failure use `good` and `bad` alongside textual status and icons. Model, effect, and constraint kind labels carry quiet purple, green, and ochre accents in the implementation; these are categorical hints rather than separate brand accents.

**The Readable Selection Rule.** Selection adds a border or pale surface while retaining dark readable text. Graph node titles and form values use Graphite; muted text remains Slate. Preserve the corrected contrast instead of inheriting the engineering editor's selection treatment into workspace nodes.

## Typography

The interface uses Avenir Next with native system sans fallbacks. Contracts and JSON use SFMono-Regular with Consolas and monospace fallbacks. The pairing is compact and technical without making ordinary controls look like code.

Workflow titles use the `title` role; page headings grow to (27px), inspector headings use (17px), and node titles use (13px, weight 600). Body copy uses the `body` role. Labels typically use (12px); graph kind labels and port names use (9px), with uppercase kind labels and slight tracking. Support prose generally uses line heights between (1.55) and (1.7). Measurements and event times use tabular numerals.

The standalone App title uses `app-title`; mobile reduces it to (26px), and the embedded preview uses (25px). Its description uses `app-description`. Form and result headings use (17px), meeting titles (16px), result text (14px, line height 1.7), and metrics (40px). Output section labels use `app-output-label` in uppercase. App labels and buttons remain (13px); supporting text ranges from (10px) to (12px) with dark enough text on white or pale surfaces.

The Live studio source pane uses the existing monospace family at (12px, line height 1.75); console events use (11px, line height 1.7) and tabular elapsed times. Its heading uses (24px), with compact (12px) pane titles and (11px) source/version explanations. In the compiled preview, the application title uses (26px) and the operation-list heading uses (19px).

## Layout

The workspace has a thin application header, workflow title/action bar, then a three-column work area: prompt builder (270px), fluid graph/output area with a (300px) minimum, and inspector (290px). Its minimum height is (600px), with viewport-relative height above that. At wide widths from (1600px), side panels expand to (300px) and (330px). At (1120px) and below the columns tighten to (235px), a fluid (290px) minimum, and (260px).

The center has Flow, Live output, and Structure tabs, a pannable dotted graph, and a lower event stream (204px). Overview and Focus block controls recover graph context without shrinking every node into unreadability. Explicit left input and right output ports reveal data handoffs. Nodes follow dependency depth with horizontal separation; saved positions remain editable.

At (900px) and below, the inspector stacks beneath a prompt/flow pair. At (620px) and below, prompt, flow, and inspector stack vertically; the flow area remains (650px) tall, with a pannable graph. The Orchestration controls remain visible beneath the prompt on mobile. Only example shortcuts are hidden. Navigation wraps to a full-width row, action groups wrap, and long descriptions or JSON wrap or scroll within their own surfaces.

Connections and Runs use a centered container capped at (1160px). Connections pairs a named-operation library with an editing form; paired fields and the library stack on mobile. Compact spacing comes from short control padding and generous panel insets rather than card grids.

The standalone Operate view has a (66px) navigation bar and a centered body capped at (1180px), with (42px 28px) padding. Form and results occupy a (1:1.15) two-column grid with a (24px) gap; panels use (25px) insets. At (720px) and below the columns stack, the gap becomes (16px), body padding becomes (25px 16px), and panel insets become (20px). The mode notice and submission actions wrap. The embedded App preview stacks by default and becomes equal columns from (1600px). The interface customizer uses a (850px) maximum width and binding rows that stack below (720px).

Live studio pairs a left project-file rail (180px) with equal fluid source and frontend panes. A shared build/run console (205px) sits below both panes while the file rail spans their full height. The upper work area has a (560px) minimum height and otherwise follows the viewport. At (1000px) and below, the rail narrows to (145px). At (720px) and below, files, source, preview, and console stack in that order: files scroll within a (140px) maximum, followed by (400px), (620px), and (205px) areas. Mobile navigation and its header use content-sized height, keeping wrapped navigation inside the header. Code and event history scroll inside their own panes. The compiled preview uses a single-column form, operation list, and results sequence. This composition is specific to Live studio; see [.impeccable/live-studio.md](.impeccable/live-studio.md).

## Elevation & Depth

Flat surfaces, pale tonal changes, and thin borders establish depth. The workspace uses no decorative shadows; graph controls explicitly remove their default shadow. Selected nodes use a colored border and outline. Keyboard focus uses a (2px) indigo outline with a (3px) offset.

Execution motion has a purpose: the active node displays a spinner, incoming edges animate, completed paths retain a green stroke, and explicit state text remains visible. Reduced-motion preference removes spinner and edge animation, disables transitions, and restores automatic scrolling behavior. Ordinary button background/border changes take (0.15s).

The App surface retains flat white panels without added shadows. Its focus outline uses Focus Sage at (3px) with a (3px) offset, including the results section when completion moves keyboard focus there. A polite live status announces processing, completion, and failure; animation is not the only cue.

Live studio retains flat bordered panes and a visible (2px) keyboard outline with (2px) offset. Its selected project file receives a pale indigo fill. The preview pairs a sage outline and pale fill for the source-linked operation, explicit status text for execution, and a sticky next-step strip within the iframe. No decorative motion or simulated build animation is introduced.

## Shapes

Controls use small, gentle corners: fields and graph-view controls follow `field`, ordinary buttons follow `button`, and nodes and connection forms follow `node`. Code blocks and version chips follow `code`. Tabs remain flat with square edges and a thin active underline. Borders and modest corners make editing boundaries apparent without making each panel an elevated card. Graph handles are small circular ports, distinct from the rectangular information surfaces.

The App extension retains the established field and button radii, adds `app-panel` for its two main panels, `app-date` for calendar date tiles, and `app-symbol` for the square title icon. Quiet border divisions separate output sections and checklist rows rather than creating a card for every item.

Live studio uses one gently rounded outer workbench (7px) with thin internal dividers; code and preview panes keep square internal edges. Its buttons have (5px) corners. Runtime operations use separated rows and small circular numbered markers (24px), replacing the marker with a check on completion.

## Components

### Buttons

Compact, readable actions use primary indigo fill for the consequential local step and white bordered secondary controls for supporting actions. Primary hover deepens the indigo; secondary hover adds a pale neutral fill and clearer border. Text actions have no enclosing border. All interactive controls retain visible keyboard focus. Disabled controls lower opacity and stop interaction.

### Inputs / Fields

White, thin-stroked fields use dark values and indigo focus. Labels sit above fields, with short explanations near the relevant control. The prompt textarea joins its submission footer into a single bordered composition. JSON editors use monospace, explicit update actions, and inline parse errors. Error and success notices combine colored text, a pale matching background, and clear copy.

### Navigation

Workspace, Connections, and Runs form the primary navigation; the engineering editor is a separate link. Active tabs use indigo text and a bottom rule. The connection library uses named operations, icon cues, a pale-indigo selected row, and setup status beneath the name. Mobile primary navigation remains visible on its own row.

### Chips / Status

Version chips are small outlined labels. Execution dots, node icons, and colored states supplement text. Demo and live modes are named in the run selector, action label, output view, event stream, and explanatory footer. Demo connection tests explicitly say fixture only; live tests explicitly say execute call. A configured connection remains labeled unverified until an actual test provides evidence; a saved configuration does not imply successful execution.

### Workflow Nodes

A white node presents semantic kind, dark title, short intent, named input/output ports, and a footer for status or execution bounds. The five semantic kinds are retained; input/output boundaries are separate graph endpoints. Selection outlines the node without sacrificing text contrast. Running, completed, failed, skipped, and stopped states come from run events. Running adds a pale tint and spinner; completed and failed states use clear border/icon cues. Skipped nodes are subdued. The graph is an editable projection of workflow data, not a decorative diagram.

### Prompt / Flow / Inspector

The left builder exposes prompt scope, an editable request, generation status, and review/apply controls for proposals. Orchestration exposes sequential execution or a bounded parallel-step limit. The center switches between flow geometry, formatted output values, and structure. The right inspector groups Purpose, Data, Logic, and Run tabs so model instructions, bounded turns, tool access, contracts, conditions, and execution records remain discoverable without displaying every field at once.

### Named Connections

The connection form edits one named operation identified by a stable ID. API, MCP, database, ERP, and cloud categories share a consistent form; transport reveals HTTP, MCP tool, or SQLite fields. Enablement and write/tool-call permission are separate labeled controls. Contracts and demo data use progressive disclosure. Save connection and Try this operation are visibly separate steps. Provider setup is explicit, and the demo/live test selector sits beside Run connection.

### Outputs / History

The event stream is a compact timestamped list, with actionable rows opening the corresponding block's Run tab. Numeric outputs receive larger tabular text; objects and arrays retain structured data presentation. History identifies its mode and version, preserves run snapshots, and presents locked inspection. Engineering measurements from committed artifacts remain visually distinct from live editor tests; generated source remains read-only.

### App Interface / Operate

The App tab offers an embedded preview, Customize interface, and Open app. The customizer edits the title, description, submit label, field labels, output labels, and output widget choices. Input types follow the workflow schema. Outputs map to the supported text, JSON, table, meeting, tasks, or metric components; incompatible values fall back to structured JSON. This is a bounded interface specification, not arbitrary generated screen code.

A persistent notice explicitly identifies Synthetic demo fixtures or Live execution and explains the effect boundary. Form errors remain visible alerts, fields disable during execution, and Stop remains available. Completion places focus on the named results region and announces readiness. Before execution, the results panel describes what the workflow will prepare.

Meeting results pair a calendar-date tile with UTC timing, agenda, and an ICS download. The nearby caveat states that downloading does not send invitations or sync a calendar. Task results use labeled checkboxes, owners and due dates, a strikethrough plus check mark on completion, and a visible browser-local progress caveat. Checklist changes do not imply external task synchronization. The activity trace remains collapsed until requested. A configured follow-up action binds output data into a linked workflow's input and opens its app; missing local workflows show an error. Standalone app URLs use the current browser's saved workflows.

### Live Studio / Source and Runtime

The file rail groups the editable `workflow.json`, generated source, and compiled output. Source labels explicitly distinguish the manifest from read-only generated files; a selected file can be downloaded. The manifest has Apply & build and Discard controls, validation alerts, and visible saved/unapplied state. Building or running disables manifest editing. Rebuild is unavailable while a run, build, or unapplied draft is active. Preview version text identifies stale output while retaining the previous successful frontend.

The frontend is an actual compiled React bundle loaded in an iframe. Fixed source templates wrap the existing schema-driven application renderer, and generated step modules contain workflow data interpreted by the Studio runner. This is inspectable generation within a bounded workflow model, not arbitrary frontend authoring. Selecting step source highlights its operation in the frontend; View source selects the matching step file. Follow execution selects step files from actual runtime events and can be disabled.

The compiled preview defaults to Pause before each step. Watch it work exposes ordered operations, intent, textual status, completed-step counts, and per-step values; object data remains behind disclosure controls. Run next step advances a waiting operation, while Stop remains available during execution. Available output bindings appear incrementally as Results so far, with an explicit partial-results label until completion. Final results retain the existing widget mapping, mode notice, keyboard focus, and external-effect caveats.

The lower console renders actual build and execution events with source labels and elapsed seconds. Its command input supports only `build`, `clear`, and `help`; help explicitly identifies the console as not an OS shell. Build/preview failures remain visible alerts rather than successful-looking placeholder output. Surface-specific verification and finish disposition are recorded in the [Live studio brief](.impeccable/live-studio.md).

## Do's and Don'ts

### Do:

- **Do** preserve the light laboratory workbench, flat tooling surfaces, and graph-led visual material.
- **Do** keep dark text readable in selected nodes, fields, and connection rows.
- **Do** expose prompt, flow, output, and inspector as connected editing surfaces.
- **Do** retain mobile orchestration, mode controls, and access to graph navigation.
- **Do** label demo fixtures, live actions, setup status, and historical runs where users act or inspect results.
- **Do** use named connection operations, visible ports, and explicit execution bounds.

- **Do** scope Operate Green to the App surface while preserving the purple editing workbench.
- **Do** retain the synthetic notice, calendar and checklist caveats, results focus, and polite completion announcement.

### Don't:

- **Don't** add decorative imagery, dramatic shadows, or a replacement brand palette to this editor.
- **Don't** imply successful external execution from fixture output or configuration alone.
- **Don't** hide execution state solely in color or motion.
- **Don't** force desktop columns onto mobile or hide essential orchestration controls to fit them.
- **Don't** describe bounded schema/widget mapping as arbitrary UI generation or local downloads and checklists as external integrations.
