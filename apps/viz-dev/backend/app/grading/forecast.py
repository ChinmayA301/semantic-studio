"""Forecast on history, grade on the holdout — against a confidence interval, not a point.

This is what turns the simulator from a suggestion box into an instrument. A forecast nobody
grades is a rhetorical device; a forecast graded against a slice it never saw is a measurement,
and the size of the error is the finding.

The natural-experiment shape, exactly as specified:

    1. author the pre-change graph                                    (v1, as shipped)
    2. simulate the post-change graph against pre-change history      → forecast
    3. measure the post-change period directly                        → realized
    4. report forecast vs realized per metric

**Why this grades against an interval.** The first version of this module compared two point
estimates and scored the ratio: `within_band` if the relative error was under 20%. That was
wrong, and wrong in the specific way this whole repository exists to prevent — it reported
"overstated" with identical confidence for a metric that missed by four standard errors and one
that wobbled by one and a half. On a 296-shipment holdout where the realized changes are counts
like +3 and +7, most of that ratio is sampling noise, and dressing noise as a verdict is
overclaiming committed by the very component built to catch overclaiming.

Two metrics were also being refused a grade entirely, because their forecasts sat within ±1 of
zero and a ratio would have been meaningless. That instinct was right and the remedy was wrong:
an interval grades a near-zero forecast perfectly well, and one of the two refused metrics turns
out to be a genuine sign-flip miss that the ratio version therefore never reported.

So: resample the holdout, build an interval for what the realized change could plausibly have
been, and ask whether the forecast falls inside it.

**The resampling is joint across metrics.** One index draw is applied to every metric, because
a shipment that produced a document hold also produced the outreach that chased it. Resampling
each metric independently would break that correlation and understate the intervals.

**This is deterministic.** A fixed seed and a fixed draw count, so the same change grades the
same way on every run and the golden file can hold it. The resampler lives here rather than in
`sim/`, which draws no random numbers at all — that guarantee is structural and stays intact.

**The honest caveat, stated before any number.** On synthetic data step 3 is still a simulation:
there is no separate universe where the change was actually deployed for two months. What is
genuinely held out is the *population* — months 13–14 are never used to compute the forecast —
so this measures whether a forecast built on one slice of history transfers to a slice it never
saw. That is a real and failable question, and it is the one the harness answers. It is **not**
a measurement of whether the intent layer predicts reality; that needs a real forwarder's data
and a real process change, which `E3` describes and `DATA_HANDLING.md` asks for.
"""

from __future__ import annotations

import random
from typing import Any, Callable

#: Central interval width. 95% is conventional and is stated wherever a grade is shown.
CONFIDENCE = 0.95

#: Resampling draws. 4,000 is enough for a stable 2.5/97.5 percentile at this sample size and
#: fast enough to compute on demand; the result is cached per version pair regardless.
DRAWS = 4000

#: Fixed so grading is reproducible. Same value as the dataset seed, for one less number to
#: explain — it indexes nothing in the data, it only starts the resampler.
SEED = 20260809

#: metrics worth grading — the ones a delta panel leads with
GRADED = (
    "doc_holds", "demurrage_days", "demurrage_cost",
    "outreach_actions", "wasted_outreach", "premature_outreach", "escalations",
)

GRADE_MEANINGS = {
    "consistent": "the forecast falls inside the interval — the holdout gives no evidence the "
                  "forecast was wrong",
    "overstated": "the forecast is ABOVE everything the holdout plausibly produced — for a "
                  "metric where lower is better, the change did better than predicted",
    "understated": "the forecast is BELOW everything the holdout plausibly produced",
}


def _percentile(sorted_values: list[float], q: float) -> float:
    """Nearest-rank percentile of an already-sorted list.

    Deliberately not interpolated. These are sums of integer counts; inventing a value between
    two achievable totals would report an interval endpoint no resample could produce.
    """
    if not sorted_values:
        return 0.0
    index = min(len(sorted_values) - 1, max(0, round(q * (len(sorted_values) - 1))))
    return sorted_values[index]


def _bootstrap(paired: dict[str, list[float]], n: int) -> dict[str, tuple[float, float]]:
    """Joint resample of shipments → a central interval per metric."""
    rng = random.Random(SEED)
    names = list(paired)
    totals: dict[str, list[float]] = {name: [] for name in names}

    for _ in range(DRAWS):
        # one index draw, applied to every metric, so within-shipment correlation survives
        idx = [rng.randrange(n) for _ in range(n)]
        for name in names:
            column = paired[name]
            totals[name].append(sum(column[i] for i in idx))

    tail = (1.0 - CONFIDENCE) / 2.0
    out = {}
    for name in names:
        ordered = sorted(totals[name])
        out[name] = (
            round(_percentile(ordered, tail), 4),
            round(_percentile(ordered, 1.0 - tail), 4),
        )
    return out


def _grade(forecast: float, low: float, high: float) -> str:
    if forecast < low:
        return "understated"
    if forecast > high:
        return "overstated"
    return "consistent"


