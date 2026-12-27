"""Dataset columns → per-shipment row dicts the interpreter can walk.

Built once and cached. Two reasons this is a separate module rather than inlined:

* **Speed.** numpy scalar indexing is slow in a per-row loop; converting to plain Python lists
  up front is what keeps a 2,000-shipment replay inside its budget.
* **Column names.** Every physical column is looked up through the signal registry, so nothing
  here hardcodes what the warehouse happens to call things — the same reason `sim/` can read
  DGP-produced data without knowing anything about the DGP.
"""

from __future__ import annotations

import json
import statistics
from functools import lru_cache
from typing import Any

from sim.dataset import Dataset
from sim.signals import SCHEMA_DIR, registry
from sim.world import demurrage_headroom_hours

#: signals whose freshness the interpreter checks at decision time
_AGE_SIGNALS = ("shipper.responsiveness", "carrier.history_reliability",
                "shipment.eta", "export.declaration_status")


@lru_cache(maxsize=1)
def _outcome_inputs() -> dict[str, str]:
    """Logical name -> column, from schema/signals.json. No column literal lives in this file."""
    raw = json.loads((SCHEMA_DIR / "signals.json").read_text())
    return {k: v for k, v in raw["outcome_inputs"].items() if not k.startswith("$")}


@lru_cache(maxsize=1)
def _documents() -> dict[str, dict[str, str]]:
    raw = json.loads((SCHEMA_DIR / "signals.json").read_text())
    return {k: v for k, v in raw["documents"].items() if not k.startswith("$")}


def _column_for(signal_name: str) -> str | None:
    signal = registry().get(signal_name)
    return signal.spec.get("column") if signal else None


def _hours_before_arrival(data: Dataset, arrival, column: str) -> list[float]:
    """Absolute timestamp column → hours before arrival. Larger is earlier."""
    delta = (arrival - data.column(column)).astype("timedelta64[s]").astype(float) / 3600.0
    return [float(v) for v in delta]


#: (id(dataset), partition) -> (dataset, rows). The dataset is held so its id cannot be
#: recycled by the allocator onto a different object while the entry is still live.
_CACHE: dict[tuple[int, str | None], tuple[Dataset, list[dict[str, Any]]]] = {}


def build_rows(data: Dataset, partition: str | None = None) -> list[dict[str, Any]]:
    """Cached per dataset and partition. A Dataset holds dicts, so it is not hashable and
    cannot be an lru_cache argument."""
    key = (id(data), partition)
    hit = _CACHE.get(key)
    if hit is not None:
        return hit[1]
    rows = _build_rows(data, partition)
    _CACHE[key] = (data, rows)
    return rows


def _build_rows(data: Dataset, partition: str | None) -> list[dict[str, Any]]:
    reg = registry()
    mask = data.mask(partition)
    keep = [i for i, flag in enumerate(mask) if flag]

    arrival = data.column(_column_for("shipment.arrival"))
    docs = _documents()

    sent = {doc: [float(v) for v in data.column(spec["sent_column"])]
            for doc, spec in docs.items()}
    exists = {doc: [float(v) for v in data.column(spec["exists_column"])]
              for doc, spec in docs.items()}

    ages: dict[str, list[float]] = {}
    for name in _AGE_SIGNALS:
        signal = reg.get(name)
        column = signal.spec.get("as_of_column") if signal else None
        if column and column in data.columns:
            ages[name] = [float(v) for v in data.column(column)]

    responsiveness = [float(v) for v in data.column(_column_for("shipper.responsiveness"))]
    lanes = [str(v) for v in data.column(_column_for("shipment.lane"))]

    # `use_lane_median` needs a lane-level substitute for a stale value. Computed over the whole
    # dataset, not the partition, because a lane median is a property of the lane.
    by_lane: dict[str, list[float]] = {}
    for lane, value in zip(lanes, responsiveness, strict=True):
        by_lane.setdefault(lane, []).append(value)
    lane_median = {lane: statistics.median(values) for lane, values in by_lane.items()}

    outcome = _outcome_inputs()
    headroom = demurrage_headroom_hours(
        discharge_lag=data.column(outcome["discharge_lag"]).astype(float),
        broker_lag=data.column(outcome["broker_lag"]).astype(float),
        cbp=data.column(outcome["customs_processing"]).astype(float),
        exam=data.column(outcome["exam_hold"]).astype(float),
        pga=data.column(outcome["pga_hold"]).astype(float),
        appointment=data.column(outcome["appointment_lag"]).astype(float),
        free_days=data.column(outcome["free_days"]),
    )

    lfd_column = outcome["last_free_day"]
    lfd_hb = _hours_before_arrival(data, arrival, lfd_column)
    scalar = {
        key: [float(v) for v in data.column(column)]
        for key, column in outcome.items()
        if key not in ("shipment_key", "last_free_day")
    }
    for signal in ("shipment.eta_slip_hours", "terminal.berth_congestion",
                   "carrier.history_reliability"):
        scalar[signal] = [float(v) for v in data.column(_column_for(signal))]
    identifiers = [str(v) for v in data.column(outcome["shipment_key"])]
    export_status = [str(v) for v in data.column(_column_for("export.declaration_status"))]
    transshipment = [bool(v) for v in data.column(_column_for("shipment.transshipment"))]
    chassis = [bool(v) for v in data.column(_column_for("shipment.chassis_short"))]
    exam_flag = [bool(v) for v in data.column(_column_for("exam.hold"))]
    eta_confirmed = [bool(v) for v in data.column(_column_for("carrier.eta_confirmed"))]

    rows: list[dict[str, Any]] = []
    for i in keep:
        rows.append({
            "__id": identifiers[i],
            "_natural_sent": {doc: sent[doc][i] for doc in docs},
            "_exists": {doc: exists[doc][i] for doc in docs},
            "__responsiveness": responsiveness[i],
            "__age": {name: values[i] for name, values in ages.items()},
            "__lane_median": {"shipper.responsiveness": lane_median[lanes[i]]},
            "__export_status": export_status[i],
            "__headroom": float(headroom[i]),
            f"__hb::{lfd_column}": lfd_hb[i],
            "__broker_lag": scalar["broker_lag"][i],
            "__cbp": scalar["customs_processing"][i],
            "__exam": scalar["exam_hold"][i],
            "__pga": scalar["pga_hold"][i],
            "__discharge_lag": scalar["discharge_lag"][i],
            "__appointment_lag": scalar["appointment_lag"][i],
            "__free_days": scalar["free_days"][i],
            "__port_factor": scalar["port_factor"][i],
            # bound signals the registry resolves by column name
            _column_for("shipper.responsiveness"): responsiveness[i],
            _column_for("shipment.lane"): lanes[i],
            _column_for("shipment.eta_slip_hours"): scalar["shipment.eta_slip_hours"][i],
            _column_for("terminal.berth_congestion"): scalar["terminal.berth_congestion"][i],
            _column_for("carrier.history_reliability"): scalar["carrier.history_reliability"][i],
            _column_for("shipment.transshipment"): transshipment[i],
            _column_for("shipment.chassis_short"): chassis[i],
            _column_for("exam.hold"): exam_flag[i],
            _column_for("carrier.eta_confirmed"): eta_confirmed[i],
        })
    return rows
