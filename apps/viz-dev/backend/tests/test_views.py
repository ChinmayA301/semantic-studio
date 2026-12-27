"""M4 gate: semantic zoom changes the view, not the scale.

The property that matters is that a level can hide nodes without lying about behavior. If a
route exists in the full graph, every level must still show a route between the same visible
endpoints — otherwise a reader at level 2 draws conclusions the artifact does not support.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.views.project import LEVELS, binding_health, project, project_all

REPO = Path(__file__).resolve().parents[2]
CAPS = sorted((REPO / "backend" / "seedgen" / "capabilities").glob("*.v1.json"))
GRAPHS = [json.loads(p.read_text()) for p in CAPS]
IDS = [p.stem for p in CAPS]


@pytest.fixture(params=GRAPHS, ids=IDS)
def graph(request: pytest.FixtureRequest) -> dict:
    return request.param


def _reachable(edges: list[tuple[str, str]], start: str) -> set[str]:
    seen, frontier = {start}, [start]
    while frontier:
        current = frontier.pop()
        for a, b in edges:
            if a == current and b not in seen:
                seen.add(b)
                frontier.append(b)
    return seen


def test_all_levels_project(graph: dict) -> None:
    views = project_all(graph)
    assert [v["level"] for v in views] == sorted(LEVELS)


def test_level_9_is_not_a_projection(graph: dict) -> None:
    """Level 9 is the generated artifact, not a view of the graph. It arrives at M10."""
    with pytest.raises(ValueError):
        project(graph, 9)


def test_levels_show_strictly_more_as_you_descend(graph: dict) -> None:
    counts = [len(project(graph, level)["visible"]) for level in sorted(LEVELS)]
    assert counts[0] < counts[1] < counts[2], counts
    assert counts[2] == counts[3] == len(graph["nodes"]), "levels 3 and 4 show the whole artifact"


def test_level_3_is_the_unmodified_graph(graph: dict) -> None:
    view = project(graph, 3)
    assert set(view["visible"]) == {n["id"] for n in graph["nodes"]}
    assert not view["hidden"]
    assert {(e["from"], e["to"]) for e in view["edges"]} == {
        (e["from"], e["to"]) for e in graph["edges"]
    }
    assert not any(e["collapsed"] for e in view["edges"])


def test_level_2_hides_every_decision(graph: dict) -> None:
    view = project(graph, 2)
    decisions = {n["id"] for n in graph["nodes"] if n["type"] == "decision"}
    assert decisions, "a capability with no decisions would make level 2 meaningless"
    assert set(view["hidden"]) == decisions


def test_folding_never_drops_a_path(graph: dict) -> None:
    """The load-bearing invariant. Whatever a visible node could reach in the full graph, it
    must still reach in every projection — a view that quietly loses a branch is a lie."""
    full = [(e["from"], e["to"]) for e in graph["edges"]]
    for level in sorted(LEVELS):
        view = project(graph, level)
        visible = set(view["visible"])
        projected = [(e["from"], e["to"]) for e in view["edges"]]
        for node_id in visible:
            expected = _reachable(full, node_id) & visible
            actual = _reachable(projected, node_id) & visible
            assert expected == actual, (
                f"level {level}: from {node_id} the full graph reaches "
                f"{sorted(expected - actual)} but the view does not"
            )


def test_folding_never_invents_a_path(graph: dict) -> None:
    full = [(e["from"], e["to"]) for e in graph["edges"]]
    for level in sorted(LEVELS):
        view = project(graph, level)
        for edge in view["edges"]:
            assert edge["to"] in _reachable(full, edge["from"]), (
                f"level {level} shows {edge['from']}->{edge['to']}, which the graph does not"
            )


def test_parallel_routes_merge_into_one_edge(graph: dict) -> None:
    """Overlapping edges between the same pair render as one messy line with colliding labels."""
    for level in sorted(LEVELS):
        pairs = [(e["from"], e["to"]) for e in project(graph, level)["edges"]]
        assert len(pairs) == len(set(pairs)), f"level {level} has duplicate edges"
    outcome = project(graph, 1)
    for edge in outcome["edges"]:
        if len(edge["paths"]) > 1:
            assert edge["label"] == f"{len(edge['paths'])} paths"


def test_level_1_shows_entry_and_terminal_states_only(graph: dict) -> None:
    view = project(graph, 1)
    targets = {e["to"] for e in graph["edges"]}
    sources = {e["from"] for e in graph["edges"]}
    expected = {n["id"] for n in graph["nodes"] if n["id"] not in targets or n["id"] not in sources}
    assert set(view["visible"]) == expected


def test_level_4_reports_signal_reads_for_every_node(graph: dict) -> None:
    view = project(graph, 4)
    assert set(view["signal_reads"]) == {n["id"] for n in graph["nodes"]}
    decisions = [n for n in graph["nodes"] if n["type"] == "decision"]
    for node in decisions:
        reads = set(view["signal_reads"][node["id"]])
        assert {i["signal"] for i in node["decision"]["inputs"]} <= reads


def test_normalised_shares_sum_to_one(graph: dict) -> None:
    view = project(graph, 3)
    for node_id, inputs in view["decisions"].items():
        total = sum(i["share"]["value"] for i in inputs)
        assert total == pytest.approx(1.0, abs=1e-3), node_id
        for entry in inputs:
            assert entry["share"]["badge"] == "Computed"
            assert entry["share"]["formula"]


def test_binding_health_measures_staleness_against_the_declared_sla(graph: dict) -> None:
    rows = binding_health(graph)
    assert {r["logical"] for r in rows} == {b["logical"] for b in graph["data_bindings"]}
    for row in rows:
        if row["measurable"]:
            assert 0.0 <= row["stale_share"] <= 1.0
        else:
            assert row["stale_share"] is None


def test_the_seeded_fallback_defect_is_found_structurally() -> None:
    """The hero graph declares a fallback on a condition that cannot occur, so a stale value is
    used as if it were current. Nothing in the lint names that signal or that condition — it
    falls out of comparing the binding's on_breach against the fallbacks of its readers."""
    hero = next(g for g in GRAPHS if g["capability_id"].endswith("documentation_late"))
    flagged = [r for r in binding_health(hero) if r["unhandled_staleness"]]
    assert len(flagged) == 1, [r["logical"] for r in flagged]
    row = flagged[0]
    assert row["on_breach"] == "fallback"
    assert row["stale_share"] > 0
    assert not any(f.endswith("_stale") for f in row["declared_fallbacks"])