def grade_change(
    baseline: dict,
    candidate: dict,
    series: Callable[[dict, str], dict[str, Any]],
) -> dict[str, Any]:
    """Forecast the change's effect from history, then grade it on the holdout.

    `series(graph, partition)` is injected so this module never imports the API or the simulator.
    It returns `{"n": int, "metrics": {name: {"values": [...], "unit": str}}}` — one value per
    shipment, so the resampler has something to resample.
    """
    history_before = series(baseline, "history")
    history_after = series(candidate, "history")
    holdout_before = series(baseline, "holdout")
    holdout_after = series(candidate, "holdout")

    history_n = history_before["n"]
    holdout_n = holdout_before["n"]

    # paired per-shipment differences: the same shipment under both graphs
    paired = {
        name: [
            holdout_after["metrics"][name]["values"][i]
            - holdout_before["metrics"][name]["values"][i]
            for i in range(holdout_n)
        ]
        for name in GRADED
    }
    intervals = _bootstrap(paired, holdout_n) if holdout_n else {}

    rows = []
    for name in GRADED:
        before_h = sum(history_before["metrics"][name]["values"])
        after_h = sum(history_after["metrics"][name]["values"])

        # forecast as a RATE, then scaled to the holdout population — a count forecast from
        # 1,704 shipments cannot be compared to an outcome over 296 without it
        forecast_rate = (after_h - before_h) / history_n if history_n else 0.0
        forecast = round(forecast_rate * holdout_n, 4)
        realized = round(sum(paired[name]), 4)
        low, high = intervals.get(name, (0.0, 0.0))

        # An interval spanning zero means the holdout cannot establish that the change moved this
        # metric at all. A forecast can be "consistent" with such an interval and the agreement
        # still be worth nothing, so it is labelled rather than quietly counted as a pass.
        establishes_effect = not (low <= 0.0 <= high)
        grade = _grade(forecast, low, high)

        rows.append({
            "metric": name,
            "unit": holdout_before["metrics"][name]["unit"],
            "forecast": forecast,
            "realized": realized,
            "ci_low": low,
            "ci_high": high,
            "forecast_on_history": round(after_h - before_h, 4),
            "grade": grade,
            "establishes_effect": establishes_effect,
            # The caveat differs by grade, and the difference matters. On a consistent row the
            # point is that the agreement is worthless; on a row that missed, the agreement
            # language would be simply wrong — the forecast is outside even this wide interval.
            "note": None if establishes_effect else (
                "the interval spans zero — this holdout cannot establish that the change moved "
                "this metric at all, so agreement here is not evidence of a good forecast"
                if grade == "consistent" else
                "the interval spans zero — this holdout cannot establish that the change moved "
                "this metric at all, and the forecast falls outside even that wide a range"
            ),
        })

    misses = [r for r in rows if r["grade"] != "consistent"]
    underpowered = [r for r in rows if not r["establishes_effect"]]
    return {
        "from_version": baseline["intent_version"],
        "to_version": candidate["intent_version"],
        "forecast_basis": f"Forecast: months 1–12 · {history_n:,} shipments",
        "realized_basis": f"Graded: months 13–14 · {holdout_n:,} shipments",
        "band": (
            f"consistent = the forecast falls inside the {CONFIDENCE:.0%} interval of what the "
            f"holdout could plausibly have produced"
        ),
        # the column header, rendered rather than typed: the confidence level is a parameter of
        # the grading and the panel must not hold its own copy of it
        "ci_label": f"{CONFIDENCE:.0%} interval",
        "grade_meanings": GRADE_MEANINGS,
        "method": (
            f"Forecast computed as a per-shipment rate on the history partition and scaled to "
            f"the holdout population. The holdout is never used to compute the forecast. The "
            f"interval is a {CONFIDENCE:.0%} central interval from {DRAWS:,} joint resamples of "
            f"the {holdout_n:,} holdout shipments, seeded at {SEED} so it reproduces exactly."
        ),
        "caveat": (
            "Both sides are simulated: on synthetic data there is no universe where this change "
            "was actually deployed. What is held out is the population, so this measures whether "
            "a forecast transfers to months it never saw — not whether the intent layer predicts "
            "reality."
        ),
        "rows": rows,
        "misses": len(misses),
        "graded": len(rows),
        "underpowered": len(underpowered),
        "all_consistent": not misses,
        "honesty_note": _honesty_note(len(misses), len(rows), len(underpowered)),
    }


def _honesty_note(misses: int, graded: int, underpowered: int) -> str:
    power = (
        f" {underpowered} of {graded} intervals span zero: for those metrics this holdout is too "
        f"small to establish the effect exists, so a passing grade there means little."
        if underpowered else ""
    )
    if not misses:
        return (
            "Every forecast is consistent with the holdout. That is reported as-is, and it is "
            "weaker evidence than a mixed result: it may mean the holdout months are not "
            "structurally different enough to be informative." + power
        )
    return (
        f"{misses} of {graded} forecasts fall outside the interval. Reported with the same "
        f"prominence as the ones that hold — a forecast register where everything verifies is "
        f"evidence of a rigged holdout." + power
    )
