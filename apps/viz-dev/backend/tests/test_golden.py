"""M7 gate: every number in the demo script reproduces, and the delta panel is honest.

This is the answer to "you picked numbers that flatter the demo". The script is data, the edits
are replayed through the same code path a visitor uses, and a figure that cannot be reproduced
fails the build.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

REPO = Path(__file__).resolve().parents[2]
GOLDEN = json.loads((REPO / "golden" / "demo_results.json").read_text())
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


def test_verify_reproduces_the_golden_file() -> None:
    """`make verify` in CI. If this goes red the demo script has numbers nobody can reproduce."""
    result = subprocess.run(
        [sys.executable, str(REPO / "tools" / "verify.py"), "--check"],
        capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_golden_records_the_dataset_it_was_built_from() -> None:
    """A golden file that does not name its dataset cannot be audited."""
    dataset = GOLDEN["dataset"]
    assert dataset["seed"] == 20260809
    assert dataset["n"] == 2000
    assert dataset["params_hash"]


def test_golden_names_its_estimator_and_population() -> None:
    assert GOLDEN["estimator"] == "Off-policy evaluation · open-box replay"
    assert GOLDEN["basis"] == "full dataset · 2,000 shipments"


def test_the_headline_is_inside_the_stated_ceiling() -> None:
    """DATA_MODEL.md §12: the intervention can at best recover the recoverable share, realized
    at 0.6131. A headline above that would mean the simulator is finding documents that do not
    exist, and below 20% or above 65% is a §16 flag-back."""
    reduction = -GOLDEN["delta"]["doc_holds"]["pct"] / 100
    assert 0.20 <= reduction <= 0.6131, f"headline {reduction:.3f} outside the ceiling"


def test_demurrage_improves_less_than_documentation_holds() -> None:
    """Structural, and asserted rather than hoped: exam holds, chassis shortage and drayage
    queueing are untouched by a documentation change, so they bound the demurrage benefit."""
    holds = -GOLDEN["delta"]["doc_holds"]["pct"]
    demurrage = -GOLDEN["delta"]["demurrage_days"]["pct"]
    assert demurrage < holds


def test_the_honest_negative_is_in_the_golden_file() -> None:
    """Outreach rises. It is a first-class row, not a footnote — a tool that only ever returns
    good news is not measuring anything."""
    assert GOLDEN["delta"]["outreach_actions"]["change"] > 0
    assert GOLDEN["delta"]["premature_outreach"]["change"] > 0


# ------------------------------------------------------------------ the delta endpoint

def test_delta_is_empty_before_any_edit(client: TestClient) -> None:
    delta = client.post(f"/api/capabilities/{CAP}/delta").json()
    assert delta["unchanged"]
    assert all(row["change"] == 0 for row in delta["rows"])


def test_delta_matches_the_golden_numbers(client: TestClient) -> None:
    """The panel a visitor sees and the file CI checks must be the same numbers."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    delta = client.post(f"/api/capabilities/{CAP}/delta").json()
    rows = {row["metric"]: row for row in delta["rows"]}
    for metric, expected in GOLDEN["delta"].items():
        if metric in rows:
            assert rows[metric]["before"] == expected["before"], metric
            assert rows[metric]["after"] == expected["after"], metric


def test_every_delta_row_is_computed_and_explains_itself(client: TestClient) -> None:
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    for row in client.post(f"/api/capabilities/{CAP}/delta").json()["rows"]:
        assert row["badge"] == "Computed", row["metric"]
        assert row["formula"], row["metric"]


def test_the_delta_panel_states_its_population(client: TestClient) -> None:
    delta = client.post(f"/api/capabilities/{CAP}/delta").json()
    assert delta["evaluated_on"] == "Evaluated on: full dataset · 2,000 shipments"


def test_the_negative_rows_are_not_buried(client: TestClient) -> None:
    """§10.2. The outreach rows sit above the escalation rows, not at the bottom of the table."""
    order = [row["metric"] for row in client.post(f"/api/capabilities/{CAP}/delta").json()["rows"]]
    assert order.index("outreach_actions") < order.index("missed_escalations")
    assert "wasted_outreach" in order and "premature_outreach" in order


