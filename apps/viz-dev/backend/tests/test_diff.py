"""M8 gate: two versions produce a behavioral diff, in operations language.

The diff is the pull request. What makes it one rather than a JSON patch viewer: it names the
population that actually moved, it reports policy breaches the change introduces, and it says
what happened in sentences an operations manager can check.
"""

from __future__ import annotations

import copy

import pytest
from fastapi.testclient import TestClient

from app.diffengine.semantic import (
    policy_conflicts,
    population_affected,
    structural_changes,
)
from app.main import app
from app.overlay import seed_graphs
from sim.compile import compile_graph
from sim.dataset import load
from sim.interpret import run

CAP = "cap.freight.exception.documentation_late"
DEMO_EDIT = {
    "node_id": "n5",
    "schedule": [{"node_id": "n1", "at": 72}, {"node_id": "n4", "at": 48}],
    "weights": {"shipment.hours_to_lfd": 0.35},
    "thresholds": {"escalate_above": 0.55},
    "change_note": "proactive check",
}


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def diff(client: TestClient) -> dict:
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    return client.post(f"/api/capabilities/{CAP}/diff").json()


def node(graph: dict, node_id: str) -> dict:
    return next(n for n in graph["nodes"] if n["id"] == node_id)


# ------------------------------------------------------------------ structural

def test_no_change_produces_no_diff(client: TestClient) -> None:
    result = client.post(f"/api/capabilities/{CAP}/diff").json()
    assert result["unchanged"]
    assert result["changes"] == []


def test_the_diff_names_what_moved_in_operational_terms(diff: dict) -> None:
    phrases = [c["phrase"] for element in diff["changes"] for c in element["changes"]]
    assert "fires at on arrival → T−72h" in phrases
    assert "shipment.hours_to_lfd  0.2 → 0.35" in phrases
    assert "escalate_above  0.7 → 0.55" in phrases


def test_the_diff_contains_no_json_patch_vocabulary(diff: dict) -> None:
    """"It's written in operations, not TypeScript" has to survive inspection."""
    blob = str(diff["changes"]).lower()
    for token in ("/nodes/", "op:", '"replace"', '"add"', "jsonpatch", "$.nodes"):
        assert token not in blob, f"diff leaks patch syntax: {token}"


def test_every_structural_kind_is_detected() -> None:
    before = seed_graphs()[CAP]

    added = copy.deepcopy(before)
    added["nodes"].append({"id": "n20", "type": "state", "label": "Held"})
    assert any(c.changes[0].phrase == "step added" for c in structural_changes(before, added))

    removed = copy.deepcopy(before)
    removed["edges"] = [e for e in removed["edges"] if e["to"] != "n6"]
    assert any("path removed" in c.changes[0].phrase for c in structural_changes(before, removed))

    policy = copy.deepcopy(before)
    policy["policies"][1]["statement"] = "A different internal rule entirely."
    assert any(c.kind == "policy" for c in structural_changes(before, policy))

    binding = copy.deepcopy(before)
    binding["data_bindings"] = binding["data_bindings"][:-1]
    assert any(c.kind == "data_binding" for c in structural_changes(before, binding))

    rule = copy.deepcopy(before)
    node(rule, "n5")["decision"]["rules"][0]["authoritative"] = False
    assert any("advisory" in c.changes[0].phrase for c in structural_changes(before, rule))


# ------------------------------------------------------------------ population

def test_population_affected_counts_paths_that_actually_moved() -> None:
    """Not "shipments matching the changed condition" — that over-counts every shipment the
    condition touches whether or not the outcome moved."""
    data = load()
    before = seed_graphs()[CAP]
    after = copy.deepcopy(before)
    node(after, "n1")["at"] = 72
    node(after, "n4")["at"] = 48

    before_run = run(compile_graph(before), data)
    after_run = run(compile_graph(after), data)
    affected = population_affected(before_run, after_run)

    recomputed = sum(
        1 for a, b in zip(before_run.runs, after_run.runs, strict=True) if a.path != b.path
    )
    assert affected["count"] == recomputed
    assert 0 < affected["count"] < affected["total"]
    assert affected["share"] == pytest.approx(recomputed / affected["total"], abs=1e-4)


