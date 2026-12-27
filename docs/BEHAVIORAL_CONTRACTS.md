# Reviewing behavior in a repository

A graph decides what to do. A separate contract records the outcomes a reviewer expects. Inspect the requirement, an incident, or a domain owner's examples before approving a proposal. Copying the current tests can preserve a shared mistake.

## Contract fields

In the repository workspace, define the contract and inspect the JSON. The initial generic proposal copies the graph's saved examples and suggests field types. Edit those suggestions before review. A contract covers one graph. Keep the source reference and the reason for each change specific enough for another person to verify.

| Key | Meaning |
| --- | --- |
| `source` | Human-readable origin of the requirement. Studio cannot authenticate its truth. |
| `entities` | Up to ten domain classes with distinct names. Each needs at least one input field. |
| `fields` | One entry per graph input, declaring its entity, type, and unit. Numeric fields can have inclusive `min` and `max`. Integers must be safe JavaScript integers. Unit labels support review. A number by itself cannot prove its unit. |
| `relationships` | Named, directed associations between distinct entities. Per source instance, `one` requires exactly one target and `many` requires at least one. |
| `checks` | One to forty protected examples. Each input and its expected result must remain pinned in the graph. Reordering is allowed. |
| `properties` | Up to twenty named implications. Every condition in `when` must match for `expected` to apply. Every applicable property must agree. A condition uses one field, a comparison and a literal value. Booleans support equality only. |
| `witnesses` | Up to twenty concrete inputs. Each requires an expected outcome from a check or property. A relationship requires at least one witness with explicit bindings. |

### A relationship the graph alone cannot establish

The worker example uses an independent fixture in [assurance.js](../apps/repository/public/assurance.js). It assumes retry counts above three can occur. If a caller imposes a hard limit, verify that limit upstream and adjust the contract and witnesses through review.

```json
{
  "input": {"idleSeconds": 60, "attempts": 4},
  "bindings": {
    "instances": {"Worker": ["w-1"], "Job": ["j-1", "j-2"]},
    "links": {"activeJob": [["w-1", "j-1"]]},
    "owners": {"idleSeconds": "w-1", "attempts": "j-1"}
  }
}
```

Change the owner of `attempts` to `j-2`. The values still look reasonable. Studio rejects the join because the active job is `j-1`. It also checks that all fields of one entity belong to one selected instance, every endpoint exists and no link is repeated.

This verifies a declared fixture. It cannot independently establish the origin of live values. For live evidence, the caller must supply trustworthy identities and links. Anonymous generated samples skip identity assertions. A protected live API probe requires bindings when relationships are declared. There is no automatic unit conversion, temporal reasoning, class inheritance or global ontology inference.

## Interpreting the results

The checker tries all pins and witnesses, seeds each property, samples around thresholds and bounds, and explores combinations up to 256 distinct inputs. A sample without an independent expected result is counted as uncovered. An unreachable property, a sampled contradiction or a missing protected pin blocks the contract check. The bounded search cannot prove completeness or find every contradiction.

On a passing baseline, Studio also makes isolated graph edits in memory. It changes comparison operators and thresholds, flips boolean tests and swaps adjacent rules. A mutation is caught if a sampled expectation fails. A survivor can signal a missing requirement or an equivalent edit. These counts describe the decision table and its sampled expectations. They do not measure mutation coverage of repository code.

The saved five worker cases detect eight of nine trial edits. The surviving change replaces “at least three” with “exactly three.” The independent contract tests 35 samples, including a witness at 60 seconds and four attempts. It catches all nine trial edits. The equality edit changes four sampled outcomes while preserving the five saved examples.

## Reusing the original compiler

[The bridge](../apps/repository/lib/semantic-bridge.mjs) emits a Studio V1 semantic program. It parses the exported text again, compiles it with the original TypeScript compiler, and executes the resulting instructions in the original interpreter. It uses typed ports and an ordered decision. A separate function receives the result through an explicit edge. Domain checks attach before the decision and the independent properties check the output after it.

For the worker fixture this produces six assertions. Two check integer bounds, one checks ownership and cardinality for the bound witness, and three check independent output properties. Anonymous samples have `bound = false`. Each evaluation also compares the returned value with the pinned or property-derived expectation and the editor's answer. The tiny IR fingerprint identifies a compilation for display. It is unsuitable for security decisions.

