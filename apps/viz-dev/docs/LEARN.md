# Learn the framework

A plain-language guide to what this thing is and why it is built the way it is.
No prior knowledge of freight or of the codebase assumed. About twenty minutes.

---

## 1. The one-sentence version

**Today you change how a company behaves by changing its software. This asks: what if you
changed how the company behaves directly, and let the software be generated from that?**

That is the whole idea. Everything below is the consequences of taking it seriously.

---

## 2. The problem, in a situation you already understand

A shipping container is crossing the Atlantic. Before it can leave the port at the other end,
four documents must reach the customs broker. If they arrive late, the container sits, and after
a few free days the terminal starts charging rent.

Today, a freight forwarder handles this with software: some system checks the documents, some
system emails the shipper, someone escalates if nothing comes back. When the operations manager
wants to change *when* that check happens, they file a ticket. An engineer reads the ticket,
finds the code, changes it, tests it, ships it. Weeks pass. The manager never sees what their
change would have done until it has already done it.

**The gap is not speed. The gap is that the thing the manager wants to change — the behaviour —
is not an object anywhere.** It is smeared across code, config, and habit. You can't point at it,
diff it, or test it.

---

## 3. The core move: make behaviour a thing you can hold

The framework's answer is an **intent graph**. It is a JSON file, and it describes how the
company behaves when something goes wrong.

```
  Vessel arrival  ──▶  Document completeness check  ──▶  Request missing docs
       (event)              (decision)                        (action)
                                 │
                                 └──▶  File CBP entry  ──▶  Cleared for pickup
                                          (action)             (state)
```

Five things live in that file, and each one matters:

| Part | What it holds | Why it is not just a flowchart |
|---|---|---|
| **Nodes** | events, decisions, actions, human tasks, agents, states | Never buttons or forms. This is not a UI |
| **Decisions** | weighted signals, thresholds, rules | The judgement is data, not an `if` buried in code |
| **Policies** | "the entry is never filed without an ISF" | A first-class field the system can *check*, not a comment |
| **Data bindings** | which signals it reads, from where, and how fresh they must be | Freshness is declared, so staleness is detectable |
| **Behavior tests** | "a complete file goes straight to filing" | Tests live *in* the artifact, so they cannot rot separately |

That last column is the difference between this and a workflow tool. n8n and Camunda let you
edit an *implementation* of a process. Here the outcome statement, the policies, the fallbacks,
the freshness SLAs and the tests are fields in the artifact.

---

## 4. Why you can trust the numbers: the four badges

Every number on every screen carries one of four labels. This is the most important convention
in the build, and you can audit the entire prototype by reading them.

| Badge | Means |
|---|---|
| **Computed** | Worked out deterministically from the dataset. Press `?` for its formula and row count |
| **Executed** | This artifact was actually *run* to produce the result you are looking at |
| **Estimated** | A language model's judgement |
| **Mock** | A placeholder. This integration does not exist |

Two rules give the badges teeth:

- **A metric that cannot state its formula is not displayed.** Not shown with a caveat — not
  shown.
- **A model may never emit a number into a panel.** Digits are stripped from model prose with no
  exemptions, and the figures render from the validated data instead.

> **Try it:** open any screen, find a number, press `?`. You should get the rule that produced
> it, the numerator and denominator, and the population it was computed over.

---

## 5. Semantic zoom: one artifact, four readings

The canvas has named levels, not a zoom slider. Zooming changes *what is shown*, never how big
it is.

| Level | Shows | Who reads it |
|---|---|---|
| **1 Outcome** | what this is for, and what constrains it | an executive |
| **2 Workflow** | what happens, in order | an operations manager |
| **3 Decisions** | every node, rule and threshold | an analyst |
| **4 Data** | every signal, its source, and whether it is actually fresh | whoever is debugging |
| **9 Implementation** | the generated artifacts | nobody, usually |

Levels 1 and 2 hide nodes and re-route the paths that ran through them. **Folding never loses a
path** — if the full graph could get from A to B, the folded view still shows a route from A to
B, marked as folded. A view that quietly drops a branch would be a lie about behaviour, and two
tests exist to prevent it.

