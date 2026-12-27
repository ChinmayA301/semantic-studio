"""Metrics over a run. Every one carries its formula, its numerator and its row count.

A metric that cannot state those is not displayed — so it is not computed here either.
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from sim.dataset import Dataset
from sim.interpret import RunResult
from sim.signals import SCHEMA_DIR


@lru_cache(maxsize=1)
def _materiality() -> dict[str, Any]:
    return json.loads((SCHEMA_DIR / "world.json").read_text())["materiality"]


def _metric(value, formula, *, numerator=None, denominator=None, n, unit=None) -> dict[str, Any]:
    return {
        "value": value, "formula": formula, "numerator": numerator,
        "denominator": denominator, "n": n, "unit": unit,
    }


#: Per-shipment contribution to each metric, keyed by the same name `compute` uses.
#:
#: This exists so the grading harness can resample shipments. It is deliberately defined here,
#: touching distance from `compute`, because the one thing that must never happen is the vector
#: and the aggregate disagreeing about what a metric *is* — a bootstrap over a slightly
#: different definition than the panel displays would be worse than no bootstrap at all.
#: `test_metrics_series.py` asserts `sum(series[m]) == compute[m]["value"]` for every metric here.
SERIES: dict[str, Any] = {
    "doc_holds":          lambda r: 1 if r.doc_hold else 0,
    "demurrage_days":     lambda r: r.outcome.demurrage_days,
    "demurrage_cost":     lambda r: r.outcome.demurrage_cost,
    "outreach_actions":   lambda r: r.outreach,
    "wasted_outreach":    lambda r: r.wasted_outreach,
    "premature_outreach": lambda r: r.premature_outreach,
    "escalations":        lambda r: 1 if r.escalated else 0,
}


def series(result: RunResult) -> dict[str, list[float]]:
    """One value per shipment, per metric — the input a resampler needs.

    No rounding here. `compute` rounds `demurrage_cost` for display; rounding each shipment
    before summing would not reproduce that total, so the caller rounds the sum instead.
    """
    return {name: [f(r) for r in result.runs] for name, f in SERIES.items()}


def compute(result: RunResult, data: Dataset, partition: str | None = None) -> dict[str, Any]:
    runs = result.runs
    n = len(runs)

    holds = sum(1 for r in runs if r.doc_hold)
    demurrage_days = sum(r.outcome.demurrage_days for r in runs)
    demurrage_cost = round(sum(r.outcome.demurrage_cost for r in runs), 2)
    outreach = sum(r.outreach for r in runs)
    wasted = sum(r.wasted_outreach for r in runs)
    premature = sum(r.premature_outreach for r in runs)
    escalations = sum(1 for r in runs if r.escalated)

    material = _materiality()
    minimum = material["min_demurrage_days"]
    triggered = [r for r in runs if r.triggered]
    missed = sum(
        1 for r in triggered if not r.escalated and r.outcome.demurrage_days >= minimum
    )
    false_positive = sum(
        1 for r in triggered if r.escalated and r.outcome.demurrage_days == 0
    )

    return {
        "doc_holds": _metric(
            holds, "shipments whose entry filing was blocked by a missing document",
            numerator=holds, denominator=n, n=n, unit="shipments",
        ),
        "doc_hold_rate": _metric(
            round(holds / n, 4) if n else 0.0, "doc_holds ÷ shipments",
            numerator=holds, denominator=n, n=n, unit="share",
        ),
        "demurrage_days": _metric(
            demurrage_days, "Σ ceil(max(0, pickup − last free day) ÷ 24), capped at 30/container",
            n=n, unit="days",
        ),
        "demurrage_cost": _metric(
            demurrage_cost, "Σ tiered daily rate × port factor", n=n, unit="USD",
        ),
        "outreach_actions": _metric(
            outreach, "executed action and human-task steps addressed to a shipper",
            n=n, unit="actions",
        ),
        "wasted_outreach": _metric(
            wasted, "outreach that moved no document's arrival time",
            numerator=wasted, denominator=outreach or None, n=n, unit="actions",
        ),
        "premature_outreach": _metric(
            premature,
            "outreach asking for a document that did not exist yet — the shipper physically "
            "could not answer at the moment they were asked",
            numerator=premature, denominator=outreach or None, n=n, unit="actions",
        ),
        "escalations": _metric(escalations, "shipments reaching a human task", n=n, unit="shipments"),
        "triggered": _metric(
            len(triggered), "shipments the trigger condition selected",
            numerator=len(triggered), denominator=n, n=n, unit="shipments",
        ),
        "missed_escalations": _metric(
            missed, f"triggered, not escalated, {material['missed_escalation']}",
            numerator=missed, denominator=len(triggered) or None, n=n, unit="shipments",
        ),
        "false_escalations": _metric(
            false_positive, f"triggered, {material['false_escalation']}",
            numerator=false_positive, denominator=len(triggered) or None, n=n, unit="shipments",
        ),
    }
