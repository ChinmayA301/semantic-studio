"""M5 gate: a weight change writes v+1 in-session, and sessions cannot see each other."""

from __future__ import annotations

import copy

import pytest
from fastapi.testclient import TestClient

from app.diffengine.tiering import compute_tier
from app.main import app
from app.overlay import seed_graphs


def node(graph: dict, node_id: str) -> dict:
    """By id, never by position — the authored node order is not id order."""
    return next(n for n in graph["nodes"] if n["id"] == node_id)

CAP = "cap.freight.exception.documentation_late"
VESSEL = "cap.freight.exception.vessel_delay_eta_slip"


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


def weight_edit(**overrides) -> dict:
    return {
        "node_id": "n5",
        "weights": {"shipment.hours_to_lfd": 0.35},
        "thresholds": {},
        "rules": [],
        "change_note": "urgency should carry more of the score",
        **overrides,
    }


# ------------------------------------------------------------------ versioning

def test_a_weight_change_writes_the_next_version(client: TestClient) -> None:
    assert client.get(f"/api/capabilities/{CAP}").json()["intent_version"] == 1
    result = client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit()).json()
    assert result["intent_version"] == 2
    assert result["derived_from"] == 1
    assert client.get(f"/api/capabilities/{CAP}").json()["intent_version"] == 2


def test_versions_are_append_only(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit())
    client.post(f"/api/capabilities/{CAP}/edit",
                json=weight_edit(weights={"shipment.hours_to_lfd": 0.4}))
    versions = client.get(f"/api/capabilities/{CAP}/versions").json()["versions"]
    assert [v["intent_version"] for v in versions] == [1, 2, 3]
    assert [v["derived_from"] for v in versions] == [None, 1, 2]
    # the earlier version is unchanged, not overwritten
    assert versions[1]["change_note"] == "urgency should carry more of the score"


def test_the_seed_graph_is_never_mutated(client: TestClient) -> None:
    before = copy.deepcopy(seed_graphs()[CAP])
    client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit())
    assert seed_graphs()[CAP] == before


def test_edits_are_scoped_to_a_session(client: TestClient) -> None:
    """Two visitors on the public demo must not see each other's work."""
    other = TestClient(app)
    client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit())
    assert client.get(f"/api/capabilities/{CAP}").json()["intent_version"] == 2
    assert other.get(f"/api/capabilities/{CAP}").json()["intent_version"] == 1


def test_reset_restores_the_seed(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit())
    result = client.post("/api/session/reset").json()
    assert result["discarded_versions"] == 1
    assert client.get(f"/api/capabilities/{CAP}").json()["intent_version"] == 1


def test_projections_follow_the_edited_version(client: TestClient) -> None:
    """The canvas and the inspector must describe the version the session is on."""
    client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit())
    views = client.get(f"/api/capabilities/{CAP}/views").json()["views"]
    level3 = next(v for v in views if v["level"] == 3)
    lfd = next(i for i in level3["decisions"]["n5"] if i["signal"] == "shipment.hours_to_lfd")
    assert lfd["weight"] == 0.35


# ------------------------------------------------------------------ what may be edited

def test_only_decision_nodes_are_editable(client: TestClient) -> None:
    response = client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit(node_id="n3"))
    assert response.status_code == 404


def test_adding_an_input_is_refused(client: TestClient) -> None:
    """Changing what a decision reads is structural, not a parameter edit — a different act
    with a different tier, and the parameter endpoint must not quietly perform it."""
    response = client.post(
        f"/api/capabilities/{CAP}/edit",
        json=weight_edit(weights={"terminal.berth_congestion": 0.3}),
    )
    assert response.status_code == 400
    assert "not inputs" in response.json()["detail"]


def test_unknown_threshold_is_refused(client: TestClient) -> None:
    response = client.post(
        f"/api/capabilities/{CAP}/edit", json=weight_edit(thresholds={"nope": 0.5})
    )
    assert response.status_code == 400


