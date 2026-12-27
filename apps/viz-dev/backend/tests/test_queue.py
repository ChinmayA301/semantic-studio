"""M16-M17 gate: the Improvement Queue proposes, ranks honestly, and learns from refusal.

The tests that matter here are not "the endpoint returns 200". They are the ones that would fail
if the queue became a demo of itself: if every proposal were an improvement, if the ranking could
be authored rather than measured, or if a proposal could reach part of the graph the editing
surface cannot.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.queue.constraints import DESCRIBES_PROPOSAL, WRITES_CONSTRAINT
from app.queue.propose import DERIVATIONS, load_observations

CAP = "cap.freight.exception.documentation_late"
OTHER = "cap.freight.exception.vessel_delay_eta_slip"


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def queue(client: TestClient) -> dict:
    return client.get(f"/api/capabilities/{CAP}/queue").json()


# ------------------------------------------------------------------ grounding

def test_every_proposal_names_the_observation_it_came_from(queue: dict) -> None:
    """A proposal with no evidence is a suggestion, which is the thing this is not."""
    assert queue["items"]
    for item in queue["items"]:
        obs = item["observation"]
        assert obs["id"] and obs["count"] >= 1 and obs["window_days"] >= 1


def test_the_queue_says_its_evidence_is_fixtures(queue: dict) -> None:
    """The single most misleading thing this feature could do is imply something is watching a
    real system. It has to say otherwise in the payload, not only in a document."""
    assert "hand-authored fixtures" in queue["grounding"]
    assert "Nothing watches a real system" in queue["grounding"]


def test_observations_are_scoped_to_their_capability(client: TestClient) -> None:
    ours = {i["observation"]["id"] for i in
            client.get(f"/api/capabilities/{CAP}/queue").json()["items"]}
    theirs = {i["observation"]["id"] for i in
              client.get(f"/api/capabilities/{OTHER}/queue").json()["items"]}
    assert ours and theirs and not (ours & theirs)


def test_every_observation_kind_has_a_derivation() -> None:
    """A kind with no derivation would be silently dropped from the queue — evidence collected
    and then ignored, with nothing on screen to say so."""
    import json
    from pathlib import Path

    schema = json.loads(
        (Path(__file__).resolve().parents[2] / "schema" / "observation.schema.json").read_text()
    )
    kinds = set(schema["$defs"]["observation"]["properties"]["kind"]["enum"])
    assert kinds == set(DERIVATIONS), kinds ^ set(DERIVATIONS)


# ------------------------------------------------------------------ honest ranking

def test_the_queue_is_not_unanimously_positive(queue: dict) -> None:
    """§10.1, applied to the queue. Every proposal being an improvement would mean the fixture
    set was chosen to flatter the mechanism. Two observations here are well-evidenced and
    produce changes replay does not support, and they stay visible."""
    verdicts = {i["verdict"] for i in queue["items"]}
    assert verdicts != {"recommended"}, queue["honesty_note"]
    assert verdicts & {"not_recommended", "no_measurable_effect"}


def test_the_best_evidenced_observation_is_not_the_top_proposal(queue: dict) -> None:
    """obs_003 has the most supporting events in the set — 74 — and moves nothing measurable.
    If event count drove the ranking it would be first. Ranking is by replayed effect, and this
    is the case that tells the two apart."""
    by_count = max(queue["items"], key=lambda i: i["observation"]["count"])
    assert by_count["observation"]["id"] == "obs_003"
    assert by_count["verdict"] == "no_measurable_effect"
    assert queue["items"][0]["observation"]["id"] != "obs_003"


def test_a_proposal_that_only_moves_a_later_metric_is_still_recommended(queue: dict) -> None:
    """The ranking bug this test exists to prevent: obs_002 leaves doc_holds untouched but is
    the largest demurrage improvement in the queue. Scoring on the headline metric alone marked
    it `not_recommended` and buried it."""
    obs_002 = next(i for i in queue["items"] if i["observation"]["id"] == "obs_002")
    assert obs_002["verdict"] == "recommended"
    assert obs_002["deciding_metric"] != obs_002["headline_metric"]


def test_ranking_states_its_basis_and_applies_no_hidden_weights(queue: dict) -> None:
    for item in queue["items"]:
        assert "no weighting across metrics is applied" in item["ranking_basis"]


def test_recommended_proposals_come_first(queue: dict) -> None:
    verdicts = [i["verdict"] == "recommended" for i in queue["items"]]
    assert verdicts == sorted(verdicts, reverse=True)


def test_a_recommendation_names_what_it_costs(queue: dict) -> None:
    """The hero proposal improves document holds and increases outreach. Reporting only the
    improvement would be the delta panel's original sin, one layer up."""
    top = queue["items"][0]
    assert top["verdict"] == "recommended"
    assert top["worsened"], "this proposal has a real cost and the payload must carry it"
    assert "at the cost of" in top["why"]