---

## 6. Simulation: seeing the consequence before you commit

This is the part no workflow tool does.

You change a number. Before you can save it, the system replays **2,000 historical shipments**
through your changed behaviour and shows you what would have been different.

```
doc_holds            305 → 170     −44.3%
demurrage_days       585 → 576      −1.5%
outreach_actions     319 → 484     +51.7%     ← the cost
premature_outreach    92 → 154     +67.4%     ← asks nobody could answer
```

Look at the bottom two rows. **They stay on screen.** A tool that only ever returns good news is
not measuring anything, so the rows that move the wrong way are ordered *above* the flattering
ones, not buried under them.

### The word for what this is

It is **off-policy evaluation** — estimating what a policy that was never run would have
produced, from logged history. Naming it matters because it comes with known limits: the
estimate is exactly as good as the model of the world behind it, and that model is written down
in full *before* the data is generated, so anyone can check it.

---

## 7. Reading a change: the semantic diff

When you save, you get a pull request written in operations rather than in code:

```
Tier 1 · Approval required

EVENT · Vessel arrival
    fires at on arrival → T−72h
DECISION · Escalation decision
    escalate_above  0.7 → 0.55

Population affected   164 shipments (8.2%)
Policy conflicts      p1 breaches rise 13 → 21
Behavior tests        9/11 PASS
```

Three details worth noticing:

- **Population affected** counts shipments whose path *actually changed* — not shipments the
  condition touches. Those are very different numbers.
- **A policy conflict is an increase in breaches, never their existence.** The old version
  already broke that rule 13 times; blaming this change for inherited problems would be wrong.
- **Behavior tests can go red and the change still be right.** Here two tests assert something
  about documents "at arrival", and the new version decides earlier. The tests describe the old
  check point. Updating them is part of the change.

---

## 8. Governance that falls out of the artifact

Every change is assigned a **tier**, computed from the diff. Nobody configures this.

| Tier | Triggered by | Route |
|---|---|---|
| **3** | a new capability, system, or data source | human-initiated only |
| **2** | a policy, an authoritative rule, a customer-facing action | approval + named owner |
| **1** | a node, a path, or a value outside its declared safe range | approval required |
| **0** | a value **inside** its declared safe range, tests passing | auto-deployable |

Two things make this more than a rule of thumb:

**It fails closed.** No declared safe range means no tier 0, ever. Delete the range and the exact
same change reclassifies upward.

**Tier 0 means reversible and within bounds. It does not mean good.** In the second capability,
raising one weight is tier 0 *and* trades fewer missed escalations for more false ones. Only the
simulator can tell you which kind of change you have.

---

## 9. Debugging by descending intent

Something went wrong on one shipment. You open it:

```
Expected  escalate when score ≥ 0.7
Actual    no escalate (score = 0.4721)

docs.missing_count       1.000  × 0.471 = 0.118
shipper.responsiveness   0.020  × 0.294 = 0.288   ← stale 32 days · SLA 7 days
shipment.hours_to_lfd  120.688  × 0.235 = 0.066
score                                     0.472

fallback declared on shipper_stats_missing · not applied
```

No stack trace. No file. You are reading **which signal, which weight, which rule** — and a test
fails the build if the words "traceback" or ".py" ever appear in a trace.

Then the honest part. There *is* a defect here: the fallback is keyed on a condition that can
never happen, so a 32-day-old value is used as if it were current. But before blaming it, the
panel replays the decision with the fallback applied:

> The stale binding did not decide this. With the declared fallback applied the score would have
> been 0.3264 — still below 0.7. The binding is defective and the fallback never fires, but that
> is not why this shipment went the way it did.

**A tool that confirms the bug you went looking for will confirm anything.** Across all 2,000
shipments, fixing that defect would have changed exactly one decision.

---

## 10. The reveal: software as output

At Level 9 you find four panes. Three are labelled `Mock` — a service scaffold, a query layer,
and a formal rendering of the same logic in two industry standards (DMN FEEL for the
conditions, Cedar for the policies), all generated from the graph and never executed. One is
labelled `Executed`.

