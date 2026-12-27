"""M20 gate: forecast versus realized renders, including a bad result.

A forecast register where everything verifies is evidence of a rigged holdout. The tests below
check the machinery is honest rather than checking that it flatters the change.

M20.1 replaced ratio grading with interval grading. The tests that changed most are the ones
about what counts as a miss — the old ones asserted a 20% band around a point estimate, which
called two sampling wobbles "overstated" and refused to grade two metrics at all. What is
asserted here instead is that a miss means the forecast sits outside what the holdout could
plausibly have produced.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.grading.forecast import DRAWS, GRADED, SEED, _grade, grade_change
from app.main import app

CAP = "cap.freight.exception.documentation_late"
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
def graded(client: TestClient) -> dict:
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    return client.post(f"/api/capabilities/{CAP}/grade").json()


# ------------------------------------------------------------------ the split

def test_nothing_to_grade_before_a_change(client: TestClient) -> None:
    assert client.post(f"/api/capabilities/{CAP}/grade").json()["unchanged"]


def test_both_populations_are_labelled_and_distinct(graded: dict) -> None:
    """Ambiguity about which population a number came from is the fastest way to lose a
    reviewer, so every figure sits next to its own basis string."""
    assert "months 1–12" in graded["forecast_basis"]
    assert "months 13–14" in graded["realized_basis"]
    assert graded["forecast_basis"] != graded["realized_basis"]


def test_the_holdout_never_contributes_to_the_forecast(client: TestClient) -> None:
    """The forecast is a rate on history scaled to the holdout size. If the holdout leaked in,
    a change to holdout-only behaviour would move the forecast."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    graded = client.post(f"/api/capabilities/{CAP}/grade").json()

    history = client.post(f"/api/capabilities/{CAP}/delta?partition=history").json()
    rows = {r["metric"]: r for r in history["rows"]}
    holdout_n = int(graded["realized_basis"].split("· ")[1].split(" ")[0].replace(",", ""))
    history_n = int(graded["forecast_basis"].split("· ")[1].split(" ")[0].replace(",", ""))

    for row in graded["rows"]:
        expected = rows[row["metric"]]["change"] / history_n * holdout_n
        assert row["forecast"] == pytest.approx(expected, abs=1e-3), row["metric"]


def test_the_forecast_is_scaled_not_compared_raw(graded: dict) -> None:
    """A count forecast over 1,704 shipments cannot be compared to an outcome over 296."""
    for row in graded["rows"]:
        if row["forecast_on_history"]:
            assert abs(row["forecast"]) < abs(row["forecast_on_history"])


def test_the_realized_value_matches_the_holdout_delta(client: TestClient) -> None:
    """The resampled rows must describe the same change the delta panel shows on the holdout,
    or the panel and the grade are measuring different things."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    graded = client.post(f"/api/capabilities/{CAP}/grade").json()
    holdout = client.post(f"/api/capabilities/{CAP}/delta?partition=holdout").json()
    rows = {r["metric"]: r for r in holdout["rows"]}
    for row in graded["rows"]:
        assert row["realized"] == pytest.approx(rows[row["metric"]]["change"], abs=1e-2), \
            row["metric"]


# ------------------------------------------------------------------ honest grading

def test_at_least_one_metric_misses(graded: dict) -> None:
    """§E4/§G: a register where everything verifies is evidence of a rigged holdout. If this
    ever goes green the holdout has stopped being informative and that needs saying, not
    celebrating."""
    assert graded["misses"] > 0, graded["honesty_note"]
    assert not graded["all_consistent"]


def test_a_bad_result_is_reported_with_the_same_prominence(graded: dict) -> None:
    assert "fall outside the interval" in graded["honesty_note"]
    assert "rigged holdout" in graded["honesty_note"]
    for row in graded["rows"]:
        assert row["grade"] in {"consistent", "overstated", "understated"}


def test_the_headline_metric_transfers(graded: dict) -> None:
    """The finding worth stating: the primary effect carries to months it never saw."""
    holds = next(r for r in graded["rows"] if r["metric"] == "doc_holds")
    assert holds["grade"] == "consistent"
    assert holds["establishes_effect"], "the headline effect should be distinguishable from zero"


def test_every_metric_is_graded_now(graded: dict) -> None:
    """The ratio version refused two metrics because their forecasts sat near zero. An interval
    grades those perfectly well, and one of them turned out to be a real miss the old version
    never reported."""
    assert graded["graded"] == len(GRADED)
    assert {r["metric"] for r in graded["rows"]} == set(GRADED)
    for row in graded["rows"]:
        assert row["grade"] in {"consistent", "overstated", "understated"}, row["metric"]


def test_a_near_zero_forecast_still_gets_a_grade(graded: dict) -> None:
    """Specifically the case the old harness dropped: demurrage_days forecasts ~0 and the
    holdout moved sharply negative. That is a sign flip and it has to be reported as a miss."""
    days = next(r for r in graded["rows"] if r["metric"] == "demurrage_days")
    assert abs(days["forecast"]) < 1.0, "precondition: this is the near-zero forecast"
    assert days["grade"] != "consistent", "a sign flip must not be graded as agreement"


# ------------------------------------------------------------------ what the interval means

def test_an_interval_spanning_zero_is_flagged_as_underpowered(graded: dict) -> None:
    """A forecast can agree with an interval that includes zero and the agreement still be
    worth nothing, because the holdout has not established the effect exists. Counting that as
    a clean pass would be the ratio version's mistake in a new costume."""
    for row in graded["rows"]:
        spans_zero = row["ci_low"] <= 0.0 <= row["ci_high"]
        assert row["establishes_effect"] is not spans_zero, row["metric"]
        if spans_zero:
            assert row["note"] and "cannot establish" in row["note"], row["metric"]