def test_every_effect_row_is_a_real_measurement(queue: dict) -> None:
    for item in queue["items"]:
        assert item["effects"]
        for row in item["effects"]:
            assert row["change"] == pytest.approx(row["after"] - row["before"], abs=1e-6)


# ------------------------------------------------------------------ the editable surface

def test_a_proposal_cannot_reach_outside_the_editing_surface(queue: dict) -> None:
    """The safety property. A queue proposal is a `DecisionEdit` and nothing more, so the worst
    a bad derivation can do is propose a change a person could have made with the sliders."""
    from app.api.edit import DecisionEdit

    allowed = set(DecisionEdit.model_fields)
    for item in queue["items"]:
        assert set(item["patch"]) <= allowed, set(item["patch"]) - allowed


def test_accepting_writes_an_ordinary_reviewable_version(client: TestClient) -> None:
    accepted = client.post(f"/api/capabilities/{CAP}/queue/accept",
                           json={"observation_id": "obs_001"}).json()
    assert accepted["proposal_source"] == "observed"
    assert accepted["evidence_ref"] == "obs_001"

    graph = client.get(f"/api/capabilities/{CAP}").json()
    assert graph["intent_version"] == accepted["intent_version"]
    # the same review surfaces a hand edit gets
    assert client.post(f"/api/capabilities/{CAP}/diff").json()["changes"]
    assert client.post(f"/api/capabilities/{CAP}/delta").json()["rows"]


def test_an_accepted_proposal_leaves_the_queue(client: TestClient) -> None:
    """Otherwise the queue would keep recommending a change it already made."""
    client.post(f"/api/capabilities/{CAP}/queue/accept", json={"observation_id": "obs_001"})
    after = client.get(f"/api/capabilities/{CAP}/queue").json()
    assert "obs_001" not in {i["observation"]["id"] for i in after["items"]}
    assert "obs_001" in after["already_applied"]


def test_accepting_twice_is_refused(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/queue/accept", json={"observation_id": "obs_001"})
    again = client.post(f"/api/capabilities/{CAP}/queue/accept", json={"observation_id": "obs_001"})
    assert again.status_code == 409


@pytest.mark.parametrize("payload", [
    {"observation_id": "obs_001", "nodes": []},
    {"observation_id": "obs_001", "policies": []},
    {"observation_id": "obs_001", "capability_id": "other"},
])
def test_unknown_keys_are_refused_by_name(client: TestClient, payload: dict) -> None:
    """Same reasoning as `DecisionEdit`: silently ignoring a key that reaches outside the
    surface is indistinguishable from honouring it."""
    assert client.post(f"/api/capabilities/{CAP}/queue/accept", json=payload).status_code == 422


def test_an_unknown_observation_is_a_404(client: TestClient) -> None:
    assert client.post(f"/api/capabilities/{CAP}/queue/accept",
                       json={"observation_id": "obs_999"}).status_code == 404


# ------------------------------------------------------------------ M17: rejection

def test_a_world_shaped_rejection_writes_a_policy(client: TestClient) -> None:
    """The point of M17. Someone knew something the system did not, and that knowledge becomes
    part of the specification rather than evaporating."""
    result = client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_004",
        "reason_category": "capacity",
        "reason": "The origin desk has two staff overnight and cannot absorb an earlier recheck.",
    }).json()

    policy = result["constraint_written"]
    assert policy and policy["id"].startswith("p")
    assert policy["enforced_at"] == ["n4"], "scoped to the node the observation was about"
    assert "check" not in policy, "a sentence a human wrote must not be given an invented check"

    graph = client.get(f"/api/capabilities/{CAP}").json()
    assert policy["id"] in {p["id"] for p in graph["policies"]}
    assert graph["rejected_proposals"][-1]["constraint_written"] == policy["id"]


def test_writing_a_policy_is_at_least_tier_two(client: TestClient) -> None:
    """Policies are tier 2 by construction elsewhere in the build; authoring one by rejection
    must not be a cheaper path to the same thing."""
    result = client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_004", "reason_category": "regulatory",
        "reason": "CBP requires the recheck window to stay where it is.",
    }).json()
    assert result["tier"]["tier"] >= 2


