"""Import a forwarder's CSV export.

    VOS_ADAPTER=csv_import  VOS_CSV_DIR=/path/to/export  make dev

The directory must contain `shipments.csv` and, optionally, `events.csv`. Columns are the
contract's field names (`contracts/shipment_events.schema.json`), with bi-temporal fields
flattened as `<field>__value`, `<field>__valid_from`, `<field>__recorded_at`.

Two behaviours matter more than convenience here:

**Unmapped columns are reported, never dropped.** A silently ignored column is a silently wrong
result, and on someone else's operational data nobody would catch it. Import fails with a list.

**Identifiers are hashed before anything is stored**, with a salt held outside the repository.
The importer cannot be configured to skip this — there is no flag. See DATA_HANDLING.md.
"""

from __future__ import annotations

import csv
import hashlib
import hmac
import os
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from sim.dataset import Dataset

SALT_ENV = "VOS_HASH_SALT"
SALT_FILE_ENV = "VOS_HASH_SALT_FILE"
DEFAULT_SALT_FILE = Path.home() / ".visual-ops-os" / "salt"

IDENTIFIER_FIELDS = ("shipment_id", "shipper_id", "carrier_id")

#: contract field -> the column name the signal registry resolves to.
COLUMN_MAP: dict[str, str] = {
    "shipment_id": "shipment_id",
    "lane": "lane",
    "origin_port": "origin_port",
    "destination_port": "dest_port",
    "is_transshipment": "transshipment",
    "free_days": "free_days",
    "port_factor": "port_factor",
    "exam_hold": "exam_hold",
    "exam_type": "exam_type",
    "exam_hold_hours": "exam_hold_hours",
    "pga_hold_hours": "pga_hold_hours",
    "chassis_constrained": "chassis_short",
    "appointment_lag_hours": "appointment_lag_hours",
    "broker_lag_hours": "broker_lag_hours",
    "customs_processing_hours": "cbp_processing_hours",
    "discharge_lag_hours": "discharge_lag_hours",
    "berth_congestion_index": "berth_congestion",
    "cargo_value_usd": "cargo_value_usd",
    "cargo_damage_reported": "cargo_damage_reported",
    "charge_variance_pct": "charge_variance_pct",
    "shipper_id": "shipper_id",
    "partition": "partition",
    "month_index": "month_index",
}

#: bi-temporal contract field -> (value column, valid_from column, recorded_at column, age column)
BITEMPORAL_MAP: dict[str, tuple[str, str, str, str]] = {
    "shipper_responsiveness": (
        "shipper_responsiveness_served", "shipper_stats_valid_from_utc",
        "shipper_stats_recorded_at_utc", "shipper_stats_age_hours",
    ),
    "carrier_schedule_reliability": (
        "carrier_reliability_score", "carrier_stats_valid_from_utc",
        "carrier_stats_recorded_at_utc", "carrier_stats_age_hours",
    ),
    "export_declaration_status": (
        "export_status_served", "export_status_valid_from_utc",
        "export_status_recorded_at_utc", "export_status_age_hours",
    ),
    "eta_as_known": (
        "eta_as_known_utc", "eta_valid_from_utc", "eta_recorded_at_utc", "eta_feed_age_hours",
    ),
}

#: DCSA (code, classifier) -> the column the registry resolves to.
EVENT_MAP: dict[tuple[str, str], str] = {
    ("ARRI", "PLN"): "scheduled_eta_utc",
    ("ARRI", "ACT"): "actual_arrival_utc",
    ("DEPA", "PLN"): "etd_utc",
    ("DISC", "ACT"): "discharge_at_utc",
}

BOOLEAN_COLUMNS = {
    "transshipment", "exam_hold", "chassis_short", "cargo_damage_reported",
}


class ContractViolation(ValueError):
    """Import refused. The message names every field involved."""


class MissingSalt(RuntimeError):
    pass


@dataclass
class ImportReport:
    rows: int = 0
    unmapped_columns: list[str] = field(default_factory=list)
    missing_required: list[str] = field(default_factory=list)
    hashed_fields: list[str] = field(default_factory=list)
    events_applied: int = 0
    unavailable_signals: list[str] = field(default_factory=list)

    def raise_if_unusable(self) -> None:
        problems = []
        if self.missing_required:
            problems.append(f"missing required columns: {sorted(self.missing_required)}")
        if self.unmapped_columns:
            problems.append(
                f"columns not in the contract: {sorted(self.unmapped_columns)}. "
                f"They are reported rather than dropped — a silently ignored column on real "
                f"operational data is a silently wrong result. Either map them in "
                f"contracts/shipment_events.schema.json or remove them from the export."
            )
        if problems:
            raise ContractViolation("; ".join(problems))


