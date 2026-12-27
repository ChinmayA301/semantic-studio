"""Semantic diff — what changed about the behaviour, not which JSON keys moved.

This is the pull request, written in operations rather than in TypeScript. Three kinds of thing
appear in it and they are kept strictly apart:

* **Structural changes** — read off the two graphs. Deterministic.
* **Behavioural consequences** — read off two runs over the same population. Computed, with
  formulas, never estimated.
* **Population affected** — the shipments whose executed path actually differs. Not "shipments
  matching the changed condition", which would over-count; the path either moved or it did not.

The prose consequence is assembled from a deterministic template over computed values, so it is
badged `Computed`. It becomes `Estimated` only if a model ever writes it (M11) — badging a
sentence made of computed numbers as `Estimated` would be a lie in the other direction.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from sim.interpret import RunResult


@dataclass
class Change:
    field: str
    before: Any
    after: Any
    phrase: str


@dataclass
class ChangedElement:
    element: str
    kind: str
    label: str
    changes: list[Change] = field(default_factory=list)


def _decisions(graph: dict) -> dict[str, dict]:
    return {n["id"]: n for n in graph["nodes"] if n.get("decision")}


def _describe_at(value: Any) -> str:
    if value is None:
        return "unscheduled"
    if value == 0:
        return "on arrival"
    return f"T−{value:g}h" if value > 0 else f"T+{abs(value):g}h after arrival"


def structural_changes(before: dict, after: dict) -> list[ChangedElement]:
    """Every difference between two versions, grouped by the thing that changed."""
    elements: list[ChangedElement] = []

    before_nodes = {n["id"]: n for n in before["nodes"]}
    after_nodes = {n["id"]: n for n in after["nodes"]}

    # --- when things happen ------------------------------------------------
    for node_id, node in after_nodes.items():
        previous = before_nodes.get(node_id)
        if previous is None or previous.get("at") == node.get("at"):
            continue
        elements.append(ChangedElement(
            element=node_id, kind=node["type"], label=node["label"],
            changes=[Change(
                "fires at", _describe_at(previous.get("at")), _describe_at(node.get("at")),
                f"fires at {_describe_at(previous.get('at'))} → "
                f"{_describe_at(node.get('at'))}",
            )],
        ))

    # --- how decisions weigh things ----------------------------------------
    before_decisions, after_decisions = _decisions(before), _decisions(after)
    for node_id, node in after_decisions.items():
        previous = before_decisions.get(node_id)
        if previous is None:
            continue
        changes: list[Change] = []

        weights_before = {i["signal"]: i["weight"] for i in previous["decision"]["inputs"]}
        for entry in node["decision"]["inputs"]:
            was = weights_before.get(entry["signal"])
            if was is not None and was != entry["weight"]:
                changes.append(Change(
                    entry["signal"], was, entry["weight"],
                    f"{entry['signal']}  {was} → {entry['weight']}",
                ))

        for key, value in node["decision"]["thresholds"].items():
            was = previous["decision"]["thresholds"].get(key)
            if was is not None and was != value:
                changes.append(Change(key, was, value, f"{key}  {was} → {value}"))

        rules_before = {r["id"]: r for r in previous["decision"].get("rules", [])}
        for rule in node["decision"].get("rules", []):
            was = rules_before.get(rule["id"])
            if was and bool(was.get("authoritative")) != bool(rule.get("authoritative")):
                state = "authoritative" if rule.get("authoritative") else "advisory"
                changes.append(Change(
                    rule["id"], was.get("authoritative"), rule.get("authoritative"),
                    f"rule {rule['id']} becomes {state}",
                ))

        for key in ("fallback", "confidence_policy"):
            was, now = previous["decision"].get(key), node["decision"].get(key)
            if was != now:
                changes.append(Change(
                    key, was, now,
                    f"{key.replace('_', ' ')}  {_pretty(was)} → {_pretty(now)}",
                ))

        if changes:
            elements.append(ChangedElement(node_id, "decision", node["label"], changes))

    # --- the shape of the process ------------------------------------------
    for node_id in set(after_nodes) - set(before_nodes):
        node = after_nodes[node_id]
        elements.append(ChangedElement(node_id, node["type"], node["label"],
                                       [Change("node", None, node_id, "step added")]))
    for node_id in set(before_nodes) - set(after_nodes):
        node = before_nodes[node_id]
        elements.append(ChangedElement(node_id, node["type"], node["label"],
                                       [Change("node", node_id, None, "step removed")]))

    before_edges = {(e["from"], e["to"]): e for e in before["edges"]}
    after_edges = {(e["from"], e["to"]): e for e in after["edges"]}
    for key in sorted(set(before_edges) | set(after_edges)):
        was, now = before_edges.get(key), after_edges.get(key)
        if was == now:
            continue
        arrow = f"{key[0]} → {key[1]}"
        phrase = ("path added" if was is None else "path removed" if now is None
                  else f"condition  {was.get('when')} → {now.get('when')}")
        elements.append(ChangedElement(arrow, "edge", arrow,
                                       [Change("edge", was, now, phrase)]))

    # --- what constrains it -------------------------------------------------
    before_policies = {p["id"]: p for p in before["policies"]}
    after_policies = {p["id"]: p for p in after["policies"]}
    for pid in sorted(set(before_policies) | set(after_policies)):
        was, now = before_policies.get(pid), after_policies.get(pid)
        if was == now:
            continue
        statement = (now or was)["statement"]
        phrase = ("policy added" if was is None else "policy removed" if now is None
                  else "policy changed")
        elements.append(ChangedElement(pid, "policy", statement,
                                       [Change("policy", was, now, phrase)]))

    before_bindings = {b["logical"] for b in before["data_bindings"]}
    after_bindings = {b["logical"] for b in after["data_bindings"]}
    for logical in sorted(after_bindings - before_bindings):
        elements.append(ChangedElement(logical, "data_binding", logical,
                                       [Change("binding", None, logical, "signal now read")]))
    for logical in sorted(before_bindings - after_bindings):
        elements.append(ChangedElement(logical, "data_binding", logical,
                                       [Change("binding", logical, None, "signal no longer read")]))

    return elements


def _pretty(value: Any) -> str:
    if value is None:
        return "none"
    if isinstance(value, dict):
        return " ".join(f"{k}={v}" for k, v in value.items())
    return str(value)


def population_affected(before: RunResult, after: RunResult) -> dict[str, Any]:
    """Shipments whose executed path actually differs.

    Not "shipments matching the changed condition" — that over-counts every shipment the
    condition touches whether or not the outcome moved.
    """
    paths_before = {r.shipment_id: tuple(r.path) for r in before.runs}
    changed = [
        r.shipment_id for r in after.runs
        if paths_before.get(r.shipment_id) != tuple(r.path)
    ]
    total = len(after.runs)
    return {
        "count": len(changed),
        "total": total,
        "share": round(len(changed) / total, 4) if total else 0.0,
        "formula": "shipments whose executed path differs between the two versions",
        "examples": changed[:5],
    }


def policy_conflicts(before: RunResult, after: RunResult, graph: dict) -> list[dict[str, Any]]:
    """A conflict is an INCREASE in breaches, not the existence of breaches.

    The shipped baseline already files some entries without an ISF; that is a defect the change
    inherits, not one it introduced. Reporting it as a conflict of this change would blame the
    wrong version.
    """
    statements = {p["id"]: p["statement"] for p in graph["policies"]}
    counts_before: dict[str, int] = {}
    counts_after: dict[str, int] = {}
    for run in before.runs:
        for pid in run.policy_violations:
            counts_before[pid] = counts_before.get(pid, 0) + 1
    for run in after.runs:
        for pid in run.policy_violations:
            counts_after[pid] = counts_after.get(pid, 0) + 1

    rows = []
    for pid in sorted(set(counts_before) | set(counts_after)):
        was, now = counts_before.get(pid, 0), counts_after.get(pid, 0)
        rows.append({
            "policy_id": pid,
            "statement": statements.get(pid, pid),
            "before": was,
            "after": now,
            "change": now - was,
            "conflict": now > was,
        })
    return rows


def consequence(
    changes: list[ChangedElement],
    metrics_before: dict[str, Any],
    metrics_after: dict[str, Any],
    affected: dict[str, Any],
) -> dict[str, Any]:
    """One paragraph, assembled deterministically from computed values.

    Every number in it came out of a run, so it carries `Computed`. It is a template, not a
    model — see the module docstring for why that badge and not `Estimated`.
    """
    def value(name: str, side: dict) -> float:
        return side[name]["value"]

    def move(name: str) -> tuple[float, float, float | None]:
        was, now = value(name, metrics_before), value(name, metrics_after)
        pct = round((now - was) / was * 100, 1) if was else None
        return was, now, pct

    sentences: list[str] = []

    timing = [c for c in changes if any(x.field == "fires at" for x in c.changes)]
    if timing:
        first = timing[0].changes[0]
        sentences.append(
            f"{timing[0].label} moves from {first.before} to {first.after}."
        )

    holds_was, holds_now, holds_pct = move("doc_holds")
    if holds_pct is not None and holds_now != holds_was:
        direction = "fewer" if holds_now < holds_was else "more"
        sentences.append(
            f"{abs(holds_now - holds_was):,.0f} {direction} shipments have entry filing blocked "
            f"by paperwork ({holds_was:,.0f} → {holds_now:,.0f}, {holds_pct:+.1f}%)."
        )

    out_was, out_now, out_pct = move("outreach_actions")
    if out_pct is not None and out_now != out_was:
        prem_was, prem_now, _ = move("premature_outreach")
        added = out_now - out_was
        premature_share = (
            round((prem_now - prem_was) / added * 100) if added else 0
        )
        sentences.append(
            f"Outreach rises {out_pct:+.1f}% ({out_was:,.0f} → {out_now:,.0f}), and "
            f"{premature_share}% of the additional asks reach shippers who did not yet have "
            f"the document."
        )

    dem_was, dem_now, dem_pct = move("demurrage_cost")
    if dem_pct is not None:
        sentences.append(
            f"Demurrage moves {dem_pct:+.1f}% (${dem_was:,.0f} → ${dem_now:,.0f}); free time "
            f"absorbs most documentation delay, so this is small by construction."
        )

    sentences.append(
        f"{affected['count']:,} shipments ({affected['share'] * 100:.1f}%) take a different "
        f"path than they did before."
    )

    return {
        "text": " ".join(sentences),
        "badge": "Computed",
        "note": "Assembled from a deterministic template over computed values. No model wrote "
                "this sentence; if one ever does it will be badged Estimated.",
    }


def to_dict(elements: list[ChangedElement]) -> list[dict[str, Any]]:
    return [asdict(e) for e in elements]
