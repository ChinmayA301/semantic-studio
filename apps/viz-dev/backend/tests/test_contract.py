"""M19/M21 gate: the data contract, the adapters, and the privacy posture.

The claim being tested is narrow and checkable: a CSV export conforming to
`contracts/shipment_events.schema.json` is enough to run the prototype, and nothing reaches
storage unhashed on the way in.
"""

from __future__ import annotations

import csv
import json
import subprocess
import sys
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from adapters import get_adapter
from adapters.csv_import import (
    BITEMPORAL_MAP,
    COLUMN_MAP,
    ContractViolation,
    CsvAdapter,
    MissingSalt,
    hash_identifier,
)
from sim import evaluate

REPO = Path(__file__).resolve().parents[2]
CONTRACT = json.loads((REPO / "contracts" / "shipment_events.schema.json").read_text())
EXCEPTIONS = json.loads((REPO / "schema" / "exceptions.json").read_text())["exceptions"]
SALT = "test-salt-not-a-real-one"


@pytest.fixture(scope="module")
def export_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("contract_export")
    subprocess.run(
        [sys.executable, str(REPO / "tools" / "export_contract.py"),
         "--out", str(out), "--limit", "60"],
        check=True, capture_output=True,
    )
    return out


@pytest.fixture(scope="module")
def imported(export_dir: Path, monkeypatch_session=None):
    import os

    os.environ["VOS_HASH_SALT"] = SALT
    return CsvAdapter(export_dir).load_with_report()


# ------------------------------------------------------------------ the contract itself

def test_contract_schema_is_valid() -> None:
    Draft202012Validator.check_schema(CONTRACT)


def test_contract_cannot_express_personal_data() -> None:
    """DATA_HANDLING.md promises the contract has no shape for names, cargo text or free text.

    That promise has to be a property of the schema, not a paragraph — so assert it against the
    field names the schema actually declares.
    """
    blob = json.dumps(CONTRACT).lower()
    for forbidden in (
        "shipper_name", "consignee", "notify_party", "contact", "email", "phone",
        "address", "cargo_description", "commodity", "operator", "driver", "notes",
        "comment", "free_text", "rate_usd", "contract_rate",
    ):
        assert forbidden not in blob, f"contract can express {forbidden!r}"


def test_identifier_fields_only_accept_hashed_values() -> None:
    hashed = CONTRACT["$defs"]["hashedId"]
    validator = Draft202012Validator(hashed)
    assert validator.is_valid("h:0123456789abcdef")
    assert not validator.is_valid("MSKU1234567")
    assert not validator.is_valid("h:not-hex")


def test_gate_out_actual_is_not_an_input_code() -> None:
    """GTOT/ACT depends on the workflow being simulated, so accepting it as input would let an
    outcome back into the data — the same mistake DATA_MODEL.md §1 rules out for the seed."""
    assert "GTOT" in CONTRACT["$defs"]["event"]["properties"]["event_code"]["enum"]
    description = CONTRACT["$defs"]["event"]["properties"]["event_code"]["description"]
    assert "GTOT/ACT is never present in input data" in description


# ------------------------------------------------------------------ hashing

def test_hashing_is_salted_and_stable() -> None:
    a = hash_identifier("MSKU1234567", b"salt-one")
    b = hash_identifier("MSKU1234567", b"salt-two")
    assert a != b, "different salts must not collide — otherwise the salt is decorative"
    assert a == hash_identifier("MSKU1234567", b"salt-one")
    assert a.startswith("h:") and len(a) == 18


def test_already_hashed_values_pass_through() -> None:
    """A forwarder who hashes on their own side should never have it hashed twice."""
    assert hash_identifier("h:0123456789abcdef", b"any") == "h:0123456789abcdef"


def test_import_refuses_to_run_without_a_salt(export_dir: Path, monkeypatch) -> None:
    """There is deliberately no flag to skip hashing. A privacy control with an override is
    a default, so the importer fails closed instead."""
    monkeypatch.delenv("VOS_HASH_SALT", raising=False)
    monkeypatch.setenv("VOS_HASH_SALT_FILE", str(export_dir / "nope"))
    with pytest.raises(MissingSalt):
        CsvAdapter(export_dir).load_with_report()


