"""Change tiering — governance derived from the diff, deterministically, with no model.

Rules are evaluated in order and the highest tier wins:

    3  a new capability · a new systems_affected entry · a new data_binding
    2  any policies[] entry · any action node whose exposure is customer-facing, financial or
       regulatory · any rule marked authoritative · any human_task role change
    1  node added or removed · any edge or `when` changed · a threshold moved OUTSIDE its
       declared envelope · any weight or threshold changed with NO envelope declared
    0  a weight, or a threshold, moved INSIDE its declared envelope

Two things are load-bearing.

**Tier 0 is provisional.** Its definition includes "all behavior tests passing", which is a
simulation result rather than a structural property of the diff. So this module returns a
structural tier and a flag; a structurally-tier-0 change whose behavior tests fail is promoted
to tier 1 by the caller once the simulator exists. It fails closed in both directions: no
envelope means no tier 0, and no green tests means no tier 0.

**Tier 0 means reversible and within declared bounds. It does not mean good.** Whether a change
is an improvement is a question for the simulator, not for this file.

Blast radius is read from the node's declared `exposure` field rather than inferred by
pattern-matching integration names, so the classification is auditable in the artifact. Cedar is
the formalization path for expressing these as analyzable policies rather than a field scan; the
scan is what is implemented, and the tier-2 rule below is what it currently guarantees.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

TIER_PATHS = {
    3: "Human-initiated only",
    2: "Approval + named owner",
    1: "Approval required",
    0: "Auto-deployable",
}

ELEVATED_EXPOSURE = {"customer_facing", "financial", "regulatory"}


@dataclass
class TierReason:
    tier: int
    element: str
    detail: str


@dataclass
class TierResult:
    tier: int
    provisional: bool
    reasons: list[TierReason] = field(default_factory=list)

    @property
    def path(self) -> str:
        return TIER_PATHS[self.tier]

    @property
    def headline(self) -> str:
        if not self.reasons:
            return f"Tier {self.tier} — no change detected"
        top = next(r for r in self.reasons if r.tier == self.tier)
        return f"Tier {self.tier} — {top.detail}"

    def to_dict(self) -> dict[str, Any]:
        return {
            "tier": self.tier,
            "path": self.path,
            "headline": self.headline,
            "provisional": self.provisional,
            "deploy_label": (
                "Deploy (simulated)" if self.tier == 0
                else f"Request approval — Tier {self.tier}"
            ),
            "reasons": [
                {"tier": r.tier, "element": r.element, "detail": r.detail} for r in self.reasons
            ],
        }


def _nodes(graph: dict) -> dict[str, dict]:
    return {n["id"]: n for n in graph["nodes"]}


def _edges(graph: dict) -> dict[tuple[str, str], dict]:
    return {(e["from"], e["to"]): e for e in graph["edges"]}


def _policies(graph: dict) -> dict[str, dict]:
    return {p["id"]: p for p in graph["policies"]}


def _bindings(graph: dict) -> dict[str, dict]:
    return {b["logical"]: b for b in graph["data_bindings"]}


def _decisions(graph: dict) -> dict[str, dict]:
    return {n["id"]: n["decision"] for n in graph["nodes"] if n.get("decision")}


def compute_tier(before: dict, after: dict) -> TierResult:
    reasons: list[TierReason] = []

    # ---------------------------------------------------------------- tier 3
    if before["capability_id"] != after["capability_id"]:
        reasons.append(TierReason(3, "capability", "introduces a new capability"))
    for system in set(after["systems_affected"]) - set(before["systems_affected"]):
        reasons.append(TierReason(3, "systems_affected", f"adds a new system: {system}"))
    for logical in set(_bindings(after)) - set(_bindings(before)):
        reasons.append(TierReason(3, "data_bindings", f"adds a new data binding: {logical}"))

    # ---------------------------------------------------------------- tier 2
    before_policies, after_policies = _policies(before), _policies(after)
    for pid in set(after_policies) | set(before_policies):
        if before_policies.get(pid) != after_policies.get(pid):
            statement = (after_policies.get(pid) or before_policies[pid])["statement"]
            reasons.append(TierReason(2, f"policy {pid}", f"modifies policy {pid} ({statement})"))

    before_nodes, after_nodes = _nodes(before), _nodes(after)
    for nid, node in after_nodes.items():
        previous = before_nodes.get(nid)
        if previous is None or previous == node:
            continue
        if node["type"] == "action" and node.get("exposure") in ELEVATED_EXPOSURE:
            reasons.append(TierReason(
                2, f"node {nid}",
                f"changes {node['label']!r}, which is {node['exposure'].replace('_', '-')}",
            ))
        if node["type"] == "human_task" and previous.get("role") != node.get("role"):
            reasons.append(TierReason(
                2, f"node {nid}", f"reassigns {node['label']!r} to {node.get('role')}"
            ))

    before_decisions, after_decisions = _decisions(before), _decisions(after)
    for nid, decision in after_decisions.items():
        previous = before_decisions.get(nid)
        if previous is None:
            continue
        rules_before = {r["id"]: r for r in previous.get("rules", [])}
        rules_after = {r["id"]: r for r in decision.get("rules", [])}
        for rid in set(rules_before) | set(rules_after):
            a, b = rules_before.get(rid), rules_after.get(rid)
            if a == b:
                continue
            authoritative = (a or {}).get("authoritative") or (b or {}).get("authoritative")
            if authoritative:
                reasons.append(TierReason(
                    2, f"rule {nid}.{rid}", f"modifies authoritative rule {rid}"
                ))
            else:
                reasons.append(TierReason(1, f"rule {nid}.{rid}", f"modifies rule {rid}"))

    # ---------------------------------------------------------------- tier 1
    for nid in set(after_nodes) - set(before_nodes):
        reasons.append(TierReason(1, f"node {nid}", f"adds node {after_nodes[nid]['label']!r}"))
    for nid in set(before_nodes) - set(after_nodes):
        reasons.append(TierReason(1, f"node {nid}", f"removes node {before_nodes[nid]['label']!r}"))

    before_edges, after_edges = _edges(before), _edges(after)
    for key in set(after_edges) | set(before_edges):
        a, b = before_edges.get(key), after_edges.get(key)
        if a == b:
            continue
        arrow = f"{key[0]}->{key[1]}"
        if a is None:
            reasons.append(TierReason(1, f"edge {arrow}", f"adds path {arrow}"))
        elif b is None:
            reasons.append(TierReason(1, f"edge {arrow}", f"removes path {arrow}"))
        else:
            reasons.append(TierReason(1, f"edge {arrow}", f"changes the condition on {arrow}"))

    for nid, node in after_nodes.items():
        previous = before_nodes.get(nid)
        if previous is not None and previous.get("at") != node.get("at"):
            reasons.append(TierReason(
                1, f"node {nid}",
                f"moves {node['label']!r} to T−{node.get('at')}h from T−{previous.get('at')}h",
            ))

    # ------------------------------------------------------- tier 0 / tier 1
    for nid, decision in after_decisions.items():
        previous = before_decisions.get(nid)
        if previous is None:
            continue
        reasons.extend(_score_changes(nid, previous, decision))

        for key in ("confidence_policy", "fallback"):
            if previous.get(key) != decision.get(key):
                reasons.append(TierReason(
                    1, f"{nid}.{key}",
                    f"changes the {key.replace('_', ' ')} on {nid}",
                ))

    tier = max((r.tier for r in reasons), default=0)
    reasons.sort(key=lambda r: -r.tier)
    return TierResult(
        tier=tier,
        # tier 0 cannot be confirmed without behavior tests, which need the simulator (M7)
        provisional=(tier == 0 and bool(reasons)),
        reasons=reasons,
    )


def _score_changes(nid: str, before: dict, after: dict) -> list[TierReason]:
    """Weights and thresholds: inside a declared envelope is tier 0, anything else tier 1."""
    reasons: list[TierReason] = []

    weights_before = {i["signal"]: i for i in before["inputs"]}
    for entry in after["inputs"]:
        previous = weights_before.get(entry["signal"])
        if previous is None or previous["weight"] == entry["weight"]:
            continue
        envelope = entry.get("envelope")
        moved = f"{entry['signal']} {previous['weight']} → {entry['weight']}"
        if envelope is None:
            reasons.append(TierReason(
                1, f"{nid}.{entry['signal']}", f"{moved} (no envelope declared)"
            ))
        elif envelope["min"] <= entry["weight"] <= envelope["max"]:
            reasons.append(TierReason(
                0, f"{nid}.{entry['signal']}",
                f"{moved}, inside its envelope {envelope['min']}–{envelope['max']}",
            ))
        else:
            reasons.append(TierReason(
                1, f"{nid}.{entry['signal']}",
                f"{moved}, OUTSIDE its envelope {envelope['min']}–{envelope['max']}",
            ))

    envelopes = after.get("threshold_envelopes", {})
    for key, value in after["thresholds"].items():
        previous = before["thresholds"].get(key)
        if previous is None or previous == value:
            continue
        envelope = envelopes.get(key)
        moved = f"{key} {previous} → {value}"
        if envelope is None:
            reasons.append(TierReason(1, f"{nid}.{key}", f"{moved} (no envelope declared)"))
        elif envelope["min"] <= value <= envelope["max"]:
            reasons.append(TierReason(
                0, f"{nid}.{key}",
                f"{moved}, inside its envelope {envelope['min']}–{envelope['max']}",
            ))
        else:
            reasons.append(TierReason(
                1, f"{nid}.{key}",
                f"{moved}, OUTSIDE its envelope {envelope['min']}–{envelope['max']}",
            ))

    return reasons
