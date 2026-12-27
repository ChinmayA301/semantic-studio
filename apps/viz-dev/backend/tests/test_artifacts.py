"""M10 gate: Verify reproduces the simulated result, and the badges tell the truth.

The reveal's whole weight rests on one distinction: two panes are templated and never run, and
one is the artifact that actually ran. If `Executed` were decorative the argument collapses, so
it is checked here rather than asserted on a slide.
"""

from __future__ import annotations

import ast
import copy

import pytest
from fastapi.testclient import TestClient

from app.artifacts.generate import query_layer, service_scaffold
from app.main import app
from app.overlay import seed_graphs

CAPS = [
    "cap.freight.exception.documentation_late",
    "cap.freight.exception.vessel_delay_eta_slip",
]
CAP = CAPS[0]
DEMO_EDIT = {
    "node_id": "n5",
    "schedule": [{"node_id": "n1", "at": 72}, {"node_id": "n4", "at": 48}],
    "weights": {"shipment.hours_to_lfd": 0.35},
    "thresholds": {"escalate_above": 0.55},
}


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture
def artifacts(client: TestClient) -> dict:
    return client.get(f"/api/capabilities/{CAP}/artifacts").json()


def pane(artifacts: dict, pane_id: str) -> dict:
    return next(p for p in artifacts["panes"] if p["id"] == pane_id)


# ------------------------------------------------------------------ the badges

def test_exactly_one_pane_claims_to_have_been_executed(artifacts: dict) -> None:
    """The FEEL/Cedar pane is `Mock` on purpose. Its Cedar half is differential-tested against
    the real engine, which is a stronger check than the other two mocks get — but the
    interpreter still evaluates conditions through `sim/expr.py`, so nothing on that pane was
    executed to produce the numbers on screen, and `Executed` would be a false claim."""
    executed = [p for p in artifacts["panes"] if p["badge"] == "Executed"]
    mocks = [p for p in artifacts["panes"] if p["badge"] == "Mock"]
    assert [p["id"] for p in executed] == ["workflow_ir"]
    assert {p["id"] for p in mocks} == {"service_scaffold", "query_layer", "formal_rendering"}


def test_only_the_executed_pane_is_verifiable(artifacts: dict) -> None:
    """A Verify button on a mock would imply the mock had been run."""
    for p in artifacts["panes"]:
        assert p["verifiable"] == (p["badge"] == "Executed")


def test_the_header_disclaims_source_of_truth(artifacts: dict) -> None:
    assert "not the source of truth" in artifacts["header"]
    assert "regenerated on every deploy" in artifacts["header"]
    assert f"intent v{artifacts['intent_version']}" in artifacts["header"]


def test_there_is_no_way_to_write_a_generated_artifact_back(client: TestClient) -> None:
    """No round-tripping, ever. The defence is to never offer the edit, so there must be no
    route that accepts one."""
    paths = {r.path for r in app.routes if hasattr(r, "path")}
    writable = {p for p in paths if "artifact" in p or "scaffold" in p}
    for path in writable:
        methods = {m for r in app.routes if getattr(r, "path", None) == path
                   for m in getattr(r, "methods", set())}
        assert methods <= {"GET", "HEAD"}, f"{path} accepts {methods}"
    assert "read-only" in artifacts_note()


def artifacts_note() -> str:
    from app.artifacts.generate import READ_ONLY_NOTE

    return READ_ONLY_NOTE.lower()


# ------------------------------------------------------------------ verify

def test_verify_reproduces_the_simulated_result(client: TestClient, artifacts: dict) -> None:
    """The milestone gate."""
    result = client.post(
        f"/api/capabilities/{CAP}/verify", json={"yaml": pane(artifacts, "workflow_ir")["body"]}
    ).json()
    assert result["reproduces"]
    assert result["message"] == "✓ reproduces the simulated result"
    assert result["differences"] == {}


