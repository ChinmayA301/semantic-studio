# DATA_MODEL.md — the data-generating process

**Status: written before the generator, and binding on it.** If `backend/seedgen/params.py`
disagrees with this file, this file is wrong or the generator is wrong; either way CI fails
(`backend/tests/test_seed.py` parses the tables below and compares them to `params.py`).

Read this document before believing any number the prototype shows. Everything the simulator
reports is a consequence of the process described here plus the intent graph being executed.
Nothing else is in the loop.

---

## 0. Why this document exists first

The prototype's central claim is that a change to an *intent graph* can be simulated against
history and read as a behavioral diff. The obvious attack on that claim is: **the simulator is
replaying assumptions you baked into the data.** That attack is partly correct and cannot be
fully rebutted — the data is synthetic. What can be done is to make the assumptions legible,
so a reader can compute the achievable ceiling by hand and check that the simulator lands
under it, and can see exactly which parts of the result are arithmetic and which are modelling
choices.

Three modules carry assumptions. They are named here and again in `LIMITATIONS.md`:

| Module | What it assumes | Package |
|---|---|---|
| `seedgen/generate.py` | The world: sailings, delays, exams, when documents come into existence, how slowly shippers volunteer them | DGP |
| `sim/world.py` | Physics of outcomes: docs → entry filing → CBP release → drayage pickup → demurrage tiers | Interpreter |
| `sim/effects.py` | **Response model**: what an outreach action does to a shipper | Interpreter |

`sim/effects.py` is the softest of the three and the most load-bearing for the headline result.
It is stated in §7 as an explicit model with no free parameters fitted to the outcome.

---

## 1. Hard boundary: generator ↛ interpreter

```
seedgen/   draws every random number, writes primitive facts to SQLite
   │
   ▼  (SQLite rows only)
sim/       reads shipment rows + a compiled Workflow IR. Nothing else.
```

- `sim/` **must not import** `seedgen/`, and `seedgen/` must not import `sim/`.
  `tests/test_isolation.py` walks the AST of both packages and fails on any cross-import,
  and additionally fails if any identifier in the DGP-private vocabulary
  (`recoverable`, `irrecoverable`, `procrastination`, `params`, `SEED`, any `*_TARGET`)
  appears anywhere under `sim/`.
- The interpreter never names a database column in source. It resolves signals through a
  **logical→physical registry loaded from `schema/signals.json`** at runtime, keyed by the
  logical names declared in the graph's `data_bindings` (`shipper.responsiveness`,
  `export.declaration_status`, …). So `sim/` contains no DGP vocabulary even where it reads
  DGP-produced columns, and adding a signal is a data change rather than a code change.
- `recoverable` is **never computed by the interpreter**. It is computed only by the generator's
  own reporting pass (`seedgen/generate.py::marginals`, surfaced by `make seed`), purely to
  describe the dataset. `tests/test_isolation.py` fails if the identifier appears anywhere under
  `sim/`, so no branch of execution can read it.
- The generator emits **primitives only** — arrival times, possession timestamps, lags, exam
  draws. It emits **no outcome columns**: no realized demurrage, no exception type, no
  resolution path. Those are all interpreter outputs, deliberately: two sources of truth for
  demurrage would make the baseline non-comparable to the candidate.

**Exception detection is deliberately separate from graph replay.** An *exception* is something
that happened to a container; an *intent graph* is how the company responds to it. Computing the
exception board's counts by running the seeded graphs through the interpreter would conflate the
two — the board's counts would change whenever someone edited a workflow, which is not what an
operations board is for.

So detection lives in the world instead, as six declared rules in `schema/exceptions.json`,
written in the same expression grammar and resolved through the same signal registry as
everything else — one grammar and one source of truth, just drawn in the right place. A test
holds the two views together: the `Documentation Late` card count must equal baseline `doc_holds`
under the v1 graph, because v1 checks documents at arrival and that is exactly the detection
rule it's meant to match.

---

## 2. Coordinates and conventions

- **`hb`** = *hours before actual vessel arrival*. Positive = before arrival, negative = after.
  Every document and clearance timestamp in this document is expressed in `hb`.
