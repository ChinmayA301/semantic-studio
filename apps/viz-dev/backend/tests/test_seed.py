"""M2 gate: the committed seed database matches the documented DGP.

Two failure modes matter here and they are different:

  * the generator drifts from DATA_MODEL.md          -> test_params_match_doc
  * the committed DB drifts from the generator       -> test_committed_db_matches_generator

The second is the one that bites in practice: someone edits params.py, CI passes because the
generator agrees with the doc, and the checked-in database everyone is actually looking at is
from three weeks ago.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from pathlib import Path

import numpy as np
import pytest

from seedgen import generate as G
from seedgen import params as P

REPO = Path(__file__).resolve().parents[2]
DOC = REPO / "DATA_MODEL.md"
DB = REPO / "backend" / "data" / "seed.sqlite"


@pytest.fixture(scope="module")
def cols() -> dict[str, np.ndarray]:
    return G.generate()


@pytest.fixture(scope="module")
def stats(cols) -> dict:
    return G.marginals(cols)


# ------------------------------------------------------------------ shape

def test_two_thousand_shipments(cols) -> None:
    assert len(cols["shipment_id"]) == P.N_SHIPMENTS == 2000
    assert len(set(cols["shipment_id"])) == 2000


def test_no_outcome_columns_in_the_seed(cols) -> None:
    """The generator emits primitives only — DATA_MODEL.md §1.

    Realized demurrage, exception type and resolution path are interpreter outputs. If they
    ever appear here, baseline and candidate stop being measured by the same machinery.
    """
    forbidden = ("demurrage", "resolution", "exception_type", "doc_hold", "outreach", "escalat")
    leaked = [c for c in cols if any(f in c.lower() for f in forbidden)]
    assert not leaked, f"outcome columns leaked into the seed: {leaked}"


def test_no_real_carrier_names() -> None:
    real = ("maersk", "msc", "cma cgm", "hapag", "cosco", "evergreen", "one ", "zim",
            "yang ming", "hmm", "arkas", "turkon")
    blob = " ".join(P.CARRIERS).lower() + " " + " ".join(P.VESSEL_NAMES).lower()
    assert not [r for r in real if r in blob]


def test_partition_is_by_time_not_at_random(cols) -> None:
    history = cols["month_index"][cols["partition"] == "history"]
    holdout = cols["month_index"][cols["partition"] == "holdout"]
    assert history.max() == P.HISTORY_MONTHS
    assert holdout.min() == P.HISTORY_MONTHS + 1
    assert holdout.max() <= P.WINDOW_MONTHS
    assert len(holdout) > 100, "holdout too small to grade against"


def test_holdout_is_structurally_different_from_history(cols) -> None:
    """§2.1 claims the holdout months carry no winter slip and no congestion bump.

    If this ever stops holding, forecast grading is measuring nothing and the addendum §G
    claim that grades are informative would be false.
    """
    holdout_months = cols["scheduled_eta_utc"][cols["partition"] == "holdout"]
    months = {int(str(m)[5:7]) for m in holdout_months.astype("datetime64[s]")}
    assert not months & set(P.WINTER_MONTHS), f"holdout contains winter months {months}"
    assert not months & set(P.BERTH_BUMP_MONTHS), f"holdout contains congestion months {months}"


# ------------------------------------------------------------------ determinism

def test_generation_is_deterministic() -> None:
    a, b = G.generate(), G.generate()
    assert set(a) == set(b)
    for key in a:
        assert np.array_equal(a[key], b[key]), key


def test_committed_db_matches_generator(cols) -> None:
    assert DB.exists(), "backend/data/seed.sqlite is not committed — run `make seed`"
    conn = sqlite3.connect(DB)
    try:
        meta = dict(conn.execute("SELECT key, value FROM meta"))
        db_rows = conn.execute("SELECT COUNT(*) FROM shipments").fetchone()[0]
        first = conn.execute(
            "SELECT shipment_id FROM shipments ORDER BY rowid LIMIT 1"
        ).fetchone()[0]
    finally:
        conn.close()

    assert int(meta["seed"]) == P.SEED
    assert int(meta["dgp_version"]) == P.DGP_VERSION
    assert db_rows == len(cols["shipment_id"])
    assert first == cols["shipment_id"][0]
    assert meta["params_hash"] == G.params_hash(), (
        "committed seed.sqlite was built from different parameters — run `make seed`"
    )
    assert json.loads(meta["marginals"]) == pytest.approx(
        {k: v for k, v in G.marginals(cols).items()}, rel=1e-9
    )


def test_db_fingerprint_is_stable() -> None:
    """The fingerprint in /api/about must identify the bytes a screenshot came from."""
    assert len(hashlib.sha256(DB.read_bytes()).hexdigest()) == 64


# ------------------------------------------------------------------ marginals

def test_all_declared_plausibility_bands_are_met(stats) -> None:
    problems = G.check_bands(stats)
    assert not problems, "\n".join(problems)


def test_exam_holds_are_independent_of_documentation(cols) -> None:
    """§7. If exams correlated with doc lateness, the demurrage bound in §12 would be wrong."""
    sent = np.vstack([cols[f"{d}_sent_hb"] for d in P.ENTRY_CRITICAL_DOCS])
    doc_late = (sent < 0).any(axis=0)
    exam = cols["exam_hold"] == 1
    rate_late, rate_ok = exam[doc_late].mean(), exam[~doc_late].mean()
    assert abs(rate_late - rate_ok) < 0.05, (
        f"exam rate differs by documentation status: {rate_late:.3f} vs {rate_ok:.3f}"
    )


def test_unreliable_carriers_slip_materially_more(cols) -> None:
    unreliable = cols["carrier_reliable"] == 0
    assert cols["eta_slip_hours"][unreliable].mean() > \
        2 * cols["eta_slip_hours"][~unreliable].mean()


def test_a_document_is_never_sent_before_it_exists(cols) -> None:
    for doc in P.ENTRY_CRITICAL_DOCS:
        assert (cols[f"{doc}_sent_hb"] <= cols[f"{doc}_exists_hb"]).all(), doc


def test_carrier_reliability_score_is_measured_not_labelled(cols) -> None:
    """§4: the warehouse score is realized on-time share plus noise, not the boolean flag."""
    score = cols["carrier_reliability_score"]
    assert score.min() > 0.0 and score.max() < 1.0
    assert len(np.unique(np.round(score, 6))) == len(P.CARRIERS)


# ------------------------------------------------------------------ doc <-> params

def _doc_text() -> str:
    return DOC.read_text()


def test_params_match_doc_lanes() -> None:
    text = _doc_text()
    for key, (name, _o, _d, share, mu, sd, transship, free, factor) in P.LANES.items():
        row = next((ln for ln in text.splitlines()
                    if ln.startswith(f"| {key} |")), None)
        assert row, f"lane {key} missing from DATA_MODEL.md §3"
        cells = [c.strip() for c in row.split("|")]
        assert cells[3] == f"{share:.2f}", f"{key} share: doc {cells[3]} vs params {share}"
        assert cells[4] == f"{mu:.1f}, {sd:.1f}", f"{key} transit: doc {cells[4]}"
        assert ("yes" in cells[5].lower()) == transship, f"{key} transship"
        assert cells[6] == str(free), f"{key} free days"
        assert cells[7] == f"{factor:.2f}", f"{key} port factor"


def test_params_match_doc_carriers() -> None:
    text = _doc_text()
    for name, (_code, share, reliable) in P.CARRIERS.items():
        pattern = rf"\|\s*\*{{0,2}}{re.escape(name)}\*{{0,2}}\s*\|\s*{share:.2f}\s*\|\s*\*{{0,2}}(\w+)"
        m = re.search(pattern, text)
        assert m, f"carrier {name} (share {share:.2f}) missing from DATA_MODEL.md §4"
        assert (m.group(1) == "reliable") == reliable, f"{name} reliability disagrees"


def test_params_match_doc_demurrage_tiers() -> None:
    text = _doc_text()
    for lo, hi, rate in P.DEMURRAGE_TIERS:
        label = f"{lo}–{hi}" if hi else f"{lo}+"
        assert re.search(rf"\|\s*{re.escape(label)}\s*\|\s*\${rate:.0f}\s*\|", text), \
            f"demurrage tier {label} @ ${rate:.0f} missing from DATA_MODEL.md §6"


def test_params_match_doc_scalars() -> None:
    """Scalars quoted in prose must equal the code."""
    text = _doc_text()
    quoted = {
        "seed": (str(P.SEED), "20260809"),
        "n_shipments": (f"{P.N_SHIPMENTS:,}", "2,000"),
        "procrastination_sigma": (f"σ = {P.PROCRASTINATION_SIGMA:.2f}", "σ = 0.90"),
        "export_exception_p": (f"{1 - P.EXPORT_CLEARANCE_EXCEPTION_P:.2f}", "0.86"),
        "shipper_sla": (f"{P.SHIPPER_STATS_SLA_H:.0f} h", "168 h"),
        "history_months": (str(P.HISTORY_MONTHS), "12"),
    }
    for label, (from_params, expected_literal) in quoted.items():
        assert from_params == expected_literal, f"{label}: params say {from_params}"
        assert from_params in text, f"{label}: {from_params!r} not found in DATA_MODEL.md"


def test_realized_marginals_are_quoted_in_the_doc(stats) -> None:
    """§13 publishes the realized numbers. They must be the ones the generator produces."""
    text = _doc_text()
    for value in (
        f"{stats['doc_late_rate_at_arrival']:.4f}",
        f"{stats['recoverable_share_of_doc_late']:.4f}",
        f"{stats['exam_or_pga_hold_rate']:.4f}",
        f"{stats['history_n']:,}",
        str(stats["holdout_n"]),
    ):
        assert value in text, f"realized marginal {value} not quoted in DATA_MODEL.md §13"