That third one is the **Workflow IR**: the intent graph compiled into a flat list of steps. The
simulator does not run the graph. It runs *this*. Which is why the pane has a **Verify** button —
press it, and the system re-runs all 2,000 shipments from the text on your screen and confirms
every number matches.

The badge is a checkable claim, not a label. (Edit a threshold in that text and Verify reports
the mismatch. There is a test for that too.)

And there is no way to edit the generated code back into the graph. That is deliberate: the
divergence between a model and its hand-edited generated code is the specific failure that killed
model-driven engineering in the 2000s. The defence is to never offer the edit.

---

## 11. Grading the forecasts

The last piece is what separates an instrument from a suggestion box.

The dataset is split **by time**: months 1–12 are history, months 13–14 are held out. A forecast
is computed on history alone, then graded against the months it never saw.

It is graded against an **interval**, not a percentage. The holdout is 296 shipments and the
realized changes are counts like +3 and +7 — small enough that a lot of any percentage error is
just which shipments happened to land in those two months. So the system resamples the holdout
4,000 times, builds the range of results it could plausibly have produced, and asks whether the
forecast falls inside it.

```
metric               forecast   realized     95% interval   grade
doc_holds               −19.8      −21.0   [−30.0, −13.0]   consistent
outreach_actions        +25.4      +19.0   [+11.0, +28.0]   consistent
premature_outreach      +10.2       +3.0     [0.0, +7.0]    overstated   ← interval spans zero
demurrage_days           +0.2      −10.0    [−30.0, 0.0]    overstated   ← interval spans zero
```

Three of seven forecasts miss. That is the result, reported as prominently as a hit would be —
because a forecast register where everything verifies is evidence of a rigged holdout, not of a
good model.

The finding worth stating: **the primary effect transfers, the secondary effects do not.**

### The trap in grading your own forecast

A percentage-error band sounds like the safe, simple choice, and it isn't: on a small holdout
where the real changes are counts like +3 and +7, a lot of any percentage error is just noise
from which shipments happened to land in those two months. Grading against a resampled interval
avoids scoring noise as a miss — but the deeper point is that a "quality check" is itself a
design decision, and a naive one can be confidently wrong in both directions at once.

The other habit worth keeping: "not significant" is not "no effect", and "consistent" is not
"correct". Five of the seven intervals above include zero, meaning this holdout is too small to
say those metrics moved at all — a forecast can agree with that kind of interval and the
agreement mean nothing. Every row in that state says so on its own face rather than being counted
as a quiet pass.

---

## 12. Not inventing a notation when one exists

There is a quiet problem with everything above. The little language the conditions are written in
— `docs.missing_count > 0` — was invented for this build. So was the policy model. Which means
their meaning is "whatever this codebase happens to do," and there is nothing to check them
against.

Two published standards already cover this ground, so the build maps onto them:

- **DMN FEEL** for conditions. FEEL is the expression language of the OMG's decision-modelling
  standard — the notation decision tables are already written in. The grammar here is a subset of
  it, differing in three small ways (`==` instead of `=`, single-quoted strings, `not x` instead
  of `not(x)`).
- **Cedar** for policies. Cedar is AWS's authorization language, and its evaluator is *formally
  verified* — proved correct in a theorem prover. An invariant like "never file the entry without
  an ISF" becomes a Cedar rule forbidding that action when the condition fails.

You can see both at Level 9. Neither one runs — the interpreter still uses its own evaluator.

### The part worth taking away

Both mappings are checked by a real, independent engine, not just tested for internal
consistency. For Cedar: every policy, run against generated inputs, and Cedar's verdict compared
against the interpreter's own. That test caught a genuine bug — a set of "forbid" rules with
nothing permitting anything denies *every* action, since Cedar denies by default, and the
translation looked correct on the page while being inverted in practice. For FEEL: the same idea,
against `pySFeel`, a real S-FEEL engine — and it caught the same shape of bug, a bare comparison
combined with `and`/`or` that parsed fine and silently evaluated to nothing rather than a
boolean. Neither bug was visible from reading the output; both needed a second implementation to
disagree with the first one.

