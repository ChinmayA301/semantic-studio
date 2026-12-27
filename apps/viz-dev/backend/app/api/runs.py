"""Replayed shipments, their traces, and why a step went the way it did.

The why panel descends **intent**, never a stack: which signal, which weight, which rule, which
binding. Nobody reads a traceback and nobody opens a file.

It also refuses to assert a root cause it has not checked. Where a decision ran on a stale
binding, the panel reports the counterfactual — what the score would have been had the declared
fallback fired — and says plainly whether that would have changed the outcome. A defect that did
not decide anything is reported as a defect that did not decide anything.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query

from app.api.edit import CurrentSession
from app.overlay import seed_graphs
from sim.compile import compile_graph
from sim.dataset import load
from sim.interpret import ShipmentRun, run

router = APIRouter(prefix="/api", tags=["runs"])

DESCRIPTIVE = ("lane_name", "carrier", "vessel", "origin_port", "dest_port",
               "shipper_id", "free_days", "partition")


def _shipment_facts(shipment_id: str) -> dict[str, Any]:
    data = load()
    ids = data.column("shipment_id")
    index = {str(v): i for i, v in enumerate(ids)}
    position = index.get(shipment_id)
    if position is None:
        raise HTTPException(404, f"no shipment {shipment_id!r}")
    return {name: _plain(data.column(name)[position]) for name in DESCRIPTIVE
            if name in data.columns}


def _plain(value: Any) -> Any:
    if hasattr(value, "item"):
        return value.item()
    return str(value)


def _status(shipment: ShipmentRun) -> str:
    if shipment.policy_violations:
        return "violation"
    if any(step.status == "warning" for step in shipment.steps):
        return "warning"
    return "ok"


def _summary(shipment: ShipmentRun) -> dict[str, Any]:
    return {
        "shipment_id": shipment.shipment_id,
        "status": _status(shipment),
        "triggered": shipment.triggered,
        "steps": len(shipment.path),
        "doc_hold": shipment.doc_hold,
        "escalated": shipment.escalated,
        "outreach": shipment.outreach,
        "demurrage_days": shipment.outcome.demurrage_days,
        "demurrage_cost": shipment.outcome.demurrage_cost,
        "policy_violations": sorted(shipment.policy_violations),
        "warnings": [s.step_id for s in shipment.steps if s.status == "warning"],
    }


@router.get("/capabilities/{capability_id}/runs")
def list_runs(
    capability_id: str,
    session: CurrentSession,
    only: str = Query("attention", pattern="^(all|attention|violations|holds)$"),
    limit: int = Query(60, ge=1, le=500),
) -> dict:
    """Replayed shipments. Defaults to the ones worth looking at — a list of two thousand
    successes is not a debugging tool."""
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = session.current(capability_id)
    result = run(compile_graph(graph), load())

    summaries = [_summary(s) for s in result.runs]
    if only == "attention":
        selected = [s for s in summaries if s["status"] != "ok"]
    elif only == "violations":
        selected = [s for s in summaries if s["policy_violations"]]
    elif only == "holds":
        selected = [s for s in summaries if s["doc_hold"]]
    else:
        selected = summaries

    # worst first: a debugging list ordered by shipment id is a list nobody scrolls
    selected.sort(key=lambda s: (-s["demurrage_cost"], -len(s["policy_violations"])))

    return {
        "capability_id": capability_id,
        "intent_version": graph["intent_version"],
        "filter": only,
        "total": len(summaries),
        "matching": len(selected),
        "counts": {
            "attention": sum(1 for s in summaries if s["status"] != "ok"),
            "violations": sum(1 for s in summaries if s["policy_violations"]),
            "holds": sum(1 for s in summaries if s["doc_hold"]),
            "all": len(summaries),
        },
        "runs": selected[:limit],
    }


@router.get("/capabilities/{capability_id}/runs/{shipment_id}")
def get_run(capability_id: str, shipment_id: str, session: CurrentSession) -> dict:
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = session.current(capability_id)
    result = run(compile_graph(graph), load())
    try:
        shipment = result.by_id(shipment_id)
    except KeyError:
        raise HTTPException(404, f"no shipment {shipment_id!r}") from None

    outcome = shipment.outcome
    return {
        "capability_id": capability_id,
        "intent_version": graph["intent_version"],
        "shipment_id": shipment_id,
        "facts": _shipment_facts(shipment_id),
        "summary": _summary(shipment),
        "path": shipment.path,
        "steps": [
            {
                "step_id": step.step_id,
                "label": step.label,
                "kind": step.kind,
                "at_hb": step.at_hb,
                "status": step.status,
                "detail": step.detail,
                "why": _why(step.kind, step.detail),
            }
            for step in shipment.steps
        ],
        "outcome": {
            "entry_filed_hb": round(outcome.entry_filed_hb, 1),
            "release_hb": round(outcome.release_hb, 1),
            "pickup_hb": round(outcome.pickup_hb, 1),
            "lfd_hb": round(outcome.lfd_hb, 1),
            "demurrage_days": outcome.demurrage_days,
            "demurrage_cost": outcome.demurrage_cost,
            "blocked_by_documents": outcome.blocked_by_documents,
            "consequence": _consequence(outcome),
        },
    }


def _consequence(outcome: Any) -> str:
    parts = []
    if outcome.blocked_by_documents:
        parts.append(
            f"entry filed {abs(outcome.entry_filed_hb):.0f}h after arrival, waiting on paperwork"
        )
    if outcome.demurrage_days:
        parts.append(f"{outcome.demurrage_days} demurrage days · ${outcome.demurrage_cost:,.0f}")
    return " · ".join(parts) if parts else "cleared without demurrage"


def _why(kind: str, detail: dict[str, Any]) -> dict[str, Any] | None:
    """Expected versus actual, and what the evidence actually supports."""
    if kind != "decision" or not detail:
        return None

    score = detail["score"]
    threshold = detail["threshold"]
    output = detail["output"]
    decided = detail["decided"]

    expected = f"{output} when score ≥ {threshold}"
    actual = (
        f"{output} (score = {score})" if decided
        else f"no {output} (score = {score})"
    )
    if detail.get("authoritative_rule"):
        actual += f", forced by authoritative rule {detail['authoritative_rule']}"

    verdict = None
    counterfactual = detail.get("counterfactual")
    if counterfactual:
        alternative = counterfactual["score_if_fallback_applied"]
        signals = ", ".join(counterfactual["substituted"])
        if counterfactual["would_flip"]:
            verdict = (
                f"The stale binding decided this. With the declared fallback applied to "
                f"{signals} the score would have been {alternative} and the decision would "
                f"have gone the other way."
            )
        else:
            verdict = (
                f"The stale binding did not decide this. With the declared fallback applied to "
                f"{signals} the score would have been {alternative} — still "
                f"{'above' if alternative >= threshold else 'below'} {threshold}. The binding "
                f"is defective and the fallback never fires, but that is not why this shipment "
                f"went the way it did."
            )

    return {
        "expected": expected,
        "actual": actual,
        "matched": decided,
        "contributions": detail.get("contributions", []),
        "stale_signals": detail.get("stale_signals", []),
        "fallback_declared_on": detail.get("fallback_declared_on"),
        "fallback_applied": detail.get("fallback_applied"),
        "counterfactual": counterfactual,
        "verdict": verdict,
        # every number above came out of the run; nothing here is a model's opinion
        "badge": "Computed",
    }