def test_a_failing_behavior_test_is_reported_with_its_reason(client: TestClient) -> None:
    """The proactive version legitimately fails two tests written against the old check point.
    The panel has to say which, and why, rather than showing a bare count."""
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    behavior = client.post(f"/api/capabilities/{CAP}/delta").json()["behavior_tests"]
    assert not behavior["all_passed"]
    failing = [t for t in behavior["tests"] if not t["passed"]]
    assert failing
    for test in failing:
        assert test["reason"], test["id"]
        assert test["population"] > 0


def test_partitions_are_labelled_distinctly(client: TestClient) -> None:
    history = client.post(f"/api/capabilities/{CAP}/delta?partition=history").json()
    holdout = client.post(f"/api/capabilities/{CAP}/delta?partition=holdout").json()
    assert "months 1–12" in history["evaluated_on"]
    assert "months 13–14" in holdout["evaluated_on"]
    assert history["evaluated_on"] != holdout["evaluated_on"]


# ------------------------------------------------------------------ the README

def test_the_readme_headline_matches_the_golden_file() -> None:
    """"No demo number is written by hand" has to be enforced, not promised.

    The README describes the result in prose rather than a table, so this checks the specific
    figures that prose leans on — before/after counts and the percentage — rather than scanning
    every digit in the section, which would also catch unrelated numbers like "2,000 shipments"
    or "three days before" that describe the dataset and design, not a run.
    """
    readme = (REPO / "README.md").read_text()
    doc_holds = GOLDEN["delta"]["doc_holds"]
    headline = round(-doc_holds["pct"])

    assert f"{headline}%" in readme, f"README should quote {headline}% for the doc_holds change"
    assert str(doc_holds["before"]) in readme, f"README should quote {doc_holds['before']}"
    assert str(doc_holds["after"]) in readme, f"README should quote {doc_holds['after']}"


def test_the_readme_forecast_figure_matches_the_golden_file() -> None:
    """The README claims the forecast "lands within 6% of what actually happened" for
    `doc_holds`. Derived from forecast vs. realized directly, since the interval-graded payload
    does not carry a relative-error field of its own."""
    readme = (REPO / "README.md").read_text()
    row = GOLDEN["grading"]["rows"]["doc_holds"]
    error_pct = abs((row["realized"] - row["forecast"]) / row["forecast"]) * 100
    assert f"{round(error_pct)}%" in readme, (
        f"README should quote the doc_holds forecast error, {round(error_pct)}%"
    )


# ------------------------------------------------------------------ the video script

def test_every_number_the_video_script_speaks_is_in_the_golden_file() -> None:
    """A figure read aloud on camera that no run produced is the worst version of the failure
    this repo exists to avoid. The script's appendix table is checked, not trusted."""
    # the document is allowed a typographic minus; normalise before comparing
    script = (REPO / "docs" / "VIDEO_SCRIPT.md").read_text().replace("\u2212", "-")
    delta = GOLDEN["delta"]

    expected = {
        "2,000": True,
        f"{delta['doc_holds']['before']} → {delta['doc_holds']['after']}": True,
        f"{delta['doc_holds']['pct']:.1f}%": True,
        f"{delta['demurrage_days']['pct']:.1f}%": True,
        f"+{delta['outreach_actions']['pct']:.1f}%": True,
        f"+{delta['premature_outreach']['pct']:.1f}%": True,
    }
    missing = [text for text in expected if text not in script]
    assert not missing, f"the script quotes figures that no longer match golden: {missing}"