Test what you can check against something external, and say plainly when you can't — a weaker
claim should never borrow credibility from a stronger one sitting next to it. And when you find
yourself writing "no such tool exists," that's worth actually checking rather than assuming.

---

## 13. Closing the loop: the improvement queue

Everything so far runs in one direction — a person changes the graph, the system says what would
happen. The last piece runs the other way.

An **observation** is a counted pattern: "the escalation threshold was overridden 23 times in 60
days." From each one the system *derives* a proposed change, replays it against all 2,000
shipments, and ranks the proposals by what replay measured. Accepting one writes an ordinary
version you review, diff and revert like any other. The graph learns from what people actually
do.

Three things about how it is built are worth more than the feature itself.

**The evidence is invented, and the queue says so on screen.** Nothing watches a real system —
no Slack, no email, no ingestion. The observations are hand-written fixtures. So what this shows
is that the *mechanism* works, not that real overrides would produce good suggestions. Those are
genuinely different claims, and a demo that blurred them would be the most misleading thing in
the whole build.

**The queue is allowed to say no, and does.** Two of the four proposals are refused by the
simulator. One of them — `obs_003` — has 74 supporting events, more than any other, and changes
nothing measurable. If the queue ranked by how much evidence a pattern had, it would be top of
the list. It ranks by what replay measures instead, so it lands at the bottom marked *no
measurable effect*. A queue where every suggestion is good is not a smart queue; it is a rigged
fixture set, and a test fails the build if that ever becomes true.

**Saying no writes something down.** This is the part most systems get wrong. Normally you
decline a suggestion and it returns next week, because the refusal went nowhere. Here the reason
is recorded, and what happens next depends on *what kind of reason it was*:

| Reason | What it means | What it does |
|---|---|---|
| Contractual, regulatory, capacity | describes **the world** | writes a real policy onto the graph |
| Already tried, wrong grounding | describes **this proposal** | suppresses it, writes nothing |

That split matters. When a human knows something the system does not — "the origin desk has no
overnight staff" — that becomes a first-class constraint: the diff engine reports conflicts
against it, and changing it later is a tier-2 change needing approval. A refusal turns into part
of the specification.

But the other half is just as deliberate. If *every* rejection wrote a rule, the specification
would fill up with invented constraints every time someone said "not now" — and a spec full of
noise is worse than a short one. So a reason about the proposal changes nothing about the world.

---

## 14. The five constraints, and where they came from

People have tried "model the business, generate the software" before. It failed. These five
rules are the post-mortem, treated as hard constraints:

1. **Text-based and versionable.** The graph is JSON in a repo. The canvas is a *view* over the
   file, never the storage format.
2. **No round-tripping, ever.** Generated artifacts are read-only. There is no path back.
3. **Composable generation, not a black box.** Every generated line names the graph element it
   came from, so you can check it against the canvas.
4. **Small units of change.** The default edit is one number inside a declared range. Editing
   behaviour must never feel like amending a constitution.
5. **Verification must be visible at the point of edit.** You cannot save without being shown
   the consequence. This is the barrier the earlier attempts never cleared.

---

## 15. What this is *not*

**Not evidence about freight.** The data is synthetic, the carriers are invented, the
integrations are mocked. This shows the abstraction is coherent, editable, simulable and
debuggable. It shows nothing about whether it would help a real forwarder.

**Not a solution to the hard problem.** The intent graphs here were written by hand. Turning a
vague operational goal into a checkable specification is the unsolved part, and this build
assumes it away. That is the first line of `LIMITATIONS.md`, and it is first for a reason.

---

## 16. Where to look next

| To understand | Read |
|---|---|
| What the numbers can and cannot mean | `LIMITATIONS.md` — before anything else |
| Where the data comes from | `DATA_MODEL.md` — written before the generator, binding on it |
| How the pieces fit | `ARCHITECTURE.md` |
| Running it on real data | `DATA_HANDLING.md` |
| The shape of an intent graph | `schema/intent-graph.schema.json` |
