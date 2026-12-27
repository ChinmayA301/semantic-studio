"""Replay a capability version against history.

No LLM, no randomness, no network. The estimator is open-box off-policy evaluation: what a
policy that was never run would have produced, given logged history and a stated environment
model. That makes the result exactly as good as `DATA_MODEL.md` and no better, which is why the
model is written down before the generator.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException

from app.api.edit import CurrentSession
from app.diffengine.semantic import (
    consequence,
    policy_conflicts,
    population_affected,
    structural_changes,
    to_dict,
)
from app.artifacts.generate import READ_ONLY_NOTE, panes
from app.diffengine.tiering import compute_tier
from app.grading.forecast import grade_change
from app.overlay import seed_graphs
from app.provenance import computed
from sim.behavior import evaluate_all, summarise
from sim.compile import compile_graph
from sim.dataset import load
from sim.interpret import run
from sim.ir import WorkflowIR
from sim.metrics import compute, series as metric_series

router = APIRouter(prefix="/api", tags=["simulate"])

BASIS = {
    None: "full dataset",
    "full": "full dataset",
    "history": "months 1–12",
    "holdout": "months 13–14",
}


def _basis(partition: str | None, n: int) -> str:
    return f"{BASIS.get(partition, 'full dataset')} · {n:,} shipments"


def series_for(graph: dict, partition: str | None = None) -> dict[str, Any]:
    """Per-shipment values for every graded metric — what the resampler in the grading harness
    consumes. Kept here rather than in `app/grading/`, so that module imports neither the
    simulator nor the API and stays testable against a hand-written stub.
    """
    data = load()
    result = run(compile_graph(graph), data, partition)
    values = metric_series(result)
    units = compute(result, data, partition)
    return {
        "n": len(result.runs),
        "metrics": {
            name: {"values": column, "unit": units[name]["unit"]}
            for name, column in values.items()
        },
    }


def simulate(graph: dict, partition: str | None = None) -> dict[str, Any]:
    data = load()
    ir = compile_graph(graph)
    result = run(ir, data, partition)
    metrics = compute(result, data, partition)
    behavior = summarise(evaluate_all(graph, result, data, partition))
    n = len(result.runs)

    return {
        "capability_id": graph["capability_id"],
        "intent_version": graph["intent_version"],
        "partition": partition or "full",
        "n": n,
        "estimator": "Off-policy evaluation · open-box replay",
        "basis": _basis(partition, n),
        "metrics": {
            name: computed(
                metric["value"], formula=metric["formula"], n=metric["n"],
                basis=_basis(partition, n), numerator=metric["numerator"],
                denominator=metric["denominator"], unit=metric["unit"],
            ).model_dump()
            for name, metric in metrics.items()
        },
        "behavior_tests": behavior,
    }


@router.post("/capabilities/{capability_id}/simulate")
def simulate_capability(
    capability_id: str, session: CurrentSession, partition: str | None = None
) -> dict:
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    return simulate(session.current(capability_id), partition)


#: surfaced in the delta panel in this order — the negative rows are not buried at the bottom
DELTA_ORDER = (
    "doc_holds", "demurrage_days", "demurrage_cost",
    "outreach_actions", "wasted_outreach", "premature_outreach", "escalations",
    "missed_escalations", "false_escalations",
)


@router.post("/capabilities/{capability_id}/delta")
def delta(capability_id: str, session: CurrentSession, partition: str | None = None) -> dict:
    """Baseline (as shipped) versus the version this session is on.

    Every row is Computed. A row that moves the wrong way stays in the panel: a tool that only
    ever returns good news is not measuring anything.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    baseline_graph = seed_graphs()[capability_id]
    candidate_graph = session.current(capability_id)

    baseline = simulate(baseline_graph, partition)
    candidate = simulate(candidate_graph, partition)

    rows = []
    for name in DELTA_ORDER:
        before = baseline["metrics"][name]
        after = candidate["metrics"][name]
        change = round(after["value"] - before["value"], 4)
        rows.append({
            "metric": name,
            "before": before["value"],
            "after": after["value"],
            "change": change,
            "pct": round(change / before["value"] * 100, 1) if before["value"] else None,
            "unit": before["unit"],
            "formula": before["formula"],
            "badge": "Computed",
        })

    return {
        "capability_id": capability_id,
        "baseline_version": baseline_graph["intent_version"],
        "candidate_version": candidate_graph["intent_version"],
        "unchanged": baseline_graph["intent_version"] == candidate_graph["intent_version"],
        "estimator": baseline["estimator"],
        "basis": baseline["basis"],
        "evaluated_on": f"Evaluated on: {baseline['basis']}",
        "rows": rows,
        "behavior_tests": candidate["behavior_tests"],
        "policy_conflicts": [],
    }


