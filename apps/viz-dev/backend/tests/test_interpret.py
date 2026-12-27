"""M11 gate: natural language mutates the graph safely.

"Safely" has a specific meaning here: a model can only propose a patch in the same restricted
surface a slider can reach, and nothing it proposes reaches the graph without a person
approving it. Both are properties of the types, not of the prompt.
"""

from __future__ import annotations

import os

import pytest
from fastapi.testclient import TestClient

from app.api.edit import DecisionEdit
from app.llm import interpret as llm
from app.main import app
from app.overlay import seed_graphs

CAP = "cap.freight.exception.documentation_late"


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


# ------------------------------------------------------------------ the demo never needs a key

def test_the_demo_runs_with_no_api_key(monkeypatch) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("MOCK_LLM", "1")
    proposal = llm.propose("check documents earlier", seed_graphs()[CAP])
    assert proposal.source == "canned"
    assert proposal.patch


def test_mock_is_the_default() -> None:
    assert os.environ.get("MOCK_LLM", "1") == "1"
    assert llm.mock_enabled()


@pytest.mark.parametrize("entry", llm.CANNED, ids=[e["id"] for e in llm.CANNED])
def test_every_scripted_phrasing_produces_a_valid_patch(
    client: TestClient, entry: dict
) -> None:
    text = entry["keywords"][0]
    proposal = client.post(f"/api/capabilities/{CAP}/interpret", json={"text": text}).json()
    assert proposal["matched"] == entry["id"], proposal["matched"]
    assert proposal["valid"], proposal["errors"]
    assert proposal["tier"]["tier"] in (0, 1, 2, 3)


def test_an_unrecognised_request_fails_gracefully(client: TestClient) -> None:
    proposal = client.post(
        f"/api/capabilities/{CAP}/interpret", json={"text": "make the canvas blue"}
    ).json()
    assert not proposal["valid"]
    assert proposal["patch"] == {}
    assert "No scripted phrasing matched" in proposal["restatement"]


# ------------------------------------------------------------------ it cannot reach further

def test_the_patch_surface_cannot_express_a_structural_change() -> None:
    """The strongest safety property in the build: a model literally has no field with which to
    add a node, add a binding, or write an expression."""
    fields = set(DecisionEdit.model_fields)
    for forbidden in ("nodes", "edges", "policies", "data_bindings", "expression",
                      "when", "goal", "inputs", "capability_id"):
        assert forbidden not in fields, f"the patch surface can express {forbidden}"


@pytest.mark.parametrize("hostile", [
    {"nodes": [{"id": "n99", "type": "state", "label": "Hijacked"}]},
    {"policies": [{"id": "p9", "statement": "anything", "enforced_at": ["n8"]}]},
    {"data_bindings": [{"logical": "secret.field"}]},
    {"capability_id": "cap.something.else"},
    {"node_id": "n5", "weights": {"shipment.hours_to_lfd": 0.35}, "surprise": True},
])
def test_a_patch_reaching_outside_the_surface_is_refused_by_name(
    client: TestClient, monkeypatch, hostile: dict
) -> None:
    """Refused, not ignored. Silently discarding the attempt would be reported as success."""
    import app.api.edit as edit_module

    monkeypatch.setattr(
        edit_module, "propose",
        lambda text, graph, calls_used=0: llm.Proposal(
            restatement="Reach outside the surface.", patch=hostile, source="model",
        ),
    )
    proposal = client.post(f"/api/capabilities/{CAP}/interpret", json={"text": "x"}).json()
    assert not proposal["valid"], f"{hostile} was accepted"
    assert proposal["errors"]

    # and the same refusal on the route that actually writes
    assert client.post(f"/api/capabilities/{CAP}/edit", json=hostile).status_code == 422


def test_interpret_never_saves_anything(client: TestClient) -> None:
    """A proposal is a proposal. Approval is a separate, explicit call."""
    before = client.get(f"/api/capabilities/{CAP}").json()["intent_version"]
    client.post(f"/api/capabilities/{CAP}/interpret", json={"text": "escalate sooner"})
    assert client.get(f"/api/capabilities/{CAP}").json()["intent_version"] == before
    assert client.post(
        f"/api/capabilities/{CAP}/interpret", json={"text": "escalate sooner"}
    ).json()["approved"] is False


def test_approving_goes_through_the_same_route_a_slider_uses(client: TestClient) -> None:
    proposal = client.post(
        f"/api/capabilities/{CAP}/interpret", json={"text": "escalate sooner"}
    ).json()
    result = client.post(f"/api/capabilities/{CAP}/edit", json=proposal["patch"]).json()
    assert result["intent_version"] == proposal["would_become"]
    assert result["tier"]["tier"] == proposal["tier"]["tier"]


def test_a_live_call_that_fails_degrades_to_canned(monkeypatch) -> None:
    """The demo must never break because of a rate limit or an outage."""
    monkeypatch.setenv("MOCK_LLM", "0")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not-a-real-key")
    monkeypatch.setattr(
        llm, "_from_model",
        lambda text, graph: (_ for _ in ()).throw(RuntimeError("upstream is down")),
    )
    proposal = llm.propose("escalate sooner", seed_graphs()[CAP])
    assert proposal.source == "canned"
    assert any("model call failed" in note for note in proposal.notes)
    assert proposal.patch


def test_exceeding_the_session_budget_degrades_to_canned(monkeypatch) -> None:
    monkeypatch.setenv("MOCK_LLM", "0")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not-a-real-key")
    proposal = llm.propose(
        "escalate sooner", seed_graphs()[CAP], calls_used=llm.MAX_CALLS_PER_SESSION
    )
    assert proposal.source == "canned"
    assert any("budget" in note for note in proposal.notes)


def test_the_editable_surface_handed_to_a_model_lists_only_parameters() -> None:
    surface = llm._editable_surface(seed_graphs()[CAP])
    for line in surface.splitlines():
        assert line.split(":")[0] in {"schedule", "weight", "threshold", "rule", "fallback"}


def test_numerals_are_stripped_with_no_exemptions() -> None:
    assert llm.strip_numerals("threshold 0.55 over 2,000 shipments") == "threshold … over … shipments"
    assert not any(c.isdigit() for c in llm.strip_numerals("v1 · 72h · 44.3%"))