def test_the_grading_counts_the_script_speaks_come_from_the_golden_file() -> None:
    """Scene 8 says "three of seven" and "five of seven" out loud. Those are results, not
    round numbers, and they move if the resampler or the split moves."""
    script = (REPO / "docs" / "VIDEO_SCRIPT.md").read_text().lower()
    grading = GOLDEN["grading"]
    words = {0: "zero", 1: "one", 2: "two", 3: "three", 4: "four",
             5: "five", 6: "six", 7: "seven"}

    for count, label in ((grading["misses"], "misses"),
                         (grading["underpowered"], "underpowered")):
        spoken = f"{words[count]} of {words[grading['graded']]}"
        assert spoken in script, f"the script should say '{spoken}' for {label}"
        assert f"{count} of {grading['graded']}" in script, \
            f"the appendix should list '{count} of {grading['graded']}' for {label}"


def test_the_grading_headline_is_not_silently_flattered() -> None:
    """§E4 again, at the grading layer. If every forecast ever lands inside its interval, that
    is a finding about the holdout being uninformative, not a success to report quietly."""
    grading = GOLDEN["grading"]
    assert grading["misses"] > 0, (
        "every forecast is now consistent — say so explicitly in the README and LEARN.md "
        "rather than letting it read as a win"
    )
    assert grading["rows"]["doc_holds"]["grade"] == "consistent"
    assert grading["rows"]["doc_holds"]["establishes_effect"], \
        "the headline effect should be distinguishable from zero, or the demo has no result"


def test_the_spoken_pane_count_matches_how_many_panes_exist() -> None:
    """A count read aloud on camera has to match the screen behind it.

    This got through once: a fourth Level 9 pane was added and the script still said "three
    generated artifacts, two of them mocks", which would have been recited over a screen showing
    four. Numbers in the script are bound to golden, but *spelled-out* counts were not, and that
    is exactly where it slipped.
    """
    from fastapi.testclient import TestClient

    from app.main import app

    panes = TestClient(app).get(f"/api/capabilities/{CAP}/artifacts").json()["panes"]
    mocks = [p for p in panes if p["badge"] == "Mock"]
    words = {1: "One", 2: "Two", 3: "Three", 4: "Four", 5: "Five", 6: "Six"}

    # compared case-insensitively: these counts are spoken mid-sentence in some places and at
    # the start of one in others, and a test that fails on capitalisation is noise
    script = (REPO / "docs" / "VIDEO_SCRIPT.md").read_text().lower()
    assert f"{words[len(panes)].lower()} generated artifacts" in script, (
        f"there are {len(panes)} panes; the script should say "
        f"'{words[len(panes)]} generated artifacts'"
    )
    assert f"{words[len(mocks)].lower()} of them are mocks" in script, (
        f"{len(mocks)} panes are Mock; the script should say so"
    )
    assert f"the {words[len(panes)].lower()} collapsed panes" in script


def test_the_video_script_covers_every_shipped_feature() -> None:
    """A walkthrough that silently omits a feature is a slower way of not having built it.

    Cheap keyword check rather than anything clever — it exists to fail when a milestone ships
    and nobody reopens the script, which is precisely what happened for the queue and the
    formal-rendering pane.
    """
    script = (REPO / "docs" / "VIDEO_SCRIPT.md").read_text().lower()
    required = {
        "improvement queue": "improvement queue",
        "observations": "observation",
        "rejection writes a policy": "policy on the graph",
        "FEEL": "feel",
        "Cedar": "cedar",
        "forecast grading": "held out",
    }
    missing = [name for name, needle in required.items() if needle not in script]
    assert not missing, f"the video script never mentions: {missing}"


def test_the_video_script_spells_the_headline_the_way_it_is_spoken() -> None:
    """The prose says 'forty-four percent'. If the run moves, the words have to move too."""
    script = (REPO / "docs" / "VIDEO_SCRIPT.md").read_text()
    headline = round(-GOLDEN["delta"]["doc_holds"]["pct"])
    words = {44: "forty-four", 43: "forty-three", 45: "forty-five", 31: "thirty-one"}
    spoken = words.get(headline)
    assert spoken, f"add the spelling for {headline}% to this test"
    assert spoken in script.lower(), f"the script should say '{spoken} percent'"
