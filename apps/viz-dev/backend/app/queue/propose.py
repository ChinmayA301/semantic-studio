"""M16 — the Improvement Queue: observations in, ranked proposals out.

The queue's premise is *observed intent*. Operators keep overriding a threshold, or keep skipping
a step; that pattern is evidence the graph disagrees with how the company actually behaves, and
the graph is the thing that should change. Each queue item is one proposal, grounded in one
observation, expressed as a patch to the same restricted surface a human editor can use.

**The objection this module has to answer.** The observations are hand-authored fixtures. A queue
built on invented evidence can trivially be made to surface whatever proposals its author wanted
to demonstrate — which would be the rigged-simulation failure in a new costume, and worse than not
building it, because it would look like a working feedback loop.

Three things are done about that, and they are the design:

1. **Proposals are derived, not authored.** There is no per-observation proposal text anywhere.
   `DERIVATIONS` maps an observation *kind* to a patch-building function, and that function reads
   the current graph. The same code runs on any observation of that kind, including ones nobody
   here wrote. What is fixture is the evidence; what is code is the response to it.

2. **Ranking is simulated, never authored.** Every proposal is replayed against the full dataset
   at request time and ranked by measured effect on the capability's own declared success metric.
   No proposal carries a priority field, because a priority field is exactly where an author's
   thumb would go.

3. **The queue is allowed to say no.** Two of the seeded observations are well-evidenced and
   produce proposals replay does not support. `obs_003` has 74 supporting events — the most in the
   set — and moves nothing the capability measures, so it lands as `no_measurable_effect`;
   `obs_004` makes outreach worse and lands as `not_recommended`. Both stay visible, ranked below
   the rest. A queue where every item is an improvement is evidence of a rigged fixture set, and
   `tests/test_queue.py` fails the build if that ever becomes true.

What this demonstrates is therefore the *mechanism* — evidence grounds a proposal, simulation
ranks it, rejection suppresses it — and not that real overrides would produce good proposals.
`LIMITATIONS.md` states that distinction rather than leaving it to be inferred.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable

REPO = Path(__file__).resolve().parents[3]
OBSERVATIONS = REPO / "seed" / "observations.json"

#: Movement below this share of the baseline is treated as noise rather than effect. Relative
#: rather than absolute because the declared metrics are in different units — five shipments is
#: a real change, five dollars of demurrage is not, and one floor cannot serve both.
MATERIAL_SHARE = 0.01


def load_observations() -> list[dict[str, Any]]:
    return json.loads(OBSERVATIONS.read_text())["observations"]


# ---------------------------------------------------------------- derivations

def _decision_node(graph: dict, node_id: str) -> dict | None:
    node = next((n for n in graph["nodes"] if n["id"] == node_id), None)
    return node if node and node.get("decision") else None


def _ran_too_late(obs: dict, graph: dict) -> dict | None:
    """A scheduled decision fires too late to influence anything — move it earlier.

    T−72h is not a tuned constant: it is the earliest point the *graph itself* declares the
    inputs are available, read from the node's envelope rather than chosen here.
    """
    node = next((n for n in graph["nodes"] if n["id"] == obs["node_id"]), None)
    if node is None or node.get("at") is None:
        return None
    envelope = node.get("envelope") or {}
    earliest = envelope.get("max", 72)
    if node["at"] >= earliest:
        return None
    recheck = next((n for n in graph["nodes"]
                    if n.get("at") is not None and n["id"] != node["id"]), None)
    schedule = [{"node_id": node["id"], "at": earliest}]
    if recheck is not None:
        schedule.append({"node_id": recheck["id"], "at": max(earliest // 2, 1)})
    return {
        "schedule": schedule,
        "change_note": f"Run '{node['label']}' before arrival, not at it.",
    }


def _threshold_override(obs: dict, graph: dict) -> dict | None:
    """Operators consistently decided at a different threshold than the graph declares."""
    node = _decision_node(graph, obs["node_id"])
    observed = obs.get("observed_value")
    if node is None or observed is None:
        return None
    key = node["decision"]["primary_threshold"]
    if node["decision"]["thresholds"].get(key) == observed:
        return None
    return {
        "node_id": node["id"],
        "thresholds": {key: observed},
        "change_note": f"Move {key} to the value operators actually used.",
    }


def _stale_binding(obs: dict, graph: dict) -> dict | None:
    """A declared fallback never fires because it is keyed on the wrong condition."""
    node = _decision_node(graph, obs["node_id"])
    if node is None:
        return None
    fallback = node["decision"].get("fallback") or {}
    if fallback.get("on", "").endswith("_stale"):
        return None
    signal = (obs.get("signal") or "").split(".")[0] or "shipper"
    return {
        "node_id": node["id"],
        "fallback_on": f"{signal}_stats_stale",
        "change_note": "Key the fallback on staleness, which is what the warehouse returns.",
    }


def _step_skipped(obs: dict, graph: dict) -> dict | None:
    """Operators skip a scheduled step — the graph could stop scheduling it so early.

    Included precisely because it is a *bad* idea that a naive reading of the evidence supports.
    Eighteen operators skipping the recheck is real evidence of something; that the something is
    'remove the recheck' is an inference the simulator gets to refute.
    """
    node = next((n for n in graph["nodes"] if n["id"] == obs["node_id"]), None)
    if node is None or node.get("at") is None:
        return None
    return {
        "schedule": [{"node_id": node["id"], "at": 1}],
        "change_note": f"Operators skip '{node['label']}' — stop running it early.",
    }


DERIVATIONS: dict[str, Callable[[dict, dict], dict | None]] = {
    "decision_ran_too_late": _ran_too_late,
    "threshold_overridden_up": _threshold_override,
    "threshold_overridden_down": _threshold_override,
    "stale_binding_relied_on": _stale_binding,
    "step_skipped_by_operator": _step_skipped,
}


def derive(obs: dict, graph: dict) -> dict | None:
    """Observation → patch, or None when the graph already reflects it.

    A `None` is not a failure: an observation whose proposal is already applied should leave the
    queue, which is what makes the queue shrink as the graph improves rather than repeating
    itself.
    """
    build = DERIVATIONS.get(obs["kind"])
    return build(obs, graph) if build else None


# ---------------------------------------------------------------- ranking

def score(baseline: dict, candidate: dict, graph: dict) -> dict[str, Any]:
    """Rank by measured effect on the capability's own declared success metrics.

    **Lexicographic on the declared order, not a weighted sum.** The metrics are in different
    units — shipments, days, dollars, actions — so collapsing them into one number requires
    exchange rates between a document hold and a dollar. This build has not declared any, and
    inventing them here is precisely where an author's preference would hide while looking like
    arithmetic. What the capability *has* declared is an order: `success_metrics` is a ranked
    list, and the first entry is the thing it says it exists to move. So the verdict is decided
    by the first declared metric that moves materially, and every other movement is reported
    alongside rather than folded in.

    This matters more than it sounds. Ranking on the headline alone marked the escalation-
    threshold proposal `not_recommended` because document holds did not move — while it was
    quietly the largest cost improvement in the queue, thirty-three demurrage days and $7.5k.
    A rule that cannot see past its first metric will reject the best change in the list.

    Direction is not assumed per metric: every metric both hero capabilities declare is one
    where lower is better, and `test_queue.py` pins that so this stays true if a metric where
    higher is better is ever added.
    """
    metrics = [m for m in graph["outcome"]["success_metrics"] if m in baseline["metrics"]]

    rows = []
    for name in metrics:
        before = baseline["metrics"][name]["value"]
        after = candidate["metrics"][name]["value"]
        change = round(after - before, 4)
        material = abs(change) >= MATERIAL_SHARE * max(abs(before), 1)
        rows.append({
            "metric": name,
            "before": before,
            "after": after,
            "change": change,
            "material": material,
            # lower is better for every declared metric, so an improvement is a decrease
            "direction": ("improves" if change < 0 else "worsens") if material else "unchanged",
        })

    deciding = next((r for r in rows if r["material"]), None)
    improved = [r["metric"] for r in rows if r["direction"] == "improves"]
    worsened = [r["metric"] for r in rows if r["direction"] == "worsens"]

    if deciding is None:
        verdict = "no_measurable_effect"
        why = (
            "well-evidenced, but replaying it moves nothing this capability measures by more "
            f"than {MATERIAL_SHARE:.0%} — the evidence is real, the inferred fix does nothing"
        )
        improvement = 0.0
    else:
        improvement = -deciding["change"]
        trade = f", at the cost of {', '.join(worsened)}" if worsened and improvement > 0 else ""
        if improvement > 0:
            verdict = "recommended"
            why = (
                f"replaying it improves {deciding['metric']} by {abs(improvement):,.0f}{trade}"
            )
        else:
            verdict = "not_recommended"
            why = (
                f"replaying it makes {deciding['metric']} worse by {abs(improvement):,.0f}"
            )

    return {
        "headline_metric": metrics[0] if metrics else None,
        "deciding_metric": deciding["metric"] if deciding else None,
        "improvement": round(improvement, 4),
        "verdict": verdict,
        "why": why,
        "improved": improved,
        "worsened": worsened,
        "ranking_basis": (
            "decided by the first of this capability's declared success_metrics that moves by "
            f"more than {MATERIAL_SHARE:.0%}; no weighting across metrics is applied because "
            "none is declared"
        ),
        "effects": rows,
    }