def test_the_lint_is_not_a_constant() -> None:
    """Guard against the lint firing on everything with a fallback-on-breach binding."""
    hero = next(g for g in GRAPHS if g["capability_id"].endswith("documentation_late"))
    rows = binding_health(hero)
    assert any(not r["unhandled_staleness"] for r in rows)
    # a signal nobody reads is a different finding, and must not be reported as unhandled
    for row in rows:
        if row["unread"]:
            assert not row["unhandled_staleness"], row["logical"]


def test_staleness_is_matched_per_signal_not_per_node() -> None:
    """A decision that falls back on one signal's staleness has said nothing about the others.

    The vessel capability's scoring node declares `eta_stale`. Every other signal it reads must
    still be judged on its own declared staleness_condition.
    """
    vessel = next(g for g in GRAPHS if g["capability_id"].endswith("vessel_delay_eta_slip"))
    row = {r["logical"]: r for r in binding_health(vessel)}["carrier.history_reliability"]

    # the reading node's fallback IS visible on this row ...
    assert "eta_stale" in row["declared_fallbacks"]
    # ... but it is not this signal's own staleness condition, so it must not count as cover
    assert row["staleness_condition"] != "eta_stale"

    # and per-signal matching is what decides the verdict: with a matching condition declared,
    # the same row would be handled; without one it is judged on its own merits.
    from app.views.project import binding_health as recompute

    patched = json.loads(json.dumps(vessel))
    scoring = next(n for n in patched["nodes"] if n["id"] == "n2")
    scoring["decision"]["fallback"] = {"on": "shipper_stats_stale", "action": "use_lane_median"}
    after = {r["logical"]: r for r in recompute(patched)}["carrier.history_reliability"]
    assert after["declared_fallbacks"] == ["shipper_stats_stale"]
    assert after["staleness_condition"] == row["staleness_condition"]
