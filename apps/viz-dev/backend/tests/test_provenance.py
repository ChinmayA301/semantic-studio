"""M12 gate: every number carries a correct badge.

Two halves, because the claim has two halves.

**At the API boundary** — every value a panel renders as a metric arrives inside a Provenanced
envelope with a badge, a formula and a row count. This is the strong check: it is exact, and it
covers the numbers that actually reach a screen.

**In the source** — a scan of the .tsx files for figures hardcoded into rendered text. Weaker
and heuristic, but it catches the failure the envelope cannot: someone typing `305` into JSX.

Written in Python rather than as a frontend test because it is a source audit, not a runtime
one, and adding a second test runner to assert a property about text files would buy nothing.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app

REPO = Path(__file__).resolve().parents[2]
SRC = REPO / "frontend" / "src"
CAP = "cap.freight.exception.documentation_late"
BADGES = {"Computed", "Executed", "Estimated", "Mock"}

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
def edited(client: TestClient) -> TestClient:
    client.post(f"/api/capabilities/{CAP}/edit", json=DEMO_EDIT)
    return client


# ------------------------------------------------------------------ the API boundary

def test_every_board_number_is_badged(client: TestClient) -> None:
    for card in client.get("/api/board").json()["cards"]:
        for key in ("count", "share"):
            metric = card[key]
            assert metric["badge"] in BADGES
            assert metric["formula"] and metric["n"] and metric["basis"]


def test_every_simulated_metric_is_badged(edited: TestClient) -> None:
    payload = edited.post(f"/api/capabilities/{CAP}/simulate").json()
    assert payload["metrics"]
    for name, metric in payload["metrics"].items():
        assert metric["badge"] == "Computed", name
        assert metric["formula"], name
        assert metric["basis"], name


def test_every_delta_row_is_badged(edited: TestClient) -> None:
    for row in edited.post(f"/api/capabilities/{CAP}/delta").json()["rows"]:
        assert row["badge"] == "Computed"
        assert row["formula"]


def test_the_diff_consequence_and_why_are_badged(edited: TestClient) -> None:
    diff = edited.post(f"/api/capabilities/{CAP}/diff").json()
    assert diff["consequence"]["badge"] == "Computed"

    trace = edited.get(f"/api/capabilities/{CAP}/runs/CILI-5125-MER-CHA").json()
    for step in trace["steps"]:
        if step["why"]:
            assert step["why"]["badge"] == "Computed"


def test_the_level_nine_panes_are_badged_and_only_one_claims_execution(
    edited: TestClient,
) -> None:
    panes = edited.get(f"/api/capabilities/{CAP}/artifacts").json()["panes"]
    assert [p["badge"] for p in panes].count("Executed") == 1
    assert all(p["badge"] in BADGES for p in panes)


def test_model_prose_is_estimated_and_carries_no_figures(client: TestClient) -> None:
    """§8: an LLM may never emit a number into a panel. The stripper has no exemptions."""
    for text in ("check the documents earlier", "escalate sooner", "the fallback is stale",
                 "something entirely unrelated"):
        proposal = client.post(f"/api/capabilities/{CAP}/interpret", json={"text": text}).json()
        assert proposal["restatement_badge"] == "Estimated"
        assert not re.search(r"\d", proposal["restatement"]), proposal["restatement"]


def test_the_patch_carries_the_figures_the_prose_cannot(client: TestClient) -> None:
    """Stripping the sentence is only honest if the values are still shown, from the patch."""
    proposal = client.post(
        f"/api/capabilities/{CAP}/interpret", json={"text": "escalate sooner"}
    ).json()
    assert proposal["valid"]
    assert proposal["patch"]["thresholds"]["escalate_above"] == 0.55


def test_no_endpoint_returns_a_bare_metric_shaped_number(edited: TestClient) -> None:
    """A metric name mapping straight to a number, with no envelope, is the failure this
    whole system exists to prevent."""
    metric_names = {
        "doc_holds", "doc_hold_rate", "demurrage_days", "demurrage_cost",
        "outreach_actions", "wasted_outreach", "premature_outreach", "escalations",
        "missed_escalations", "false_escalations",
    }
    payloads = {
        "board": edited.get("/api/board").json(),
        "simulate": edited.post(f"/api/capabilities/{CAP}/simulate").json(),
    }

    def walk(node, path: str) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                if key in metric_names and isinstance(value, (int, float)):
                    raise AssertionError(f"{path}.{key} is a bare number: {value}")
                walk(value, f"{path}.{key}")
        elif isinstance(node, list):
            for i, value in enumerate(node):
                walk(value, f"{path}[{i}]")

    for name, payload in payloads.items():
        walk(payload, name)


# ------------------------------------------------------------------ the source audit

#: figures that legitimately appear in rendered text and are not metrics
ALLOWED_LITERALS = {
    "0", "1", "2", "3", "4", "9",     # semantic zoom levels and tier numbers
    "100",                             # percent conversions
    "24",                              # hours per day, in unit conversions
}

JSX_TEXT = re.compile(r">\s*([^<>{}\n]*?\d[^<>{}\n]*?)\s*<")


def _tsx_files() -> list[Path]:
    return sorted(p for p in SRC.rglob("*.tsx") if "generated" not in p.name)


@pytest.mark.parametrize("path", _tsx_files(), ids=lambda p: p.name)
def test_no_hardcoded_figure_is_rendered_as_text(path: Path) -> None:
    """Catches someone typing a metric into JSX instead of rendering it from the API."""
    offenders = []
    for match in JSX_TEXT.finditer(path.read_text()):
        text = match.group(1).strip()
        for number in re.findall(r"\d[\d,.]*", text):
            if number.rstrip(".,") not in ALLOWED_LITERALS:
                offenders.append(f"{number!r} in {text!r}")
    assert not offenders, f"{path.name} renders hardcoded figures: {offenders}"


def test_the_provenance_component_is_the_only_thing_that_renders_a_badge() -> None:
    """Badges have to come from one place, or two components will disagree about what
    `Computed` means."""
    definitions = [
        p for p in _tsx_files()
        if "BADGE_STYLE" in p.read_text() or "BADGE_MEANING" in p.read_text()
    ]
    assert [p.name for p in definitions] == ["Provenance.tsx"]


def test_the_disclosure_footer_is_rendered_from_the_dataset() -> None:
    """Every screen showing a computed number carries the disclosure, and it comes from the
    dataset rather than being retyped per screen."""
    app_source = (SRC / "App.tsx").read_text()
    assert "board?.dataset.disclosure" in app_source
    meta = json.loads(
        (REPO / "golden" / "demo_results.json").read_text()
    )["dataset"]
    assert meta["seed"] == 20260809


def test_the_hardcoded_figure_detector_actually_fires() -> None:
    """A scanner that cannot fail is decoration. Prove it catches the thing it is for."""
    sample = '<p className="text-xs">305 shipments held</p>'
    found = [
        number
        for match in JSX_TEXT.finditer(sample)
        for number in re.findall(r"\d[\d,.]*", match.group(1))
        if number not in ALLOWED_LITERALS
    ]
    assert found == ["305"]

    clean = '<p className="text-xs">{card.count.value} shipments held</p>'
    assert not [
        number
        for match in JSX_TEXT.finditer(clean)
        for number in re.findall(r"\d[\d,.]*", match.group(1))
        if number not in ALLOWED_LITERALS
    ]