@router.post("/capabilities/{capability_id}/diff")
def semantic_diff(capability_id: str, session: CurrentSession) -> dict:
    """The pull request, written in operations rather than in TypeScript.

    Structural changes come off the two graphs; the population affected and the policy
    conflicts come off two runs over the same shipments. Nothing here is a JSON patch.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    before_graph = seed_graphs()[capability_id]
    after_graph = session.current(capability_id)

    data = load()
    before_run = run(compile_graph(before_graph), data)
    after_run = run(compile_graph(after_graph), data)

    changes = structural_changes(before_graph, after_graph)
    affected = population_affected(before_run, after_run)
    conflicts = policy_conflicts(before_run, after_run, after_graph)

    before_metrics = compute(before_run, data)
    after_metrics = compute(after_run, data)
    tier = compute_tier(before_graph, after_graph)
    behavior = summarise(evaluate_all(after_graph, after_run, data))

    return {
        "capability_id": capability_id,
        "from_version": before_graph["intent_version"],
        "to_version": after_graph["intent_version"],
        "unchanged": not changes,
        "tier": tier.to_dict(),
        "changes": to_dict(changes),
        "consequence": consequence(changes, before_metrics, after_metrics, affected),
        "population_affected": affected,
        "policy_conflicts": conflicts,
        "conflict_count": sum(1 for c in conflicts if c["conflict"]),
        "behavior_tests": behavior,
        "basis": _basis(None, len(after_run.runs)),
    }


@router.get("/capabilities/{capability_id}/ir")
def get_ir(capability_id: str, session: CurrentSession) -> dict:
    """The compiled Workflow IR — the artifact the interpreter actually executes.

    Level 9 renders this text and badges it `Executed`. The badge is a checkable claim: the
    /verify endpoint below re-runs the simulation from whatever YAML is posted back to it.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    ir = compile_graph(session.current(capability_id))
    return {"capability_id": capability_id, "yaml": ir.to_yaml(), "steps": len(ir.steps)}


@router.post("/capabilities/{capability_id}/grade")
def grade(capability_id: str, session: CurrentSession) -> dict:
    """Predictive validity: forecast this change on months 1-12, grade it on months 13-14."""
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    baseline = seed_graphs()[capability_id]
    candidate = session.current(capability_id)
    if baseline["intent_version"] == candidate["intent_version"]:
        return {
            "capability_id": capability_id,
            "unchanged": True,
            "message": "Nothing to grade — this session is still on the shipped version.",
        }
    result = grade_change(baseline, candidate, series_for)
    result["capability_id"] = capability_id
    result["unchanged"] = False
    return result


@router.get("/capabilities/{capability_id}/artifacts")
def get_artifacts(capability_id: str, session: CurrentSession) -> dict:
    """Level 9. Three panes: one Executed, two Mock, and the difference is the whole point."""
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = session.current(capability_id)
    ir = compile_graph(graph)
    generated, banner = panes(graph, ir.to_yaml())
    return {
        "capability_id": capability_id,
        "intent_version": graph["intent_version"],
        "header": banner,
        "read_only_note": READ_ONLY_NOTE,
        "panes": generated,
    }


@router.post("/capabilities/{capability_id}/verify")
def verify_from_yaml(capability_id: str, session: CurrentSession, body: dict) -> dict:
    """Re-run from submitted IR text and report whether it reproduces the simulated result."""
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = session.current(capability_id)
    try:
        submitted = WorkflowIR.from_yaml(body["yaml"])
    except Exception as exc:
        raise HTTPException(400, f"could not parse the submitted IR: {exc}") from exc

    data = load()
    expected = compute(run(compile_graph(graph), data), data)
    actual = compute(run(submitted, data), data)
    differences = {
        name: {"expected": expected[name]["value"], "actual": actual[name]["value"]}
        for name in expected
        if expected[name]["value"] != actual[name]["value"]
    }
    return {
        "reproduces": not differences,
        "differences": differences,
        "message": (
            "✓ reproduces the simulated result"
            if not differences
            else "the submitted IR produces different numbers"
        ),
    }
