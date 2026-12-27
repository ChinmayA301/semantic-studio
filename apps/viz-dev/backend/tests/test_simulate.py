"""M6 gate: identical results across repeated runs, and the IR is what actually executes."""

from __future__ import annotations

import copy
import json
import time
from dataclasses import asdict

import pytest

from app.api.simulate import simulate
from app.overlay import seed_graphs
from sim import effects
from sim.behavior import evaluate_all, summarise
from sim.compile import compile_graph
from sim.dataset import load
from sim.interpret import run
from sim.ir import WorkflowIR
from sim.metrics import compute
from sim.world import demurrage_cost, resolve_outcome

CAP = "cap.freight.exception.documentation_late"
VESSEL = "cap.freight.exception.vessel_delay_eta_slip"


@pytest.fixture(scope="module")
def data():
    return load()


@pytest.fixture(scope="module")
def graph() -> dict:
    return seed_graphs()[CAP]


@pytest.fixture(scope="module")
def result(graph, data):
    return run(compile_graph(graph), data)


# ------------------------------------------------------------------ determinism

def test_repeated_runs_are_byte_identical(graph, data) -> None:
    """The milestone gate. Determinism is structural — there are no draws in sim/ — so this
    asserts the whole serialised run record, not just the headline numbers."""
    ir = compile_graph(graph)
    first = json.dumps([asdict(r) for r in run(ir, data).runs], sort_keys=True, default=str)
    second = json.dumps([asdict(r) for r in run(ir, data).runs], sort_keys=True, default=str)
    assert first == second


def test_recompiling_the_graph_produces_an_identical_ir(graph) -> None:
    assert compile_graph(graph).to_yaml() == compile_graph(graph).to_yaml()


def test_replay_is_well_inside_the_budget(graph, data) -> None:
    """§6 sets 500ms for a full 2,000-shipment replay, and says profile rather than sample."""
    ir = compile_graph(graph)
    run(ir, data)  # warm the row cache; the budget is for replay, not for loading
    start = time.perf_counter()
    result = run(ir, data)
    elapsed_ms = (time.perf_counter() - start) * 1000
    assert len(result.runs) == 2000
    assert elapsed_ms < 500, f"replay took {elapsed_ms:.0f}ms"


def test_replaying_never_mutates_the_dataset(graph, data) -> None:
    before = {name: column.copy() for name, column in data.columns.items()}
    run(compile_graph(graph), data)
    for name, column in before.items():
        assert (data.columns[name] == column).all(), name


def test_running_one_capability_does_not_disturb_another(data) -> None:
    hero, vessel = seed_graphs()[CAP], seed_graphs()[VESSEL]
    baseline = compute(run(compile_graph(hero), data), data)
    run(compile_graph(vessel), data)
    assert compute(run(compile_graph(hero), data), data) == baseline


# ------------------------------------------------------------------ the IR indirection

def test_the_ir_round_trips_through_yaml(graph) -> None:
    ir = compile_graph(graph)
    assert WorkflowIR.from_yaml(ir.to_yaml()).to_yaml() == ir.to_yaml()


def test_a_round_tripped_ir_executes_identically(graph, data) -> None:
    """This is what makes Level 9's `Executed` badge a checkable claim rather than a decoration:
    the text on screen, re-parsed, produces the same numbers."""
    direct = compute(run(compile_graph(graph), data), data)
    reloaded = compute(run(WorkflowIR.from_yaml(compile_graph(graph).to_yaml()), data), data)
    assert reloaded == direct


def test_the_ir_carries_no_unserialisable_state(graph) -> None:
    """If anything in the IR could not survive YAML, the executed artifact and the displayed
    artifact would quietly diverge."""
    raw = json.loads(json.dumps(compile_graph(graph).to_dict(), default=str))
    assert WorkflowIR.from_dict(raw).to_yaml() == compile_graph(graph).to_yaml()


def test_every_ir_step_traces_back_to_a_graph_node(graph) -> None:
    """Composable generation, not black-box: no step exists that a reader cannot attribute."""
    ir = compile_graph(graph)
    assert {s.id for s in ir.steps} == {n["id"] for n in graph["nodes"]}


def test_weights_are_normalised_in_the_ir_not_in_the_graph(graph) -> None:
    ir = compile_graph(graph)
    decision = ir.step("n5")
    assert sum(r.normalised_weight for r in decision.reads) == pytest.approx(1.0, abs=1e-4)
    authored = {i["signal"]: i["weight"] for i in
                next(n for n in graph["nodes"] if n["id"] == "n5")["decision"]["inputs"]}
    assert {r.signal: r.weight for r in decision.reads} == authored


# ------------------------------------------------------------------ the run itself

def test_the_board_count_reconciles_with_baseline_doc_holds(result, data) -> None:
    """DATA_MODEL.md §1 promised this at M7 and it holds now: the Documentation Late card counts
    shipments with a document missing at arrival, and v1 checks documents at arrival, so the
    exception count and the baseline metric must be the same number."""
    from app.api.board import board_cards

    card = next(c for c in board_cards() if c["id"] == "exc.documentation_late")
    assert compute(result, data)["doc_holds"]["value"] == card["count"].value