def _salt() -> bytes:
    if raw := os.environ.get(SALT_ENV):
        return raw.encode()
    path = Path(os.environ.get(SALT_FILE_ENV, DEFAULT_SALT_FILE))
    if path.is_file():
        return path.read_bytes().strip()
    raise MissingSalt(
        f"no hashing salt. Set {SALT_ENV}, or put one at {path}. The importer will not run "
        f"without it, because identifiers must be hashed before they reach storage and an "
        f"unsalted hash of a small identifier space is reversible. The salt must live outside "
        f"the repository — see DATA_HANDLING.md."
    )


def hash_identifier(value: str, salt: bytes) -> str:
    if value.startswith("h:"):
        return value  # already hashed upstream; do not double-hash
    digest = hmac.new(salt, value.encode(), hashlib.sha256).hexdigest()
    return f"h:{digest[:16]}"


def _coerce(column: str, raw: str) -> object:
    if raw == "":
        return None
    if column in BOOLEAN_COLUMNS:
        return int(raw.strip().lower() in ("1", "true", "yes", "y"))
    try:
        return float(raw)
    except ValueError:
        return raw


class CsvAdapter:
    name = "csv_import"

    def __init__(self, directory: str | Path | None = None) -> None:
        self.directory = Path(directory or os.environ.get("VOS_CSV_DIR", "")).expanduser()

    def load(self) -> Dataset:
        dataset, _ = self.load_with_report()
        return dataset

    def load_with_report(self) -> tuple[Dataset, ImportReport]:
        if not self.directory.is_dir():
            raise ContractViolation(
                f"VOS_CSV_DIR={self.directory!s} is not a directory. Expected shipments.csv "
                f"and optionally events.csv, matching contracts/shipment_events.schema.json."
            )
        salt = _salt()
        report = ImportReport()

        shipments_path = self.directory / "shipments.csv"
        if not shipments_path.is_file():
            raise ContractViolation(f"{shipments_path} not found")

        with shipments_path.open(newline="") as handle:
            rows = list(csv.DictReader(handle))
        if not rows:
            raise ContractViolation("shipments.csv has no rows")
        report.rows = len(rows)

        known: dict[str, str] = dict(COLUMN_MAP)
        for contract_field, (value_col, valid_col, recorded_col, _age) in BITEMPORAL_MAP.items():
            known[f"{contract_field}__value"] = value_col
            known[f"{contract_field}__valid_from"] = valid_col
            known[f"{contract_field}__recorded_at"] = recorded_col

        header = set(rows[0])
        report.unmapped_columns = sorted(header - set(known))
        report.missing_required = sorted(
            {"shipment_id", "lane", "free_days", "partition"} - header
        )
        report.raise_if_unusable()

        columns: dict[str, list] = {internal: [] for internal in known.values()}
        for row in rows:
            for contract_field, internal in known.items():
                raw = (row.get(contract_field) or "").strip()
                if contract_field in IDENTIFIER_FIELDS and raw:
                    columns[internal].append(hash_identifier(raw, salt))
                else:
                    columns[internal].append(_coerce(internal, raw))
        report.hashed_fields = [f for f in IDENTIFIER_FIELDS if f in header]

        # ages are derived from the two clocks rather than trusted from the file: a supplied
        # age can disagree with its own timestamps, and then nobody knows which one is real
        for _contract_field, (_v, _vf, recorded_col, age_col) in BITEMPORAL_MAP.items():
            columns[age_col] = columns.get(age_col, [])

        arrays = _to_arrays(columns)
        arrays = _apply_events(self.directory, arrays, salt, report)
        arrays = _derive_schedule_delta(arrays)
        arrays = _derive_ages(arrays)

        # Ground truth the generator happens to know but a forwarder would not. Saying so is
        # the point: a behavior test or selector that depends on one of these cannot be
        # evaluated on real data, and must fail loudly rather than quietly returning False.
        report.unavailable_signals = [
            column for column in ("export_clearance_hb", "shipper_responsiveness_true")
            if column not in arrays
        ]

        meta = {
            "source": self.name,
            "seed": "",
            "dgp_version": "",
            "n_shipments": str(len(rows)),
            "disclosure": (
                f"Imported dataset · {len(rows):,} shipments · source: CSV export · "
                f"identifiers hashed at ingest"
            ),
        }
        return Dataset(columns=arrays, meta=meta), report