def test_verify_reproduces_after_an_edit(client: TestClient) -> None:
    """The pane shows the CURRENT version, so verifying it must still hold once edited."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    artifacts = client.get(f"/api/capabilities/{CAP}/artifacts").json()
    assert artifacts["intent_version"] == 2
    result = client.post(
        f"/api/capabilities/{CAP}/verify", json={"yaml": pane(artifacts, "workflow_ir")["body"]}
    ).json()
    assert result["reproduces"]


def test_verify_matches_the_delta_panel(client: TestClient) -> None:
    """§7.7: Verify asserts the results match the delta panel, not some other run."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    artifacts = client.get(f"/api/capabilities/{CAP}/artifacts").json()
    assert client.post(
        f"/api/capabilities/{CAP}/verify", json={"yaml": pane(artifacts, "workflow_ir")["body"]}
    ).json()["reproduces"]

    delta = {r["metric"]: r["after"] for r in
             client.post(f"/api/capabilities/{CAP}/delta").json()["rows"]}
    metrics = client.post(f"/api/capabilities/{CAP}/simulate").json()["metrics"]
    for name, value in delta.items():
        assert metrics[name]["value"] == value, name


def test_verify_detects_tampered_ir(client: TestClient, artifacts: dict) -> None:
    """A Verify that always says yes proves nothing. Change a threshold in the displayed text
    and it must report the mismatch."""
    body = pane(artifacts, "workflow_ir")["body"].replace(
        "threshold_value: 0.7", "threshold_value: 0.2"
    )
    result = client.post(f"/api/capabilities/{CAP}/verify", json={"yaml": body}).json()
    assert not result["reproduces"]
    assert result["differences"]


def test_verify_rejects_unparseable_text(client: TestClient) -> None:
    response = client.post(f"/api/capabilities/{CAP}/verify", json={"yaml": "not: [valid"})
    assert response.status_code == 400


# ------------------------------------------------------------------ the mocks

@pytest.mark.parametrize("capability_id", CAPS)
def test_the_service_scaffold_is_at_least_valid_python(capability_id: str) -> None:
    """It is never executed, but a pane a reader cannot check against the canvas is decoration.
    Emitting the intent grammar verbatim would not even parse."""
    ast.parse(service_scaffold(seed_graphs()[capability_id]))


@pytest.mark.parametrize("capability_id", CAPS)
def test_generation_is_deterministic(capability_id: str) -> None:
    graph = seed_graphs()[capability_id]
    assert service_scaffold(graph) == service_scaffold(graph)
    assert query_layer(graph) == query_layer(graph)


def test_every_generated_block_names_the_graph_element_it_came_from() -> None:
    """Composable generation, not a black box: nothing is emitted that cannot be attributed."""
    graph = seed_graphs()[CAP]
    scaffold = service_scaffold(graph)
    for node in graph["nodes"]:
        if node["type"] in ("decision", "action", "human_task"):
            assert f"# node {node['id']}" in scaffold, node["id"]
    sql = query_layer(graph)
    for binding in graph["data_bindings"]:
        assert f"-- {binding['logical']}" in sql, binding["logical"]


def test_the_query_layer_targets_the_semantic_layer_not_the_warehouse() -> None:
    """The graph is bound to entities. The physical location is a comment, and that is what
    makes one capability graph portable between two forwarders."""
    graph = seed_graphs()[CAP]
    sql = query_layer(graph)
    for binding in graph["data_bindings"]:
        assert f"FROM semantic.{binding['source']['entity']}" in sql
        if hint := binding.get("physical_hint"):
            assert f"-- physical hint: {hint}" in sql


def test_the_scaffold_reflects_an_edit(client: TestClient) -> None:
    """Regenerated on every deploy — so an edited threshold has to show up in the mock too."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    artifacts = client.get(f"/api/capabilities/{CAP}/artifacts").json()
    assert "score >= 0.55" in pane(artifacts, "service_scaffold")["body"]


def test_mock_panes_carry_their_disclaimer_inside_the_text() -> None:
    """Someone will screenshot one pane without its badge."""
    graph = copy.deepcopy(seed_graphs()[CAP])
    assert "MOCK" in service_scaffold(graph)
    assert "MOCK" in query_layer(graph)