def test_no_plaintext_identifier_survives_import(imported) -> None:
    dataset, _report = imported
    for column in ("shipment_id", "shipper_id"):
        values = [str(v) for v in dataset.columns[column]]
        assert values, column
        assert all(v.startswith("h:") for v in values), f"{column} has unhashed values"


# ------------------------------------------------------------------ the adapters

def test_default_adapter_is_synthetic(monkeypatch) -> None:
    monkeypatch.delenv("VOS_ADAPTER", raising=False)
    assert get_adapter().name == "synthetic"


def test_unknown_adapter_is_refused() -> None:
    with pytest.raises(ValueError, match="unknown adapter"):
        get_adapter("postgres")


def test_a_csv_export_runs_the_whole_prototype(imported) -> None:
    """The claim in one test: a conforming CSV is enough. Every exception detection rule that
    does not depend on generator-only ground truth must evaluate against the import."""
    dataset, report = imported
    assert report.rows == 60
    assert report.events_applied > 0

    evaluated = 0
    for spec in EXCEPTIONS:
        matching, total = evaluate.count(spec["detect"], dataset)
        assert 0 <= matching <= total == dataset.n
        evaluated += 1
    assert evaluated == len(EXCEPTIONS)


def test_unmapped_columns_are_reported_not_dropped(export_dir: Path, tmp_path: Path) -> None:
    """A silently ignored column on someone else's operational data is a silently wrong
    result that nobody is positioned to catch."""
    import os

    os.environ["VOS_HASH_SALT"] = SALT
    directory = tmp_path / "with_extra"
    directory.mkdir()
    with (export_dir / "shipments.csv").open(newline="") as src:
        rows = list(csv.DictReader(src))
    fields = [*rows[0], "operator_name", "cargo_description"]
    with (directory / "shipments.csv").open("w", newline="") as dst:
        writer = csv.DictWriter(dst, fieldnames=fields)
        writer.writeheader()
        for row in rows[:5]:
            writer.writerow({**row, "operator_name": "x", "cargo_description": "y"})

    with pytest.raises(ContractViolation) as excinfo:
        CsvAdapter(directory).load_with_report()
    assert "operator_name" in str(excinfo.value)
    assert "cargo_description" in str(excinfo.value)


def test_missing_required_columns_are_named(tmp_path: Path) -> None:
    import os

    os.environ["VOS_HASH_SALT"] = SALT
    directory = tmp_path / "sparse"
    directory.mkdir()
    (directory / "shipments.csv").write_text("shipment_id,lane\nA1,L1\n")
    with pytest.raises(ContractViolation) as excinfo:
        CsvAdapter(directory).load_with_report()
    assert "free_days" in str(excinfo.value) and "partition" in str(excinfo.value)


def test_generator_only_ground_truth_is_reported_absent(imported) -> None:
    """The true export clearance time is what separates recoverable from irrecoverable
    documentation lateness. A forwarder does not have it, and the import must say so rather
    than let a selector quietly evaluate to false."""
    _dataset, report = imported
    assert "export_clearance_hb" in report.unavailable_signals


def test_derived_quantities_are_recomputed_not_trusted(imported) -> None:
    """Slip and staleness ages are computed from the milestones and the two clocks. Carrying
    them as fields would mean trusting a number against its own inputs."""
    dataset, _report = imported
    assert "eta_slip_hours" in dataset.columns
    for _field, (_v, _vf, _rec, age_column) in BITEMPORAL_MAP.items():
        assert age_column in dataset.columns
    assert "eta_slip_hours" not in COLUMN_MAP.values()


def test_import_disclosure_says_it_is_imported(imported) -> None:
    """A screenshot from real data must not be mistakable for one from the synthetic seed."""
    dataset, _report = imported
    assert "Imported dataset" in dataset.meta["disclosure"]
    assert "hashed at ingest" in dataset.meta["disclosure"]
    assert dataset.meta["source"] == "csv_import"


# ------------------------------------------------------------------ bi-temporal

def test_both_clocks_survive_the_round_trip(imported) -> None:
    dataset, _report = imported
    for _field, (_v, valid_column, recorded_column, _age) in BITEMPORAL_MAP.items():
        assert valid_column in dataset.columns
        assert recorded_column in dataset.columns
        # the fact was true before the system was told
        assert (dataset.columns[valid_column] <= dataset.columns[recorded_column]).all(), (
            f"{valid_column} is after {recorded_column}"
        )
