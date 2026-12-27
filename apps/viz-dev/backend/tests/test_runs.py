"""M9 gate: the debugging loop closes — a run, a why, and a way back to the edit.

The property that matters is that the why panel descends intent and refuses to assert a cause
it has not checked.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app

CAP = "cap.freight.exception.documentation_late"
#: a shipment that runs the escalation decision on a stale binding and ends in demurrage
EXEMPLAR = "CILI-5125-MER-CHA"


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def trace(client: TestClient) -> dict:
    return client.get(f"/api/capabilities/{CAP}/runs/{EXEMPLAR}").json()


# ------------------------------------------------------------------ the list

def test_the_list_defaults_to_shipments_worth_looking_at(client: TestClient) -> None:
    """Two thousand successes is not a debugging tool."""
    listing = client.get(f"/api/capabilities/{CAP}/runs").json()
    assert listing["filter"] == "attention"
    assert 0 < listing["matching"] < listing["total"]
    assert all(r["status"] != "ok" for r in listing["runs"])


def test_the_list_includes_failures(client: TestClient) -> None:
    counts = client.get(f"/api/capabilities/{CAP}/runs").json()["counts"]
    assert counts["violations"] > 0, "a runs list with no failures cannot demonstrate anything"
    assert counts["holds"] > 0


def test_worst_first(client: TestClient) -> None:
    runs = client.get(f"/api/capabilities/{CAP}/runs?only=all&limit=200").json()["runs"]
    costs = [r["demurrage_cost"] for r in runs]
    assert costs == sorted(costs, reverse=True)


@pytest.mark.parametrize("only", ["all", "attention", "violations", "holds"])
def test_every_filter_is_consistent_with_its_count(client: TestClient, only: str) -> None:
    listing = client.get(f"/api/capabilities/{CAP}/runs?only={only}&limit=500").json()
    assert listing["matching"] == listing["counts"][only]


def test_an_unknown_shipment_is_a_404(client: TestClient) -> None:
    assert client.get(f"/api/capabilities/{CAP}/runs/NOPE-0000").status_code == 404


# ------------------------------------------------------------------ the trace

def test_the_trace_records_every_executed_step(trace: dict) -> None:
    assert [s["step_id"] for s in trace["steps"]] == trace["path"]
    assert trace["path"][0] == "n1" and trace["path"][-1] == "n9"


def test_the_trace_names_the_shipment_in_operational_terms(trace: dict) -> None:
    facts = trace["facts"]
    assert facts["lane_name"] and facts["carrier"] and facts["vessel"]


def test_the_trace_states_the_consequence(trace: dict) -> None:
    assert trace["outcome"]["consequence"]
    assert trace["outcome"]["demurrage_days"] > 0


# ------------------------------------------------------------------ the why panel

def test_why_is_only_offered_where_a_decision_was_made(trace: dict) -> None:
    for step in trace["steps"]:
        assert (step["why"] is not None) == (step["kind"] == "decision")


def test_why_decomposes_the_score_into_signal_weight_and_contribution(trace: dict) -> None:
    why = next(s["why"] for s in trace["steps"] if s["step_id"] == "n5")
    assert why["expected"].startswith("escalate when score ≥")
    assert why["actual"].startswith("no escalate")

    total = sum(c["contribution"] for c in why["contributions"])
    quoted = float(why["actual"].split("= ")[1].rstrip(")"))
    assert total == pytest.approx(quoted, abs=1e-3)

    for contribution in why["contributions"]:
        assert contribution["contribution"] == pytest.approx(
            contribution["normalised"] * contribution["weight"], abs=1e-3
        )


def test_why_reports_signal_quality_against_the_declared_sla(trace: dict) -> None:
    why = next(s["why"] for s in trace["steps"] if s["step_id"] == "n5")
    stale = [c for c in why["contributions"] if c["stale"]]
    assert stale, "expected this exemplar to run on a stale binding"
    for contribution in stale:
        assert contribution["age_hours"] > contribution["sla_hours"]


def test_why_shows_the_fallback_was_declared_but_never_fired(trace: dict) -> None:
    """The seeded defect, surfaced structurally: a fallback keyed on a condition that cannot
    occur, so a stale value is used as if it were current."""
    why = next(s["why"] for s in trace["steps"] if s["step_id"] == "n5")
    assert why["fallback_declared_on"] == "shipper_stats_missing"
    assert why["fallback_applied"] is None


def test_why_checks_the_counterfactual_before_blaming_the_stale_binding(trace: dict) -> None:
    """A root cause the panel has not checked is a root cause it must not assert.

    On this exemplar the defect is real and the fallback never fires, but substituting the lane
    median does not change the decision — so the verdict says exactly that.
    """
    why = next(s["why"] for s in trace["steps"] if s["step_id"] == "n5")
    counterfactual = why["counterfactual"]
    assert counterfactual is not None
    assert counterfactual["would_flip"] is False
    assert "did not decide this" in why["verdict"]
    assert "defective" in why["verdict"]


def test_the_verdict_claims_causation_only_when_the_counterfactual_flips(
    client: TestClient,
) -> None:
    """Across the whole population, every 'decided this' verdict must be backed by a flip."""
    listing = client.get(f"/api/capabilities/{CAP}/runs?only=all&limit=500").json()
    checked = 0
    for summary in listing["runs"][:120]:
        trace = client.get(
            f"/api/capabilities/{CAP}/runs/{summary['shipment_id']}"
        ).json()
        for step in trace["steps"]:
            why = step["why"]
            if not why or not why["verdict"]:
                continue
            checked += 1
            flips = why["counterfactual"]["would_flip"]
            assert ("decided this" in why["verdict"]) == flips
    assert checked > 0, "expected at least one verdict in the sampled population"


def test_why_carries_no_model_output(trace: dict) -> None:
    why = next(s["why"] for s in trace["steps"] if s["step_id"] == "n5")
    assert why["badge"] == "Computed"


def test_the_why_panel_never_mentions_a_stack_or_a_file(trace: dict) -> None:
    """It descends intent. If this ever fails, the panel has become a debugger."""
    blob = str(trace["steps"]).lower()
    for token in ("traceback", ".py", "line ", "stack", "exception:"):
        assert token not in blob, f"why panel leaked implementation vocabulary: {token}"