The bridge uses the installed Studio compiler and data-only expressions. It never imports code from a checkout. A successful cross-check establishes agreement for the sampled policy. It cannot verify the implementation of an arbitrary API, background job or deployed service. Keep repository tests and runtime evidence alongside this report.

Install the workspace root dependencies including `tsx` when using the compiler bridge. From the project root, run the focused tests with Node 24.

```sh
node --test apps/repository/test/assurance.test.mjs apps/repository/test/semantic-bridge.test.mjs
```

## How to use it

1. Open the repository draft and choose **Define contract** below the intent graph. Start with an independent reference. The suggested values are editable JSON. **Check proposal** previews counterexamples and the original compiler result. Expand the compiler result to download the typed `.semantic` program. The separate workflow export carries only the rules.
2. Enter a reason and **Submit for approval**. In **Team workspace**, invite a separate reviewer. They can open the same repository, choose **Review proposal**, compare the prior protections against the proposed snapshot and confirm the source. To request changes, leave the proposal unapproved and ask the host to revise it. Any replacement needs fresh review. Local invite identities do not prove that two different humans participated.
3. The host and reviewer can now inspect protected cases and the compiled constraints. Save a rule edit as a draft even if it fails. Approval of requirements does not approve an implementation. Missing or rewritten protected examples, failing obligations, changed intent or probe, unresolved proposals and failing checkout evidence block implementation review and local apply. Graph changes discard stale proposals. Each new run needs its own approval. The prototype does not carry obligations automatically across separate runs.
4. Open **Evidence**. Each row identifies its source. Declared links are supplied mappings. Inferred links use source patterns. Observed requests and spans are evidence for a particular run. Verified template bytes establish exact agreement of generated files and patches. Stale and unknown links need investigation. Unmapped Git changes include local tracked changes and non-ignored untracked files. Restricted paths may be counted without displaying names. The scan excludes changes inside nested submodules.
5. While the current workspace is visible the local checkout is sampled at five-second intervals. Draft events trigger updates. The server rechecks before and after model review and before apply. Arbitrary application files are never executed by that scan. A file mapped to a decision can still contain unrelated edits inside it. The external model review remains static. The new gate applies to repository graphs. The compiler lab and mini-app host have their own review mechanisms.

### Runtime and CI

For an approved run the generated directory contains `contract.json`, `contract.test.mjs`, `domain.mjs` and `checked.mjs`. Run `node --test decision.test.mjs contract.test.mjs` there with Node 24. The tests check a snapshot digest, protected samples and the supplied bindings. Add them to the project's normal CI if you adopt the generated module. No remote CI workflow is installed. Keep the generated artifacts and tests under normal code review.

Use `decideChecked(input, {bindings, units})` from `checked.mjs` in application code to enforce the input constraints and applicable output properties. The raw `decide` entry point remains available. Existing callers require explicit integration. `covered: false` means no protected pin or property defined an expectation for that valid input. Supplied `units` should map every field to its declared unit. An omitted unit map leaves the physical units unknown. Incorrect metadata can still misrepresent the data.

For a graph with a configured live API probe, the observed JSON object must contain the graph inputs and result field. Supply `bindings` at the top level for contracts with relationships and optionally `units`. For example, the worker input uses `{"idleSeconds":"seconds","attempts":"attempts"}` for units. A protected mismatch stays blocked through later successful responses at the same revision. Correct the draft or independently reapprove the requirement before observing again. Probe identities are tied to the approval, graph version and file edit count. A response does not establish which binary or service produced it.

The sampler also looks for counterexamples by combining earlier rule misses, a branch hit and the conditions in each property. This can reach multi-field collisions that a simple sweep misses. The input budget remains bounded. Every observed probe is checked against the applicable approved examples and properties even when it falls outside the generated sample set.

### Wild AI

The saved worker mission remains review-only. **Try regression** edits a disposable copy, uses the example contract and rechecks it with the original compiler. The counterexample, rule priority and removed pin are evaluated against the graph. The job test supplies synthetic ownership metadata. **Check simulated changes** injects an unrelated file and an adapter edit in memory and invokes the same evidence checker. Closing the dialog discards the experiment. It never signs a contract on the user's behalf.

### Discovering UI relationships over time