def test_an_edit_producing_an_invalid_graph_is_refused(client: TestClient) -> None:
    """Weights are bounded 0..1 by the schema. An invalid edit is a first-class UI state
    carrying the schema's own message, never a crash."""
    response = client.post(
        f"/api/capabilities/{CAP}/edit",
        json=weight_edit(weights={"shipment.hours_to_lfd": 4.0}),
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["errors"], detail
    assert client.get(f"/api/capabilities/{CAP}").json()["intent_version"] == 1


def test_a_no_op_edit_is_refused(client: TestClient) -> None:
    response = client.post(
        f"/api/capabilities/{CAP}/edit", json=weight_edit(weights={}, thresholds={}, rules=[])
    )
    assert response.status_code == 400


# ------------------------------------------------------------------ preview

def test_preview_does_not_save(client: TestClient) -> None:
    preview = client.post(f"/api/capabilities/{CAP}/preview", json=weight_edit()).json()
    assert preview["would_become"] == 2
    assert client.get(f"/api/capabilities/{CAP}").json()["intent_version"] == 1


def test_preview_says_simulation_is_unavailable(client: TestClient) -> None:
    """Verification gain must be visible at the point of edit. Until the simulator exists the
    honest thing is to say so, not to imply the change has been evaluated."""
    preview = client.post(f"/api/capabilities/{CAP}/preview", json=weight_edit()).json()
    assert preview["simulation"]["available"] is False
    assert "M7" in preview["simulation"]["note"]


# ------------------------------------------------------------------ tiering

def test_a_weight_inside_its_envelope_is_tier_zero_and_provisional(client: TestClient) -> None:
    tier = client.post(f"/api/capabilities/{CAP}/preview", json=weight_edit()).json()["tier"]
    assert tier["tier"] == 0
    assert tier["provisional"] is True, "tier 0 needs behavior tests, which need the simulator"
    assert tier["deploy_label"] == "Deploy (simulated)"


def test_a_weight_outside_its_envelope_is_tier_one(client: TestClient) -> None:
    tier = client.post(
        f"/api/capabilities/{CAP}/preview",
        json=weight_edit(weights={"shipment.hours_to_lfd": 0.9}),
    ).json()["tier"]
    assert tier["tier"] == 1
    assert "OUTSIDE" in tier["headline"]
    assert tier["deploy_label"].startswith("Request approval")


def test_a_threshold_inside_its_envelope_is_tier_zero(client: TestClient) -> None:
    tier = client.post(
        f"/api/capabilities/{CAP}/preview",
        json=weight_edit(weights={}, thresholds={"escalate_above": 0.55}),
    ).json()["tier"]
    assert tier["tier"] == 0


def test_toggling_an_authoritative_rule_is_tier_two(client: TestClient) -> None:
    tier = client.post(
        f"/api/capabilities/{CAP}/preview",
        json=weight_edit(weights={}, rules=[{"id": "r1", "authoritative": False}]),
    ).json()["tier"]
    assert tier["tier"] == 2
    assert "authoritative" in tier["headline"]


def test_changing_the_fallback_is_tier_one(client: TestClient) -> None:
    """Fixing the seeded defect is a real change to behavior, not a dial."""
    tier = client.post(
        f"/api/capabilities/{CAP}/preview",
        json=weight_edit(weights={}, fallback_on="shipper_stats_stale"),
    ).json()["tier"]
    assert tier["tier"] == 1


def test_a_policy_edit_can_never_compute_below_tier_two() -> None:
    """Addendum §B's stated guarantee, checked directly against the tiering engine."""
    seed = seed_graphs()[CAP]
    for index in range(len(seed["policies"])):
        after = copy.deepcopy(seed)
        after["policies"][index]["statement"] = "Rewritten policy statement for the test."
        assert compute_tier(seed, after).tier >= 2

        removed = copy.deepcopy(seed)
        del removed["policies"][index]
        assert compute_tier(seed, removed).tier >= 2


def test_every_tier_is_reachable_from_the_authored_capabilities() -> None:
    """Addendum §B asks for this explicitly — a tier nothing can produce is not a control."""
    seed = seed_graphs()[CAP]
    reached: dict[int, str] = {}

    tier0 = copy.deepcopy(seed)
    node(tier0, "n5")["decision"]["thresholds"]["escalate_above"] = 0.55
    reached[compute_tier(seed, tier0).tier] = "threshold inside envelope"

    tier1 = copy.deepcopy(seed)
    node(tier1, "n1")["at"] = 72
    reached[compute_tier(seed, tier1).tier] = "moved the trigger event"

    tier2 = copy.deepcopy(seed)
    tier2["policies"][0]["statement"] = "A different regulatory statement entirely."
    reached[compute_tier(seed, tier2).tier] = "policy edit"

    tier3 = copy.deepcopy(seed)
    tier3["systems_affected"] = [*seed["systems_affected"], "New TMS"]
    reached[compute_tier(seed, tier3).tier] = "new system"

    assert set(reached) == {0, 1, 2, 3}, reached


def test_no_envelope_means_no_tier_zero() -> None:
    """Fails closed. Deleting an envelope must reclassify the same change upward."""
    seed = seed_graphs()[CAP]
    stripped = copy.deepcopy(seed)
    decision = node(stripped, "n5")["decision"]
    decision["threshold_envelopes"].pop("escalate_above")

    after_with = copy.deepcopy(seed)
    node(after_with, "n5")["decision"]["thresholds"]["escalate_above"] = 0.55
    assert compute_tier(seed, after_with).tier == 0

    after_without = copy.deepcopy(stripped)
    node(after_without, "n5")["decision"]["thresholds"]["escalate_above"] = 0.55
    assert compute_tier(stripped, after_without).tier == 1


def test_saved_version_carries_the_computed_tier(client: TestClient) -> None:
    """change_tier is computed, never authored — and the null-iff-no-predecessor invariant
    from the schema has to keep holding on versions the editor produces."""
    result = client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit()).json()
    versions = result["versions"]
    assert versions[0]["change_tier"] is None and versions[0]["derived_from"] is None
    assert versions[1]["change_tier"] == 0 and versions[1]["derived_from"] == 1


def test_capabilities_are_edited_independently(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/edit", json=weight_edit())
    assert client.get(f"/api/capabilities/{VESSEL}").json()["intent_version"] == 1