def test_the_underpowered_note_matches_the_grade_it_sits_on(graded: dict) -> None:
    """The caveat says different things on a consistent row and a missing one. Saying
    "agreement here is not evidence" next to a grade of `overstated` describes an agreement
    that did not happen."""
    for row in graded["rows"]:
        if row["establishes_effect"]:
            continue
        if row["grade"] == "consistent":
            assert "agreement here is not evidence" in row["note"], row["metric"]
        else:
            assert "falls outside even that wide a range" in row["note"], row["metric"]
            assert "agreement" not in row["note"], row["metric"]


def test_the_underpowered_count_is_surfaced_not_buried(graded: dict) -> None:
    """This holdout cannot measure most of these metrics. Saying so is the finding."""
    assert graded["underpowered"] > 0
    assert "too small to establish" in graded["honesty_note"]


def test_the_realized_value_lies_inside_its_own_interval(graded: dict) -> None:
    """Sanity check on the resampler: the observed total is by construction a plausible draw
    from the population it was resampled from. If this fails the bootstrap is wired wrong."""
    for row in graded["rows"]:
        assert row["ci_low"] <= row["realized"] <= row["ci_high"], row["metric"]


def test_grading_is_reproducible(client: TestClient) -> None:
    """A seeded resampler that moves between runs would put a wobbling number on screen and
    make the golden file impossible. Same input, same interval, every time."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    first = client.post(f"/api/capabilities/{CAP}/grade").json()
    second = client.post(f"/api/capabilities/{CAP}/grade").json()
    assert first["rows"] == second["rows"]


def test_the_resampler_is_seeded_and_says_how(graded: dict) -> None:
    """A reader has to be able to reproduce the interval, which means knowing the draw count
    and the seed without reading the source."""
    assert str(DRAWS) in graded["method"].replace(",", "")
    assert str(SEED) in graded["method"]
    assert "resample" in graded["method"]


def test_overstated_is_defined_against_the_value_not_the_benefit(graded: dict) -> None:
    """For a metric where lower is better, an overstated forecast means the change did BETTER
    than predicted. The payload has to say so, or the word misleads."""
    meanings = graded["grade_meanings"]
    assert "lower is better" in meanings["overstated"]
    for row in graded["rows"]:
        if row["grade"] == "overstated":
            assert row["forecast"] > row["ci_high"]
        if row["grade"] == "understated":
            assert row["forecast"] < row["ci_low"]


def test_the_caveat_is_stated_before_any_number_is_believed(graded: dict) -> None:
    """Both sides are simulated. Claiming this measures real-world predictive validity would
    be the single most dishonest thing the build could do."""
    caveat = graded["caveat"]
    assert "Both sides are simulated" in caveat
    assert "not whether the intent layer predicts reality" in caveat


# ------------------------------------------------------------------ the grade rule itself

@pytest.mark.parametrize(
    "forecast,low,high,expected",
    [
        (10.0, 5.0, 15.0, "consistent"),
        (5.0, 5.0, 15.0, "consistent"),      # boundaries are inclusive
        (15.0, 5.0, 15.0, "consistent"),
        (20.0, 5.0, 15.0, "overstated"),
        (0.0, 5.0, 15.0, "understated"),
        (0.2, -30.0, 0.0, "overstated"),     # the sign flip the ratio version dropped
        (-21.0, -30.0, -13.0, "consistent"),
    ],
)
def test_the_grade_rule_is_deterministic(
    forecast: float, low: float, high: float, expected: str
) -> None:
    assert _grade(forecast, low, high) == expected


def test_grade_change_needs_no_simulator(monkeypatch) -> None:
    """`app/grading/` must stay free of the simulator and the API, so the rule can be tested
    against hand-written numbers rather than against 2,000 shipments."""
    def fake_series(graph: dict, partition: str) -> dict:
        # history: the change adds 2 holds per 4 shipments; holdout: it adds none at all
        after = graph["intent_version"] == 2
        if partition == "history":
            values = [1, 1, 0, 0] if after else [0, 0, 0, 0]
        else:
            values = [0, 0, 0, 0]
        return {"n": 4, "metrics": {name: {"values": list(values), "unit": "x"}
                                    for name in GRADED}}

    result = grade_change({"intent_version": 1}, {"intent_version": 2}, fake_series)
    for row in result["rows"]:
        assert row["forecast"] == 2.0        # 2/4 × 4
        assert row["realized"] == 0.0
        assert (row["ci_low"], row["ci_high"]) == (0.0, 0.0)
        assert row["grade"] == "overstated"  # forecast sits above a degenerate interval
        assert not row["establishes_effect"]
    assert result["misses"] == len(GRADED)