def test_population_affected_is_zero_for_an_identical_graph() -> None:
    data = load()
    graph = seed_graphs()[CAP]
    result = run(compile_graph(graph), data)
    assert population_affected(result, result)["count"] == 0


# ------------------------------------------------------------------ policy conflicts

def test_a_conflict_is_an_increase_in_breaches_not_their_existence() -> None:
    """The shipped baseline already files some entries without an ISF. That is a defect the
    change inherits, not one it introduced, and blaming the change for it would be wrong."""
    data = load()
    graph = seed_graphs()[CAP]
    result = run(compile_graph(graph), data)
    rows = policy_conflicts(result, result, graph)
    assert rows, "expected the baseline to breach at least one policy"
    assert all(row["before"] == row["after"] for row in rows)
    assert not any(row["conflict"] for row in rows)


def test_the_proactive_change_introduces_a_real_policy_conflict(diff: dict) -> None:
    """Filing earlier means more entries filed while the ISF is still outstanding. The delta
    panel cannot see this; the diff can, and it is the reason the diff exists."""
    conflicts = [c for c in diff["policy_conflicts"] if c["conflict"]]
    assert conflicts, "expected the earlier filing point to increase ISF breaches"
    assert diff["conflict_count"] == len(conflicts)
    for conflict in conflicts:
        assert conflict["after"] > conflict["before"]
        assert conflict["statement"]


def test_policies_without_a_check_are_not_reported() -> None:
    """A policy with no machine-checkable form cannot be violated by a run, and claiming
    otherwise would put an unfalsifiable row in the panel."""
    data = load()
    graph = seed_graphs()[CAP]
    result = run(compile_graph(graph), data)
    checkable = {p["id"] for p in graph["policies"] if p.get("check")}
    reported = {row["policy_id"] for row in policy_conflicts(result, result, graph)}
    assert reported <= checkable


# ------------------------------------------------------------------ consequence

def test_the_consequence_is_computed_not_estimated(diff: dict) -> None:
    """It is a deterministic template over computed values. Badging a sentence made of computed
    numbers as Estimated would be a lie in the other direction."""
    assert diff["consequence"]["badge"] == "Computed"
    assert "No model wrote this sentence" in diff["consequence"]["note"]


def test_the_consequence_quotes_the_same_numbers_the_delta_panel_shows(
    client: TestClient, diff: dict
) -> None:
    delta = {r["metric"]: r for r in client.post(f"/api/capabilities/{CAP}/delta").json()["rows"]}
    text = diff["consequence"]["text"]
    assert f"{delta['doc_holds']['before']:,.0f} → {delta['doc_holds']['after']:,.0f}" in text
    assert f"{delta['outreach_actions']['pct']:+.1f}%" in text


def test_the_consequence_states_the_honest_negative(diff: dict) -> None:
    text = diff["consequence"]["text"]
    assert "Outreach rises" in text
    assert "did not yet have the document" in text


def test_the_consequence_is_deterministic(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    first = client.post(f"/api/capabilities/{CAP}/diff").json()["consequence"]["text"]
    second = client.post(f"/api/capabilities/{CAP}/diff").json()["consequence"]["text"]
    assert first == second


# ------------------------------------------------------------------ tiering surface

def test_the_diff_carries_a_tier_with_its_reasons(diff: dict) -> None:
    """Addendum §B: a badge, a one-line reason, and a `?` listing the specific elements."""
    tier = diff["tier"]
    assert tier["tier"] == 1
    assert tier["headline"]
    assert tier["reasons"]
    assert all(r["element"] and r["detail"] for r in tier["reasons"])


def test_the_deploy_label_is_chosen_by_the_tier(diff: dict) -> None:
    assert diff["tier"]["deploy_label"] == f"Request approval — Tier {diff['tier']['tier']}"


def test_a_policy_edit_shows_tier_two_in_the_diff(client: TestClient) -> None:
    client.post(
        f"/api/capabilities/{CAP}/edit",
        json={"node_id": "n5", "rules": [{"id": "r1", "authoritative": False}]},
    )
    result = client.post(f"/api/capabilities/{CAP}/diff").json()
    assert result["tier"]["tier"] == 2
    assert result["tier"]["deploy_label"].startswith("Request approval")