- One container per shipment (ocean FCL, single 40'). Simplification; stated in `LIMITATIONS.md`.
- Fixed seed **`20260809`**, `numpy.random.default_rng(20260809)`. All draws come from one
  generator consumed in a fixed order; adding a draw anywhere changes every downstream value,
  so `params.py` has a frozen draw order documented inline.
- Window: **2025-06-01 → 2026-07-31** (14 months). **N = 2,000** shipments.
- Distributions: `Gamma(k, θ)` is shape/scale, mean `kθ`. `Exp(m)` has mean `m`.

### 2.1 Time partition — history and holdout

The generator writes `month_index` (1–14) and `partition` on every shipment.

| Partition | Months | Calendar | Used for |
|---|---|---|---|
| `history` | 1–12 | Jun 2025 – May 2026 | what a forecast is computed against |
| `holdout` | 13–14 | Jun – Jul 2026 | what a forecast is graded against |

The split is **by time, not at random**, and the two partitions are genuinely structurally
different — but by the calendar rather than by contrivance. `history` contains the entire
Nov–Mar Med-winter slip multiplier (§5) and the Aug–Oct berth-congestion bump (§6); `holdout` is
two summer months containing neither. A forecast calibrated on a window that includes winter
should therefore be expected to overstate on a summer holdout, and the direction of that error
is predictable from this paragraph before any run.

Deliberately **not** done: nothing is added to months 13–14 to manufacture a forecast miss. If
the graded run comes out with every metric inside the band, that gets reported as-is together
with the observation that the holdout may not be structurally distinct enough to be informative.

Two hard rules on presentation, because ambiguity about which population a number came from is
the fastest way to lose a reviewer:

- The v2 §7.4 headline delta panel keeps evaluating on **all 2,000** and gains one line:
  `Evaluated on: full dataset · 2,000 shipments`.
- Every forecast and every grade renders next to its own basis string
  (`Forecast: months 1–12 · N shipments` / `Graded: months 13–14 · N shipments`), with `N` read
  from the generator output. The ~1,714/286 split implied by 12/14 is approximate — the Aug and
  Jan volume dips move it — and the real counts are never hardcoded.

Grades are deterministic and stated in the UI: `consistent` = the forecast falls inside a 95%
interval built by resampling the holdout shipments (4,000 joint draws, seeded),
otherwise `overstated` or `understated`.

---

## 3. Lanes

All Turkey → US, ocean FCL.

| Lane | Origin → Destination | Share | Transit days `Normal(μ,σ)` | Transship | Free days | Port factor |
|---|---|---|---|---|---|---|
| L1 | Ambarlı → New York/New Jersey | 0.26 | 24.0, 2.5 | no | 4 | 1.09 |
| L2 | Mersin → Houston | 0.22 | 28.0, 3.0 | no | 5 | 1.00 |
| L3 | İzmir (Aliağa) → Savannah | 0.20 | 22.0, 2.2 | no | 4 | 1.03 |
| L4 | Gemlik → Norfolk | 0.14 | 20.0, 2.0 | no | 4 | 1.00 |
| L5 | Mersin → Charleston (via Algeciras / Valencia) | 0.18 | 31.0, 4.5 | **yes** | 5 | 1.05 |

Transit is clipped to [18, 32] days. Scheduled **arrival** dates are drawn over the 14-month
window with an August/January volume dip (×0.85); ETD is backed out as
`scheduled_eta − transit`. Drawing on arrival rather than departure keeps the history/holdout
partition (§2.1) clean, since outcomes land in the arrival month.

## 4. Carriers

Eight invented carriers. **No real carrier name appears anywhere in this repository**, because a
`Computed` badge reading "this carrier is unreliable", attached to a real company on the basis
of synthetic data, is both a defamation exposure and an instant credibility failure.

| Carrier | Share | Reliability |
|---|---|---|
| Anatolia Lines | 0.17 | reliable |
| Meridian Ocean | 0.15 | reliable |
| Bosphorus Maritime | 0.14 | reliable |
| Aegean Blue Shipping | 0.12 | reliable |
| Marmara Star Line | 0.10 | reliable |
| **Levant Container Express** | 0.13 | **unreliable** |
| **Cilicia Freight Lines** | 0.11 | **unreliable** |
| **Pontus Container Co.** | 0.08 | **unreliable** |

`carrier.history_reliability` is a **warehouse statistic, not the reliable/unreliable flag**:
it is the realized share of that carrier's shipments arriving within 24 h of schedule, plus
`Normal(0, 0.04)` observation noise, served with an age of `Gamma(2.0, 60)` hours against a
720 h SLA. The interpreter therefore scores carriers on measured history, not on a label the
generator wrote.

Carrier is sampled independently of lane except that L5 (transshipment) over-samples the three
unreliable carriers by a factor of 1.4 before renormalising — so *most transshipment slip and
most carrier unreliability co-occur on two lanes*, as the wedge requires.

## 5. ETA slip

```
eta_slip_hours =
    with probability 0.18:   -Gamma(1.2, 6.0)                      # arrives early
    otherwise:                base + transship + 0
        base       = Gamma(1.6,  7.0)   if carrier reliable        # mean 11.2 h
                   = Gamma(2.0, 19.0)   if carrier unreliable      # mean 38.0 h
        transship  = Gamma(1.8, 14.0)   if lane transships else 0  # mean 25.2 h
    seasonality: if scheduled arrival month ∈ {Nov, Dec, Jan, Feb, Mar}
                 base ×= 1.15  and  transship ×= 1.35              # Med winter weather
```

`actual_arrival = scheduled_eta + eta_slip_hours`.

The **early-arrival branch matters** and is not decoration: a proactive "T-72h before ETA" check
fires against `shipment.eta`, and when the vessel beats its schedule the check lands closer to
arrival than the operator intended. That is the mechanism by which a stale or optimistic ETA
binding degrades the intervention, and it is why the ETA binding carries a 6-hour freshness SLA.

**ETA feed staleness:** `eta_feed_age_hours = Gamma(1.3, 3.4)` (mean 4.4 h), and for 9% of
shipments the feed is stalled: `Gamma(1.5, 26)` (mean 39 h). The feed reflects the slip in
proportion to its freshness:

```
revision       = clip(1 − eta_feed_age_hours / 48, 0, 1)
                 × 0.45 if the vessel is arriving EARLY   # carriers revise late slips
                                                          # sooner than early arrivals
eta_as_known   = scheduled_eta + eta_slip_hours × revision
```

The interpreter only ever sees `eta_as_known`. Realized early-arrival rate is **18.5%**, and
the residual ETA error on those is modest — so this leak is real but second-order. That is a
finding, not a target; it is not inflated to make the story better.

## 6. Discharge, free time, drayage, demurrage

```
berth_congestion = Beta(2.0, 3.2) per (destination port, month), shared across shipments
                   +0.12 in Aug–Oct at NY/NJ and Savannah, clipped to [0,1]
discharge_at    = actual_arrival + 18 h + Gamma(1.5, 8.0) · (1 + 1.6 · berth_congestion)
LFD             = discharge_at + free_days(lane)            # 4 or 5 calendar days
chassis_short   = Bernoulli(0.12) on L1 and L2, else Bernoulli(0.04)
appointment_lag = 6 h + Gamma(1.4, 9.0) + (8 h if chassis_short)
```

`berth_congestion` is shared across every shipment arriving at the same port in the same month,
so it is a genuine common-mode signal rather than per-shipment noise. It is exposed as a binding
(`terminal.berth_congestion`) and is one of the four inputs to the `Vessel Delay & ETA Slip`
risk-scoring decision.

Demurrage accrues **only** after LFD, **only** while the container is on-terminal, and **only**
when it cannot be picked up — i.e. entry unfiled, CBP not released, or no appointment.

```
demurrage_days = ceil( max(0, pickup_at − LFD) / 24 ),  capped at 30
```

Tiered daily rate, multiplied by the lane's port factor (§3) and rounded to the nearest $1:

| Demurrage day | Base rate |
|---|---|
| 1–4 | $160 |
| 5–9 | $230 |
| 10+ | $285 |

Realized per-day range across ports: **$160 – $311**. This falls out of base tiers × port
factors and is reported as it comes out, not clamped to a target band.

## 7. Exam and PGA holds

```
p_exam = 0.09
       + 0.06  if lane ∈ {L2 Mersin→Houston, L5 Mersin→Charleston}
       + 0.07  if shipper.first_time
       + 0.03  if cargo_value > $180,000
       clipped to [0.02, 0.40]
```

Type, conditional on exam: CET 0.55 · VACIS 0.30 · intensive 0.15.
Duration from CBP release-eligibility: CET `Gamma(2.0, 18)` h · VACIS `Gamma(1.6, 12)` h ·
intensive `Gamma(2.4, 46)` h. Independent PGA (FDA/USDA) hold on 4% of shipments,
`Gamma(2.0, 36)` h, additive.

Exam holds are **independent of documentation status**. This is the structural reason the
demurrage improvement must come out *smaller* than the documentation-hold improvement: a
meaningful share of demurrage is caused by exams, chassis shortage and drayage queues that no
change to the documentation workflow can touch. If a run ever shows demurrage improving by more
than doc holds, something is wrong.

## 8. Shippers

140 shippers. Each shipment is assigned a shipper with a Zipf-ish weight (a few large accounts).

- `responsiveness r ~ Beta(2.6, 2.0)` → mean ≈ 0.565, bounded (0,1). Fixed per shipper.
- `first_time = True` for shippers with fewer than 3 shipments in the window (≈22% of shipments).
- **Stats freshness**: `shipper.responsiveness` is served from a warehouse table with
  `computed_at` per shipper. `stats_age_days = Gamma(1.4, 1.6)` (mean 2.2 d), and for 15% of
  shippers `Gamma(2.0, 9.0)` (mean 18 d). SLA in the graph is 168 h (7 d). Realized:
  **22.7% of shipments are served a responsiveness score older than its SLA** — higher than the
  15% stale-shipper rate, because the fresh distribution has a tail of its own and because the
  larger accounts ship more. **This is the seeded bug** the demo's debugging walkthrough finds:
  the shipped v1 graph declares a fallback keyed on `shipper_stats_missing` rather than
  `shipper_stats_stale`, so the fallback never fires and a stale responsiveness score silently
  drags an escalation score below threshold.
- When stats are stale the interpreter is served the shipper's *historical* responsiveness
  `r_stale = clip(r + Normal(0, 0.18), 0.02, 0.98)` — drawn once per shipper by the generator and
  stored as a column. The interpreter cannot tell it is stale except via the `computed_at`
  binding, which is exactly the point.

## 9. Documents — the core of the wedge

Four entry-critical documents: **ISF (10+2)**, **commercial invoice**, **packing list**,
**certificate of origin**. (HBL/MBL are modelled as always present.)

Two distinct times per document, and the distinction between them is the whole argument:

- **`exists_hb`** — possession. The earliest moment the document *can* exist at the shipper.
  No amount of chasing moves this.
- **`sent_hb`** — the moment the shipper volunteers it *absent any outreach*.
  `sent_hb = exists_hb − procrastination`, where
  `procrastination = Lognormal( ln m(r), σ = 0.90 )`, median `m(r) = 12 + 130 · (1 − r)^1.6` hours.
  (r = 0.9 → m ≈ 15 h; r = 0.565 → m ≈ 46 h; r = 0.2 → m ≈ 104 h; mean = median × e^{σ²/2} ≈ 1.5×.)

  **Lognormal, not exponential.** Document-transmission delay is heavy-tailed: most documents
  arrive within a day or two of existing, a small minority drag on for weeks. An exponential
  cannot express both at once — with a mean short enough to be plausible it produces almost no
  multi-week delays, which is precisely the population the intervention is supposed to catch.
  σ was fixed by the calibration protocol in §13, not chosen.

Possession times:

| Document | `exists_hb` |
|---|---|
| ISF data | `transit_hours − 24` (always ≫ 72; ISF lateness is *always* pure procrastination) |
| Packing list | `260 + Exp(70)` |
| Commercial invoice | `240 + Exp(60)`, **except** for 12% of shipments flagged `invoice_pending_export`, where it equals `export_clearance_hb` |
| Certificate of origin | `= export_clearance_hb` |

**Turkish export clearance** is the mechanism that creates irrecoverable lateness. Clearance
normally completes *before loading*, so for most shipments it never binds. Irrecoverable
lateness comes from a minority subpopulation — amendment, re-issue, or a chamber-of-commerce
certification delay — where clearance drags toward arrival:

```
with probability 0.86:   export_clearance_hb = transit_hours + Gamma(1.5, 24)   # cleared pre-loading
with probability 0.14:   export_clearance_hb = 200 − Gamma(2.0, 70)             # clearance exception
                         floored at −96 h                                        # can land after arrival
```

A single distribution — clearance completing some fixed number of days before arrival, on
average, for every shipment — would imply Turkish export customs routinely finishes while the
vessel is already crossing the Atlantic, which is not how it works and inverts the recoverable
split. The two-population model above is what a real clearance process looks like: cleared
before loading for the overwhelming majority, and a genuine exception process for the rest.

A document that does not exist yet cannot be produced by chasing. That single fact splits the
doc-late population in two:

- **Recoverable** — every missing document already existed at the moment of the last chase.
  Earlier outreach obtains it. Design intent ≈ 62%; **realized 61.3%**.
- **Irrecoverable** — at least one missing document did not exist by the last chase point,
  because export clearance was still pending. Chasing produces nothing and the outreach is
  wasted. Design intent ≈ 38%; **realized 38.7%**.

Realized documentation-late rate at arrival: **15.25%** (305 of 2,000).

`export_clearance_status` is also exposed as a *binding* (`CustomsBroker.export_declaration`)
so the second demo edit can suppress futile chases — but deliberately **imperfectly**:
the status is `known` for 78% of shipments and `unknown` otherwise, and when known it carries
`as_of` staleness `Gamma(1.3, 8)` h. A suppression rule built on it therefore recovers most of
the wasted outreach, not all of it, and occasionally suppresses a chase that would have worked.
Making that signal a perfect oracle would turn the second iteration of the demo loop into a
rigged win, so it is not one.

## 10. The response model (`sim/effects.py`) — assumption, stated plainly

This lives in the interpreter, applies to any graph, and knows nothing about the DGP. It is
**fully deterministic — no random draws at replay time**, which is what makes byte-identical
reruns structural rather than a matter of seeding.

An outreach action executed at time `t_hb`, to a shipper with *observed* responsiveness `r̂`,
requesting document `d`:

```
response_lag(r̂)  = 6 + 40 · (1 − r̂)^1.5            hours
ignores_first_ask = ( r̂ < 0.35 )                    # low-responsiveness shippers need escalation
obtained_hb(d)    = min( exists_hb(d),  t_hb − response_lag(r̂) )
```

If `ignores_first_ask` and this is the first outreach to that shipper on that shipment, the
action produces nothing and only the escalated chase can obtain the document. A human-task
(origin-desk chase) node uses `response_lag(0.85)` regardless of `r̂` — a person on the phone in
Istanbul outperforms an email — and ignores `ignores_first_ask`.

Three properties worth noting, because each is a place a critic could reasonably push:

1. `obtained_hb` can never precede `exists_hb`. This is the only hard constraint, and it is what
   bounds the headline result.
2. Response lag is a deterministic function of observed responsiveness — so when the
   responsiveness binding is *stale*, the interpreter mis-predicts the lag. Signal quality
   propagates into outcomes rather than being cosmetic.
3. There is no fitted parameter here. The constants (6, 40, 1.5, 0.35, 0.85) were chosen for
   plausibility before any simulation was run, and appear in the calibration log (§11) if they
   ever change.

## 11. Outcome model (`sim/world.py`)

```
docs_complete_at = max over the 4 entry-critical docs of ( received_hb )     # in hb, so min value
entry_filed_at   = max( arrival_at, last_doc_received_at ) + broker_lag
    broker_lag   = 4 h + Exp(5)
cbp_release_at   = entry_filed_at + Gamma(1.5, 3.0) + exam_hold + pga_hold
pickup_at        = max( cbp_release_at, discharge_at ) + appointment_lag
demurrage        = tiered( ceil( max(0, pickup_at − LFD) / 24 ) )            # §6
```

Metrics reported by `/simulate`:

| Metric | Definition |
|---|---|
| `doc_hold_rate` | shipments where `entry_filed_at` was pushed past `arrival_at` **by a missing document** ÷ 2,000 |
| `demurrage_days` | Σ `demurrage_days` over all shipments |
| `demurrage_cost` | Σ tiered cost |
| `outreach_actions` | count of executed `action`/`human_task` nodes addressed to a shipper |
| `wasted_outreach` | outreach where the requested doc had `exists_hb < t_hb` (could not be produced), **or** where the doc would have arrived before arrival unchased |
| `missed_escalations` | `Vessel Delay` only: decision output `at_risk == false` on a shipment that realized ≥ 24 h slip **and** ≥ 1 demurrage day |
| `false_escalations` | `Vessel Delay` only: `at_risk == true` on a shipment that realized < 12 h slip **and** 0 demurrage days |

`missed_escalations` and `false_escalations` are defined against realized outcomes, and they
move in opposite directions when the `carrier_history` weight is raised. That trade-off is what
the second capability exists to display, and it falls out of the metric definitions above rather
than being a scripted result.

Every one of these exposes numerator, denominator and row count through the `?` affordance.

## 12. The hand-computable ceiling

A reader should be able to bound the headline before running anything.

Let `H₀` = baseline documentation holds (v1, reactive check at arrival).
Let `R` = the subset of those whose every missing document satisfies
`exists_hb ≥ 48` (exists by the T-48h escalation point).

The proactive intervention can, at absolute best, eliminate exactly `R`. Therefore:

```
ceiling on doc-hold reduction  =  |R| / H₀        ← design intent ≈ 0.62
```

The realized reduction is strictly below the ceiling, and the gap is attributable to four
named leaks, all of which are visible in the per-shipment traces:

| Leak | Mechanism |
|---|---|
| Response lag | `t_hb − response_lag(r̂) < 0` for very unresponsive shippers on the T-48h chase |
| Stale/early ETA | the "T-72h" check fires against `eta_as_known`; early arrivals compress the window (§5) |
| Ignored first ask | `r̂ < 0.35` shippers require the escalation branch, which the v1 threshold does not always reach |
| Stale responsiveness | the seeded fallback bug (§8) suppresses escalation on some shipments that needed it |

So: **expected headline ≈ 0.62 × (1 − leakage)**, and the leaks are individually inspectable.
The demurrage reduction is bounded well below the doc-hold reduction because exam holds,
chassis shortage and drayage queueing (§6, §7) are untouched by this intervention.

### Realized, at M7

`make verify` has now produced them. Documentation holds fall **44.3%** (305 → 170) against a
ceiling of **61.3%** — comfortably under it, and inside the 20–65% band from §16, so no
flag-back is triggered.

The demurrage prediction in this section was directionally right and badly wrong in magnitude.
It said the demurrage benefit would be bounded below the doc-hold benefit; realized is **−1.5%**
against **−44.3%**, a gap far larger than "bounded below" suggested. The reason is legible in
§6: four to five days of free time absorbs almost all documentation delay, so a document
arriving thirty hours after the vessel still clears well before Last Free Day. Demurrage in this
dataset is exams, chassis shortage and drayage queueing — none of which a documentation workflow
touches. `test_demurrage_improves_less_than_documentation_holds` asserts the direction; the
magnitude is reported, not targeted.

**No number is asserted in this document until `make verify` has produced it.** `golden/demo_results.json` is generated by CI, the demo
script in `README.md` is rendered *from* that file, and no number appears in the UI, the README
or any writeup that did not come out of a run.

> This document was written, and its bands fixed, before the generator that would produce a
> number existed. No illustrative figure sketched for the demo is a target. If the honest result
> had come out to 31%, the demo would say 31%.

## 13. Calibration protocol and log

Calibration is permitted against **marginal plausibility targets**, which are fixed here in
advance, before any simulation:

| Quantity | Acceptable band | Rationale |
|---|---|---|
| Documentation-late rate at arrival (v1) | 10 – 16% of shipments | forwarder-plausible |
| Exam/PGA hold rate | 10 – 18% | CBP-plausible |
| Mean demurrage days per delayed container | 3 – 6 | consistent with 4–5 free days |
| Recoverable share of doc-late | 55 – 70% | the §9 split |
| Mean ETA slip, unreliable carriers | 30 – 50 h | plausible schedule reliability spread |

Calibration is **forbidden** against the headline delta, the demurrage saving, or any number in
the delta panel. Every parameter change lands in the table below with its reason, so tuning is
visible in the diff rather than hidden in the history.

| Date | Parameter | From → To | Target it was moved against | Reason |
|---|---|---|---|---|
| 2026-08-09 | — | initial values | — | first authoring, no runs yet |
| 2026-08-10 | `export_clearance_hb` | single population `260 − Gamma(2.2, 62)` → two populations: 86% `transit_hours + Gamma(1.5, 24)`, 14% `200 − Gamma(2.0, 70)` | `recoverable_share_of_doc_late`, `doc_late_rate_at_arrival` | **Modelling error, not tuning.** The original form implied Turkish export customs routinely completes days *after* the vessel has nearly arrived. Clearance precedes loading; irrecoverable lateness comes from an exception subpopulation. First run gave doc-late 24.8% (band 10–16%) and recoverable share 37.9% (band 55–70%) — inverted. |
| 2026-08-10 | procrastination | `Exp(μ(r))` → `Lognormal(ln m(r), σ)` | `recoverable_share_of_doc_late`, `doc_late_rate_at_arrival` | An exponential with a plausible mean produces almost no multi-week transmission delays, so nearly all doc-lateness came from clearance rather than from unresponsive shippers. Heavy tail is the realistic shape. |
| 2026-08-10 | `PROCRASTINATION_SIGMA` | (new) → `0.90` | `doc_late_rate_at_arrival`, `recoverable_share_of_doc_late` | Swept σ ∈ {0.80, 0.90, 1.00, 1.10, 1.20, 1.30}. **0.90 is the only value where both declared bands are satisfied**: 0.80 → recoverable 0.550 (at the edge), 1.00 → doc-late 0.181 (out of band). Not a free choice. Full sweep output is in the M2 commit message. |
| 2026-08-10 | `SHIPPER_STATS_AGE_FRESH_D` | `Gamma(1.4, 3.0)` → `Gamma(1.4, 1.6)` | plausibility of the SLA breach rate | The original gave a 33% SLA breach rate on a table any warehouse would refresh nightly. Realized breach is now 22.7%. |
| 2026-08-10 | `DGP_VERSION` | 1 → 2 | — | The draw order changed, so every downstream value changed. This is a deliberate reseeding of the world, not a silent edit. |

**Realized marginals at DGP v2**, all four declared bands satisfied:

| Quantity | Realized | Band |
|---|---|---|
| Documentation-late rate at arrival | **0.1525** (305 / 2,000) | 0.10 – 0.16 |
| Recoverable share of doc-late | **0.6131** | 0.55 – 0.70 |
| Exam or PGA hold rate | **0.1505** | 0.10 – 0.18 |
| Mean ETA slip, unreliable carriers | **35.75 h** | 30 – 50 |
| Mean ETA slip, reliable carriers | 11.01 h | — |
| Early-arrival rate | 0.1845 | — |
| Shipments served stale responsiveness | 0.2265 | — |
| history / holdout | 1,704 / 296 | — |

Nothing above is a headline. The headline does not exist yet — the interpreter has not been
built. That is deliberate ordering: the world is calibrated and frozen *before* anything can
measure an intervention against it.

If the headline comes out **below 20% or above 65%**, that is a §16 flag-back condition: it is
reported to the user and *not* silently retuned toward a nicer number.

## 14. Every screen footer

Verbatim, on every screen that shows a computed number:

```
Synthetic dataset · seed 20260809 · 2,000 shipments · invented carriers · not real freight data
```