@pytest.mark.parametrize("category", sorted(DESCRIBES_PROPOSAL))
def test_a_proposal_shaped_rejection_writes_nothing(client: TestClient, category: str) -> None:
    """The failure this guards against: a specification that accumulates invented rules every
    time somebody says "not now", until most of it is noise."""
    result = client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_003", "reason_category": category,
        "reason": "We tried this last quarter and it made no difference.",
    }).json()
    assert result["constraint_written"] is None

    graph = client.get(f"/api/capabilities/{CAP}").json()
    seed_policies = {"p1", "p2", "p3"}
    assert {p["id"] for p in graph["policies"]} == seed_policies


@pytest.mark.parametrize("category", sorted(WRITES_CONSTRAINT))
def test_world_shaped_categories_all_write(client: TestClient, category: str) -> None:
    result = client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_004", "reason_category": category,
        "reason": "A constraint the graph did not know about.",
    }).json()
    assert result["constraint_written"] is not None


def test_a_rejected_observation_is_suppressed_with_its_reason(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_004", "reason_category": "capacity",
        "reason": "The origin desk has no overnight staff to absorb this.",
    })
    after = client.get(f"/api/capabilities/{CAP}/queue").json()
    assert "obs_004" not in {i["observation"]["id"] for i in after["items"]}
    suppressed = {s["observation_id"]: s["note"] for s in after["suppressed"]}
    assert "no overnight staff" in suppressed["obs_004"]


def test_rejecting_twice_is_refused(client: TestClient) -> None:
    body = {"observation_id": "obs_004", "reason_category": "capacity", "reason": "The origin desk has no overnight staff."}
    client.post(f"/api/capabilities/{CAP}/queue/reject", json=body)
    assert client.post(f"/api/capabilities/{CAP}/queue/reject", json=body).status_code == 409


def test_an_unknown_reason_category_is_refused(client: TestClient) -> None:
    """The category decides whether a policy gets written, so it cannot be free text."""
    response = client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_001", "reason_category": "because_i_said_so", "reason": "no",
    })
    assert response.status_code == 422


def test_a_constraint_writing_reason_must_read_as_a_constraint(client: TestClient) -> None:
    """A reason in a world-shaped category becomes a policy statement, so it has to clear the
    policy schema's floor. Without this check the caller gets a validation error naming a
    `policies[]` entry they never wrote, which is true and unactionable."""
    response = client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_004", "reason_category": "capacity", "reason": "no staff",
    })
    assert response.status_code == 422
    assert "becomes a policy" in response.json()["detail"]


def test_a_short_reason_is_fine_when_no_constraint_is_written(client: TestClient) -> None:
    """The floor exists because of the policy schema, so it must not apply where no policy is
    written — otherwise it is an arbitrary rule about how to phrase a refusal."""
    assert client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_003", "reason_category": "already_tried", "reason": "tried it",
    }).status_code == 200


def test_an_empty_reason_is_refused(client: TestClient) -> None:
    """A rejection with no reason records that someone said no and nothing about why, which is
    the part worth keeping."""
    assert client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_001", "reason_category": "capacity", "reason": "",
    }).status_code == 422


def test_rejections_are_append_only(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_004", "reason_category": "capacity", "reason": "The origin desk has no overnight staff."})
    client.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_003", "reason_category": "already_tried", "reason": "Tried it."})
    graph = client.get(f"/api/capabilities/{CAP}").json()
    assert [r["observation_id"] for r in graph["rejected_proposals"]] == ["obs_004", "obs_003"]


def test_sessions_do_not_share_rejections() -> None:
    """Session isolation, at the queue layer."""
    first, second = TestClient(app), TestClient(app)
    first.post(f"/api/capabilities/{CAP}/queue/reject", json={
        "observation_id": "obs_004", "reason_category": "capacity", "reason": "The origin desk has no overnight staff."})
    assert "obs_004" in {i["observation"]["id"]
                         for i in second.get(f"/api/capabilities/{CAP}/queue").json()["items"]}


def test_the_seed_graphs_carry_no_rejections() -> None:
    """The demo must start from the shipped specification, not from someone's session."""
    from app.overlay import seed_graphs

    for graph in seed_graphs().values():
        assert not graph.get("rejected_proposals")


def test_load_observations_matches_the_fixture_file() -> None:
    assert {o["id"] for o in load_observations()} == {
        "obs_001", "obs_002", "obs_003", "obs_004", "obs_005"
    }