1. In a repository draft with a decision graph, include the relevant React component in scope. Review **UI state** under **Behavioral contract**. Studio parses scoped source with TypeScript. It suggests a relationship when a component renders a destructured prop alongside fields of local state populated with an awaited setter argument. A visible reset in an effect keyed by that prop suppresses the suggestion. The source scan works without launching the application.
2. Start your trusted application locally. As host, choose **Live flow → Observe local app**, enter its loopback URL and use the new browser window. Let one result settle, then change its context. Keep the window visible. The browser observer can discover matching markers even when there is no React hint or API probe.
3. Inspect **UI state** for the earlier agreement, a possible stale result and subsequent recovery. Check the actual screen. A displayed prior result might be useful if clearly labeled. Decide whether the application should clear, label or recompute it. Add a reviewed test or explicit contract when the intended behavior is known. Inferences never approve a change or independently block apply.

The observer samples the visible, same-origin top frame roughly every 180 ms. It compares typed integer markers such as revisions, steps, pages and builds in controls or headings with those in outputs or table headers. A unique pair in one region must agree for at least 350 ms to form a candidate. A persistent disagreement raises an advisory after 850 ms. Removing a result ends observation of that pair. Only observed agreement counts as recovery. Navigation, a long interruption and changes to the observed revision reset learning.

The timeline uses structural positions and numeric markers. It keeps up to 48 pairs and 48 events in memory. Field names from recent successful local JSON responses provide possible matches by value and type. These cannot prove data lineage. Up to 24 warning and recovery entries per observation can appear in the saved run activity, including marker values and route hints. Use trusted, non-sensitive local data. The observer does not capture screenshots for the timeline.

Coincidental equalities, DOM reordering and slow refreshes can mislead the observer. It can miss problems present on first load, values rendered only as free text, ambiguous duplicates, cross-region relationships and unvisited interactions. Source hints cover a subset of React patterns. The source scan and browser observations are separate evidence streams. Neither one proves that a particular component produced a DOM element.

For a browser test, run `SS_TEST_TEMPORAL_BROWSER=1 npm run test:repository` with Node 24 and Playwright Chromium installed. Set `SS_CHROME` to a Chromium executable if needed.

### Promote a UI observation to a blocking requirement

1. As host, choose **Live flow → Observe local app**. Let an action or heading and its corresponding result show the same counter for at least 350 ms. In **UI state**, choose **Propose blocking check** for the correct pair.
2. Select the responsible decision and provide a reason. Check the behavioral contract and submit it. A reviewer in a separate seat must verify the change under **Review proposal**. The relationship is part of the approval digest. A suggested link alone never changes approval state.
3. On the same local screen after approval, establish a stable match. Change the context, then show a different matching result. The graph displays the decision's browser status. An untested check, an incomplete transition or a mismatch lasting at least 850 ms blocks review and local apply. Clearing the output avoids showing an old result, but completion still requires a new matching result.
4. An observed failure stays attached to that draft revision after a refresh. Correct the draft and repeat the transition. Graph changes require renewed approval. To intentionally remove a check, propose its removal and obtain independent review.

The observation identifies the exact URL by digest and uses structural positions in the visible top frame. Dynamic URLs and rearranged elements can require a new proposal. A completed observation is evidence for a draft revision. It cannot establish which deployed binary served that page. These checks run in Studio's managed browser, separate from generated Node tests and external Git commands. The approval seats are local identities.

### Trace a version across the stack

In **Live flow**, observe your own trusted local application and use it normally. When two numeric revision markers agree with a local JSON resource and a related result, Studio shows the observed resource, selection, API response and displayed revision. Saves from another tab in the same managed browser can surface a mismatch. This advisory path uses existing traffic and never initiates a read, edits a file or blocks a draft.

A version source is inferred from a same-origin GET and a related GET or POST beneath the same resource path. Studio uses top-level integer revision fields and skips ambiguous matches, URLs with queries and unsupported payloads. This currently requires small uncompressed JSON responses with a declared length. Review the suggested source carefully. Matching numbers alone do not prove that it is authoritative. Checks marked **Page only** compare rendered markers alone. Existing page-only checks require removal and a new proposal to add a server source.

When a reviewer approves a server-linked rule, Studio repeats that exact observed GET in the managed browser session about every two seconds and on a forced check before review, after review and before local apply. Approve only safe reads. A changed server revision can invalidate a previous pass even when both UI markers agree. A missing response, closed observer or interrupted observation cannot preserve a pass. Refresh and repeat the action. Passing again cannot restore an invalidated review. The approved definition remains intact.

Browser checks require a visible screen. A new session needs a baseline and a fresh transition. Studio cannot observe arbitrary external tabs or provide an atomic lock against a server changing after its final read.
