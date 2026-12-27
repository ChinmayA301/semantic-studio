"""M3 gate: exception detection, and every number crossing the API carrying its provenance."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from jsonschema import Draft202012Validator

from app.api.board import board_cards
from app.provenance import Provenanced
from sim import evaluate
from sim.dataset import load
from sim.expr import identifiers, parse
from sim.signals import registry

REPO = Path(__file__).resolve().parents[2]
EXCEPTIONS = json.loads((REPO / "schema" / "exceptions.json").read_text())["exceptions"]


@pytest.fixture(scope="module")
def data():
    return load()


# ------------------------------------------------------------------ detection rules

@pytest.mark.parametrize("spec", EXCEPTIONS, ids=[e["id"] for e in EXCEPTIONS])
def test_detection_rule_parses_and_resolves(spec: dict) -> None:
    for name in identifiers(parse(spec["detect"])):
        signal = registry().get(name)
        assert signal is not None, f"{spec['id']}: unknown signal {name!r}"
        assert "selector" in signal.usable_in, (
            f"{spec['id']}: {name!r} is not usable as a population selector"
        )


@pytest.mark.parametrize("spec", EXCEPTIONS, ids=[e["id"] for e in EXCEPTIONS])
def test_every_exception_matches_a_non_trivial_population(spec: dict, data) -> None:
    matching, total = evaluate.count(spec["detect"], data)
    assert 0 < matching < total, (
        f"{spec['id']} matches {matching}/{total} — a card that is always or never true "
        f"is decoration, not a detection rule"
    )


def test_exception_ids_and_names_are_unique() -> None:
    assert len({e["id"] for e in EXCEPTIONS}) == len(EXCEPTIONS)
    assert len({e["name"] for e in EXCEPTIONS}) == len(EXCEPTIONS)


def test_authored_exceptions_point_at_capabilities_that_exist() -> None:
    caps = {
        json.loads(p.read_text())["capability_id"]
        for p in (REPO / "backend" / "seedgen" / "capabilities").glob("*.v1.json")
    }
    for spec in EXCEPTIONS:
        if spec["depth"] == "authored":
            assert spec["capability_id"] in caps, spec["id"]
        else:
            assert spec["capability_id"] is None, f"{spec['id']} is thin but claims a capability"


def test_demurrage_risk_is_independent_of_documentation(data) -> None:
    """The card counts structural exposure. If it tracked doc lateness it would be a second,
    noisier copy of the Documentation Late card and the board would double-count."""
    risk = evaluate.evaluate(parse("demurrage.headroom_hours < 24"), data)
    doc_late = evaluate.evaluate(parse("docs.missing_at_arrival > 0"), data)
    overlap = float(risk[doc_late].mean()) - float(risk[~doc_late].mean())
    assert abs(overlap) < 0.05, f"demurrage risk correlates with doc lateness ({overlap:+.3f})"


def test_vessel_delay_detection_matches_the_capability_trigger() -> None:
    """One threshold, one meaning. A board that counts a different population from the
    workflow that handles it is the kind of discrepancy a reviewer finds in ten seconds."""
    graph = json.loads(
        (REPO / "backend" / "seedgen" / "capabilities" / "vessel_delay_eta_slip.v1.json").read_text()
    )
    spec = next(e for e in EXCEPTIONS if e["id"] == "exc.vessel_delay")
    assert graph["triggers"][0]["condition"] == spec["detect"]


# ------------------------------------------------------------------ evaluator

def test_evaluation_is_deterministic(data) -> None:
    for spec in EXCEPTIONS:
        first = evaluate.evaluate(parse(spec["detect"]), data)
        second = evaluate.evaluate(parse(spec["detect"]), data)
        assert np.array_equal(first, second), spec["id"]


def test_runtime_clock_signals_fail_loudly_rather_than_guessing(data) -> None:
    """`docs.completeness` is read at a node's execution time. Selectors have no clock, and
    silently substituting arrival would change what a behavior test means."""
    with pytest.raises(evaluate.RuntimeClockRequired):
        evaluate.evaluate(parse("docs.completeness < 1.0"), data)


def test_boolean_and_or_not_compose(data) -> None:
    lhs = evaluate.evaluate(parse("exam.hold == true"), data)
    rhs = evaluate.evaluate(parse("pga.hold == true"), data)
    both = evaluate.evaluate(parse("exam.hold == true or pga.hold == true"), data)
    assert np.array_equal(both, lhs | rhs)
    negated = evaluate.evaluate(parse("not exam.hold == true"), data)
    assert np.array_equal(negated, ~lhs)


def test_partition_scoping(data) -> None:
    full, full_n = evaluate.count("docs.missing_at_arrival > 0", data)
    history, history_n = evaluate.count("docs.missing_at_arrival > 0", data, "history")
    holdout, holdout_n = evaluate.count("docs.missing_at_arrival > 0", data, "holdout")
    assert history_n + holdout_n == full_n == data.n
    assert history + holdout == full


# ------------------------------------------------------------------ provenance

def test_every_board_number_is_provenanced_and_computed() -> None:
    for card in board_cards():
        for key in ("count", "share"):
            metric = card[key]
            assert isinstance(metric, Provenanced), f"{card['id']}.{key} is a bare number"
            assert metric.badge == "Computed"
            assert metric.formula, f"{card['id']}.{key} has no formula"
            assert metric.n and metric.denominator, f"{card['id']}.{key} has no row count"
            assert metric.basis, f"{card['id']}.{key} does not state its population"


def test_card_formula_is_the_actual_rule() -> None:
    """The `?` popover must show the rule that ran, not a description of it."""
    for card, spec in zip(board_cards(), EXCEPTIONS, strict=True):
        assert spec["detect"] in card["count"].formula


def test_share_equals_numerator_over_denominator() -> None:
    for card in board_cards():
        share = card["share"]
        assert share.value == pytest.approx(share.numerator / share.denominator, abs=5e-5)


def test_exceptions_file_is_well_formed() -> None:
    Draft202012Validator.check_schema({"type": "object"})  # sanity
    for spec in EXCEPTIONS:
        assert set(spec) >= {"id", "name", "capability_id", "depth", "detect", "definition"}
        assert spec["depth"] in ("authored", "thin")
        assert len(spec["definition"]) > 30, f"{spec['id']}: definition too thin to be useful"
