"""Semantic zoom — named levels, each an authored VIEW of one graph.

The levels change what is shown, never the scale. Level 3 is the whole artifact; levels 1 and 2
hide nodes and re-route the edges that ran through them, so the sequence stays truthful with
fewer boxes; level 4 shows level 3 plus where every signal comes from and how fresh it is.

    1 Outcome     what this is for            (a CEO reads this)
    2 Workflow    what happens, in order      (an ops manager reads this)
    3 Decisions   the whole artifact          (an analyst reads this)
    4 Data        where the signals come from (whoever is debugging reads this)
    9 Implementation                          M10

One projection function does all of it: choose the visible set, then reconnect. Collapsing is
path-preserving — if the original graph could get from A to B through hidden nodes, the view
keeps an edge from A to B carrying the branch labels it passed through. A view that quietly
drops a path would be a lie about behavior, which is worse than a busy canvas.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable

LEVELS: dict[int, dict[str, str]] = {
    1: {"name": "Outcome", "audience": "What this capability is for, and what it is measured by."},
    2: {"name": "Workflow", "audience": "What happens, in order, with the decisions collapsed to branch labels."},
    3: {"name": "Decisions", "audience": "The whole artifact: every node, every rule, every threshold."},
    4: {"name": "Data", "audience": "Every signal each node reads, its source, and whether it is fresh."},
}


@dataclass
class ProjectedEdge:
    source: str
    target: str
    label: str | None = None
    via: list[str] = field(default_factory=list)
    #: every distinct route this edge stands for, when folding merged several
    paths: list[str] = field(default_factory=list)

    @property
    def collapsed(self) -> bool:
        return bool(self.via)


def _adjacency(graph: dict) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {node["id"]: [] for node in graph["nodes"]}
    for edge in graph["edges"]:
        out[edge["from"]].append(edge)
    return out


def _visible_ids(graph: dict, level: int) -> list[str]:
    nodes = graph["nodes"]
    if level == 1:
        targets = {e["to"] for e in graph["edges"]}
        sources = {e["from"] for e in graph["edges"]}
        entries = [n["id"] for n in nodes if n["id"] not in targets]
        terminals = [n["id"] for n in nodes if n["id"] not in sources]
        return [n["id"] for n in nodes if n["id"] in set(entries) | set(terminals)]
    if level == 2:
        return [n["id"] for n in nodes if n["type"] != "decision"]
    return [n["id"] for n in nodes]


def _reconnect(graph: dict, visible: Iterable[str]) -> list[ProjectedEdge]:
    """Edges between visible nodes, walking through hidden ones and keeping their labels."""
    visible_set = set(visible)
    adjacency = _adjacency(graph)
    edges: list[ProjectedEdge] = []
    seen: set[tuple[str, str, str]] = set()

    def walk(origin: str, current: str, labels: list[str], via: list[str], depth: int) -> None:
        if depth > len(graph["nodes"]) + 1:
            return  # graph is acyclic (asserted in tests); this is belt and braces
        for edge in adjacency.get(current, []):
            label = edge.get("label") or edge.get("when")
            next_labels = [*labels, label] if label else labels
            if edge["to"] in visible_set:
                shown = " · ".join(next_labels[:2]) if next_labels else None
                key = (origin, edge["to"], shown or "")
                if key not in seen:
                    seen.add(key)
                    edges.append(ProjectedEdge(origin, edge["to"], shown, list(via)))
            else:
                walk(origin, edge["to"], next_labels, [*via, edge["to"]], depth + 1)

    for node_id in visible_set:
        walk(node_id, node_id, [], [], 0)

    # Several distinct routes can fold onto the same pair of visible nodes. Drawing them as
    # overlapping lines with colliding labels reads as one messy edge; merging them into one
    # edge that says how many routes it stands for keeps the count honest and legible.
    merged: dict[tuple[str, str], ProjectedEdge] = {}
    for edge in edges:
        key = (edge.source, edge.target)
        if key not in merged:
            merged[key] = ProjectedEdge(edge.source, edge.target, edge.label, edge.via,
                                        [edge.label] if edge.label else [])
            continue
        existing = merged[key]
        if edge.label and edge.label not in existing.paths:
            existing.paths.append(edge.label)
        if not edge.via:
            existing.via = []  # a direct route wins over a folded one

    for edge in merged.values():
        if len(edge.paths) > 1:
            edge.label = f"{len(edge.paths)} paths"
    return list(merged.values())


def _signal_reads(graph: dict) -> dict[str, list[str]]:
    """Which logical signals each node reads. Trigger signals attach to the entry node."""
    from sim.expr import identifiers, parse

    reads: dict[str, set[str]] = {node["id"]: set() for node in graph["nodes"]}
    locals_ = {n["decision"]["output"] for n in graph["nodes"] if n["type"] == "decision"}

    for node in graph["nodes"]:
        decision = node.get("decision")
        if not decision:
            continue
        reads[node["id"]].update(inp["signal"] for inp in decision["inputs"])
        for rule in decision.get("rules", []):
            reads[node["id"]].update(identifiers(parse(rule["if"])) - locals_)

    for edge in graph["edges"]:
        if edge.get("when"):
            reads[edge["from"]].update(identifiers(parse(edge["when"])) - locals_)

    entry = graph["nodes"][0]["id"]
    for trigger in graph["triggers"]:
        reads[entry].add(trigger["signal"])
        if trigger.get("condition"):
            reads[entry].update(identifiers(parse(trigger["condition"])) - locals_)

    return {node_id: sorted(signals) for node_id, signals in reads.items()}


def binding_health(graph: dict) -> list[dict]:
    """Per-binding freshness, measured against the seeded population.

    `stale_share` is Computed: the fraction of shipments served a value older than the SLA the
    graph itself declares. `unhandled_staleness` is a structural lint — the binding says
    `on_breach: fallback`, staleness demonstrably occurs, and no decision reading that signal
    declares a fallback keyed on staleness. It is derived, not hardcoded: nothing here names a
    specific signal or a specific defect.
    """
    from sim.dataset import load
    from sim.signals import registry

    data = load()
    reg = registry()
    reads = _signal_reads(graph)

    fallbacks_by_signal: dict[str, set[str]] = {}
    for node in graph["nodes"]:
        decision = node.get("decision")
        fallback = (decision or {}).get("fallback")
        if not fallback:
            continue
        for signal in reads[node["id"]]:
            fallbacks_by_signal.setdefault(signal, set()).add(fallback["on"])

    rows = []
    for binding in graph["data_bindings"]:
        logical = binding["logical"]
        signal = reg.get(logical)
        as_of = (signal.spec.get("as_of_column") if signal else None)
        sla = float(binding["freshness_sla_hours"])

        stale_share: float | None = None
        if as_of:
            ages = data.column(as_of).astype(float)
            stale_share = round(float((ages > sla).mean()), 4)

        declared = fallbacks_by_signal.get(logical, set())
        readers = sorted(nid for nid, signals in reads.items() if logical in signals)

        # Matched per SIGNAL, not per node. A decision that falls back on ETA staleness has said
        # nothing about the freshness of the other three signals it reads, and treating one as
        # cover for the others would make the lint quietly useless.
        own_condition = signal.spec.get("staleness_condition") if signal else None
        handles_staleness = bool(own_condition and own_condition in declared)

        unhandled = bool(
            readers                                   # nobody reads it => a different problem
            and binding.get("on_breach") == "fallback"
            and stale_share
            and stale_share > 0
            and not handles_staleness
        )

        source = binding["source"]
        rows.append({
            "logical": logical,
            # the semantic entity is what the graph is actually bound to; the physical hint is
            # illustrative only and is badged Mock wherever it is shown
            "source": f"{source['entity']}.{source['field']}",
            "source_layer": source["layer"],
            "physical_hint": binding.get("physical_hint"),
            "mapping_valid_from": binding.get("valid_from"),
            "mapping_recorded_at": binding.get("recorded_at"),
            "freshness_sla_hours": sla,
            "on_breach": binding.get("on_breach", "warn"),
            "measurable": as_of is not None,
            "stale_share": stale_share,
            "read_by": readers,
            "declared_fallbacks": sorted(declared),
            "staleness_condition": own_condition,
            "unread": not readers,
            "unhandled_staleness": unhandled,
        })
    return rows


def project(graph: dict, level: int) -> dict[str, Any]:
    if level not in LEVELS:
        raise ValueError(f"level must be one of {sorted(LEVELS)}; level 9 arrives at M10")

    visible = _visible_ids(graph, level)
    edges = _reconnect(graph, visible)
    hidden = [n["id"] for n in graph["nodes"] if n["id"] not in set(visible)]

    view: dict[str, Any] = {
        "level": level,
        "name": LEVELS[level]["name"],
        "audience": LEVELS[level]["audience"],
        "visible": visible,
        "hidden": hidden,
        "edges": [
            {"from": e.source, "to": e.target, "label": e.label, "via": e.via,
             "collapsed": e.collapsed, "paths": e.paths}
            for e in edges
        ],
    }
    if level >= 3:
        view["decisions"] = _decision_weights(graph)
    if level == 4:
        view["signal_reads"] = _signal_reads(graph)
        view["bindings"] = binding_health(graph)
    return view


def _decision_weights(graph: dict) -> dict[str, list[dict]]:
    """Authored weights, plus the share of the score each one actually carries.

    The distinction matters for provenance. A weight of 0.40 is *authored* — it is the artifact,
    not a claim about the world, so it carries no badge. "47% of the score" is *derived* from the
    other weights and is Computed. Rendering the second as though it were the first would be the
    kind of quiet category error the badge system exists to prevent.
    """
    from app.provenance import computed

    out: dict[str, list[dict]] = {}
    for node in graph["nodes"]:
        decision = node.get("decision")
        if not decision:
            continue
        total = sum(inp["weight"] for inp in decision["inputs"]) or 1.0
        out[node["id"]] = [
            {
                "signal": inp["signal"],
                "weight": inp["weight"],
                "direction": inp.get("direction", "higher_increases"),
                "envelope": inp.get("envelope"),
                "share": computed(
                    round(inp["weight"] / total, 4),
                    formula=f"{inp['weight']} ÷ {round(total, 4)} (weights are normalised to 1 at evaluation)",
                    numerator=inp["weight"], denominator=round(total, 4),
                    n=len(decision["inputs"]), basis=f"decision {node['id']}", unit="share",
                ).model_dump(),
            }
            for inp in decision["inputs"]
        ]
    return out


def project_all(graph: dict) -> list[dict[str, Any]]:
    return [project(graph, level) for level in sorted(LEVELS)]