def _to_arrays(columns: dict[str, list]) -> dict[str, np.ndarray]:
    arrays: dict[str, np.ndarray] = {}
    for name, values in columns.items():
        if not values:
            continue
        sample = next((v for v in values if v is not None), None)
        if isinstance(sample, str) and name.endswith("_utc"):
            arrays[name] = np.array(
                [(v or "").rstrip("Z") or "1970-01-01T00:00:00" for v in values],
                dtype="datetime64[s]",
            )
        elif isinstance(sample, float):
            arrays[name] = np.array([np.nan if v is None else float(v) for v in values])
        elif isinstance(sample, int):
            arrays[name] = np.array([0 if v is None else int(v) for v in values], dtype=np.int64)
        else:
            arrays[name] = np.array(["" if v is None else str(v) for v in values], dtype=object)
    return arrays


def _apply_events(
    directory: Path, arrays: dict[str, np.ndarray], salt: bytes, report: ImportReport
) -> dict[str, np.ndarray]:
    """Fold DCSA milestones into the per-shipment columns the registry resolves to."""
    events_path = directory / "events.csv"
    if not events_path.is_file():
        return arrays

    index = {sid: i for i, sid in enumerate(arrays["shipment_id"])}
    buffers: dict[str, list[str]] = {}
    doc_times: dict[str, list[str]] = {}

    with events_path.open(newline="") as handle:
        for event in csv.DictReader(handle):
            sid = hash_identifier((event.get("shipment_id") or "").strip(), salt)
            position = index.get(sid)
            if position is None:
                continue
            code = event.get("event_code", "")
            classifier = event.get("event_classifier", "")
            when = (event.get("event_date_time") or "").rstrip("Z")

            if code == "DOCR":
                doc = (event.get("document_type_code") or "").strip()
                if doc:
                    doc_times.setdefault(doc, [""] * len(index))[position] = when
                    report.events_applied += 1
                continue

            column = EVENT_MAP.get((code, classifier))
            if column is None:
                continue
            buffers.setdefault(column, [""] * len(index))[position] = when
            report.events_applied += 1

    for column, values in buffers.items():
        arrays[column] = np.array(
            [v or "1970-01-01T00:00:00" for v in values], dtype="datetime64[s]"
        )

    # Document receipt arrives as DOCR events; the registry reads it as hours-before-arrival.
    arrival = arrays.get("actual_arrival_utc")
    if arrival is not None:
        for doc, values in doc_times.items():
            received = np.array(
                [v or "1970-01-01T00:00:00" for v in values], dtype="datetime64[s]"
            )
            arrays[f"{doc}_sent_hb"] = (
                (arrival - received).astype("timedelta64[s]").astype(float) / 3600.0
            )
    return arrays


def _derive_schedule_delta(arrays: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Slip is ARRI/ACT minus ARRI/PLN — derived, not carried.

    A carrier feed publishes the two arrival milestones; it does not publish the difference.
    Adding a `schedule_delta_hours` field to the contract would mean asking a forwarder for a
    number they would have to compute, and then trusting it against its own inputs.
    """
    planned, actual = arrays.get("scheduled_eta_utc"), arrays.get("actual_arrival_utc")
    if planned is not None and actual is not None:
        arrays["eta_slip_hours"] = (
            (actual - planned).astype("timedelta64[s]").astype(float) / 3600.0
        )
    return arrays


def _derive_ages(arrays: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """age = arrival − recorded_at, in hours. Computed, never trusted from the file."""
    arrival = arrays.get("actual_arrival_utc")
    if arrival is None:
        return arrays
    for _field, (_value, _valid, recorded_col, age_col) in BITEMPORAL_MAP.items():
        recorded = arrays.get(recorded_col)
        if recorded is None:
            continue
        arrays[age_col] = (arrival - recorded).astype("timedelta64[s]").astype(float) / 3600.0
    return arrays