def test_every_shipment_reaches_a_terminal_state(result) -> None:
    for shipment in result.runs:
        assert shipment.path[-1] == "n9", shipment.shipment_id


def test_a_document_is_never_obtained_before_it_exists(result, data) -> None:
    """The one hard constraint in the response model, and what bounds the headline."""
    from sim.rows import build_rows

    rows = {row["__id"]: row for row in build_rows(data, None)}
    for shipment in result.runs:
        for doc, obtained in shipment.documents_obtained.items():
            assert obtained <= rows[shipment.shipment_id]["_exists"][doc] + 1e-9, (
                f"{shipment.shipment_id}/{doc} obtained before it existed"
            )


def test_chasing_never_makes_a_document_arrive_later(result, data) -> None:
    from sim.rows import build_rows

    rows = {row["__id"]: row for row in build_rows(data, None)}
    for shipment in result.runs:
        natural = rows[shipment.shipment_id]["_natural_sent"]
        for doc, obtained in shipment.documents_obtained.items():
            assert obtained >= natural[doc] - 1e-9


def test_metrics_all_carry_formula_and_row_count(graph) -> None:
    payload = simulate(graph)
    for name, metric in payload["metrics"].items():
        assert metric["badge"] == "Computed", name
        assert metric["formula"], name
        assert metric["n"] == 2000, name
        assert metric["basis"] == "full dataset · 2,000 shipments", name


def test_partitions_are_disjoint_and_complete(graph) -> None:
    full = simulate(graph)["n"]
    history = simulate(graph, "history")
    holdout = simulate(graph, "holdout")
    assert history["n"] + holdout["n"] == full
    assert history["basis"].startswith("months 1–12")
    assert holdout["basis"].startswith("months 13–14")


# ------------------------------------------------------------------ behavior tests

def test_the_shipped_baselines_are_green(data) -> None:
    """A baseline that ships red would make the delta panel's pass count meaningless."""
    for capability_id in (CAP, VESSEL):
        graph = seed_graphs()[capability_id]
        outcome = summarise(evaluate_all(graph, run(compile_graph(graph), data), data))
        assert outcome["all_passed"], [t for t in outcome["tests"] if not t["passed"]]


def test_a_behavior_test_that_selects_nothing_fails(data) -> None:
    """Otherwise a suite rots quietly: the selector stops matching and the test still passes."""
    graph = copy.deepcopy(seed_graphs()[CAP])
    graph["behavior_tests"] = [{
        "id": "bt99", "given": "shipper.responsiveness > 0.999", "min_population": 50,
        "description": "impossible cohort", "expect_path_contains": ["n9"],
    }]
    outcome = summarise(evaluate_all(graph, run(compile_graph(graph), data), data))
    assert not outcome["all_passed"]
    assert "below the declared minimum" in outcome["tests"][0]["reason"]


def test_a_broken_graph_fails_its_own_behavior_tests(data) -> None:
    """The gate has to be able to go red, or it is not a gate. Removing the escalation branch
    must break the tests that assert a human is reached."""
    graph = copy.deepcopy(seed_graphs()[CAP])
    graph["edges"] = [e for e in graph["edges"] if not (e["from"] == "n5" and e["to"] == "n6")]
    outcome = summarise(evaluate_all(graph, run(compile_graph(graph), data), data))
    assert not outcome["all_passed"]
    assert any(t["id"] == "bt11" for t in outcome["tests"] if not t["passed"])


# ------------------------------------------------------------------ the models, checked directly

def test_demurrage_tiers_escalate() -> None:
    assert demurrage_cost(0, 1.0) == 0.0
    assert demurrage_cost(4, 1.0) == 4 * 160.0
    assert demurrage_cost(5, 1.0) == 4 * 160.0 + 230.0
    assert demurrage_cost(10, 1.0) == 4 * 160.0 + 5 * 230.0 + 285.0
    assert demurrage_cost(3, 1.09) > demurrage_cost(3, 1.0)


def test_no_demurrage_when_the_container_is_collected_before_last_free_day() -> None:
    outcome = resolve_outcome(
        last_document_hb=200.0, broker_lag=4, customs_processing=3, exam_hold=0, pga_hold=0,
        discharge_lag=20, appointment_lag=10, free_days=4, port_factor=1.0,
    )
    assert outcome.demurrage_days == 0
    assert not outcome.blocked_by_documents


def test_documents_arriving_after_the_vessel_block_the_entry() -> None:
    outcome = resolve_outcome(
        last_document_hb=-48.0, broker_lag=4, customs_processing=3, exam_hold=0, pga_hold=0,
        discharge_lag=20, appointment_lag=10, free_days=4, port_factor=1.0,
    )
    assert outcome.blocked_by_documents


def test_response_lag_rises_as_responsiveness_falls() -> None:
    assert effects.response_lag_hours(0.9) < effects.response_lag_hours(0.5)
    assert effects.response_lag_hours(0.5) < effects.response_lag_hours(0.1)


def test_a_human_chase_outperforms_an_email_to_an_unresponsive_shipper() -> None:
    assert effects.human_chase_lag_hours() < effects.response_lag_hours(0.2)
    assert effects.ignores_first_ask(0.2) and not effects.ignores_first_ask(0.9)
