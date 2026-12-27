"""Seed generator — the world.

Emits PRIMITIVES ONLY: arrival times, document possession and natural-send times, lags, exam
draws, feed staleness. It emits no outcome columns — no realized demurrage, no exception type,
no resolution path. Those are interpreter outputs, so that baseline and candidate graphs are
measured by the same machinery. See DATA_MODEL.md §1.

This is the only module in the repository permitted to draw a random number.

    python -m seedgen.generate            # writes backend/data/seed.sqlite
    python -m seedgen.generate --report   # marginals vs the plausibility bands, no write
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
import sys
from pathlib import Path
from typing import Any

import numpy as np

from seedgen import params as P

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DB_PATH = DATA_DIR / "seed.sqlite"

HOUR = np.timedelta64(1, "h")


# ----------------------------------------------------------------- helpers

def _gamma(rng: np.random.Generator, spec: tuple[float, float], size: int) -> np.ndarray:
    k, theta = spec
    return rng.gamma(k, theta, size)


def _choose(rng: np.random.Generator, probs: np.ndarray) -> np.ndarray:
    """Row-wise categorical draw from an (n, k) probability matrix, one uniform per row."""
    cumulative = np.cumsum(probs, axis=1)
    cumulative /= cumulative[:, -1:]
    u = rng.random(probs.shape[0])[:, None]
    return (u > cumulative).sum(axis=1)


def _months_since(start: np.datetime64, when: np.ndarray) -> np.ndarray:
    start_m = start.astype("datetime64[M]")
    return (when.astype("datetime64[M]") - start_m).astype(int)


# ----------------------------------------------------------------- generation

def generate(seed: int = P.SEED, n: int = P.N_SHIPMENTS) -> dict[str, Any]:
    rng = np.random.default_rng(seed)

    lane_keys = list(P.LANES)
    lane_meta = {k: P.LANES[k] for k in lane_keys}
    carrier_names = list(P.CARRIERS)

    window_start = np.datetime64(P.WINDOW_START.replace(tzinfo=None), "s")

    # --- scheduled arrival dates, with the August / January volume dip ------
    month_weights = np.array(
        [P.MONTH_VOLUME_DIP.get(((P.WINDOW_START.month - 1 + m) % 12) + 1, 1.0)
         for m in range(P.WINDOW_MONTHS)]
    )
    month_weights = month_weights / month_weights.sum()
    month_index = rng.choice(P.WINDOW_MONTHS, size=n, p=month_weights)          # draw 1
    day_frac = rng.random(n)                                                    # draw 2

    month_starts = np.array(
        [np.datetime64(P.WINDOW_START.replace(tzinfo=None), "M") + m for m in range(P.WINDOW_MONTHS)]
    ).astype("datetime64[s]")
    month_ends = np.array(
        [np.datetime64(P.WINDOW_START.replace(tzinfo=None), "M") + m + 1 for m in range(P.WINDOW_MONTHS)]
    ).astype("datetime64[s]")
    span = (month_ends - month_starts)[month_index].astype("timedelta64[s]").astype(float)
    scheduled_eta = month_starts[month_index] + (day_frac * span).astype("timedelta64[s]")

    # --- lane, transit, carrier --------------------------------------------
    lane_probs = np.array([lane_meta[k][3] for k in lane_keys])
    lane_probs = lane_probs / lane_probs.sum()
    lane_idx = rng.choice(len(lane_keys), size=n, p=lane_probs)                 # draw 3
    lane = np.array(lane_keys)[lane_idx]
    transships = np.array([lane_meta[k][6] for k in lane_keys])[lane_idx]
    free_days = np.array([lane_meta[k][7] for k in lane_keys])[lane_idx]
    port_factor = np.array([lane_meta[k][8] for k in lane_keys])[lane_idx]
    dest_port = np.array([lane_meta[k][2] for k in lane_keys])[lane_idx]
    origin_port = np.array([lane_meta[k][1] for k in lane_keys])[lane_idx]

    transit_mu = np.array([lane_meta[k][4] for k in lane_keys])[lane_idx]
    transit_sd = np.array([lane_meta[k][5] for k in lane_keys])[lane_idx]
    transit_days = np.clip(
        rng.normal(transit_mu, transit_sd), *P.TRANSIT_CLIP_DAYS                # draw 4
    )
    etd = scheduled_eta - (transit_days * 24 * 3600).astype("timedelta64[s]")

    base_carrier_p = np.array([P.CARRIERS[c][1] for c in carrier_names])
    reliable = np.array([P.CARRIERS[c][2] for c in carrier_names])
    boost = np.where(transships[:, None] & ~reliable[None, :], P.TRANSSHIP_UNRELIABLE_BOOST, 1.0)
    carrier_p = np.tile(base_carrier_p, (n, 1)) * boost
    carrier_idx = _choose(rng, carrier_p)                                       # draw 5
    carrier = np.array(carrier_names)[carrier_idx]
    carrier_code = np.array([P.CARRIERS[c][0] for c in carrier_names])[carrier_idx]
    carrier_reliable = reliable[carrier_idx]

    vessel = np.array(P.VESSEL_NAMES)[rng.integers(0, len(P.VESSEL_NAMES), n)]  # draw 6
    cargo_value = rng.lognormal(*P.CARGO_VALUE_LOGNORMAL, n)                    # draw 7

    # --- ETA slip -----------------------------------------------------------
    arrival_month_num = scheduled_eta.astype("datetime64[M]").astype(int) % 12 + 1
    winter = np.isin(arrival_month_num, P.WINTER_MONTHS)

    is_early = rng.random(n) < P.SLIP_EARLY_P                                   # draw 8
    early_mag = _gamma(rng, P.SLIP_EARLY_GAMMA, n)                              # draw 9
    slip_reliable = _gamma(rng, P.SLIP_BASE_RELIABLE, n)                        # draw 10a
    slip_unreliable = _gamma(rng, P.SLIP_BASE_UNRELIABLE, n)                    # draw 10b
    base_slip = np.where(carrier_reliable, slip_reliable, slip_unreliable)
    transship_slip = np.where(transships, _gamma(rng, P.SLIP_TRANSSHIP, n), 0.0)  # draw 11
    base_slip = base_slip * np.where(winter, P.WINTER_BASE_MULT, 1.0)
    transship_slip = transship_slip * np.where(winter, P.WINTER_TRANSSHIP_MULT, 1.0)
    eta_slip_hours = np.where(is_early, -early_mag, base_slip + transship_slip)

    actual_arrival = scheduled_eta + (eta_slip_hours * 3600).astype("timedelta64[s]")

    # --- ETA feed staleness -------------------------------------------------
    stalled = rng.random(n) < P.ETA_FEED_STALLED_P                              # draw 12
    eta_feed_age = np.where(                                                    # draw 13
        stalled,
        _gamma(rng, P.ETA_FEED_AGE_STALLED, n),
        _gamma(rng, P.ETA_FEED_AGE_FRESH, n),
    )
    revision = np.clip(1.0 - eta_feed_age / P.ETA_REVISION_HORIZON_H, 0.0, 1.0)
    revision = np.where(is_early, revision * P.ETA_EARLY_REVISION_DAMP, revision)
    eta_as_known = scheduled_eta + (eta_slip_hours * revision * 3600).astype("timedelta64[s]")
    eta_confirmed = rng.random(n) < P.ETA_CONFIRMED_P                           # draw 14

    # --- berth congestion, shared per (port, month) -------------------------
    ports = sorted({m[2] for m in lane_meta.values()})
    pm = rng.beta(*P.BERTH_CONGESTION_BETA, (len(ports), P.WINDOW_MONTHS))      # draw 15
    for pi, port in enumerate(ports):
        if port in P.BERTH_BUMP_PORTS:
            for m in range(P.WINDOW_MONTHS):
                if (((P.WINDOW_START.month - 1 + m) % 12) + 1) in P.BERTH_BUMP_MONTHS:
                    pm[pi, m] += P.BERTH_CONGESTION_BUMP
    pm = np.clip(pm, 0.0, 1.0)
    port_idx = np.array([ports.index(p) for p in dest_port])
    arrival_month_index = np.clip(_months_since(window_start, actual_arrival), 0, P.WINDOW_MONTHS - 1)
    berth_congestion = pm[port_idx, arrival_month_index]

    # --- discharge, LFD, drayage -------------------------------------------
    discharge_lag = P.DISCHARGE_BASE_H + _gamma(rng, P.DISCHARGE_GAMMA, n) * (  # draw 16
        1.0 + P.DISCHARGE_CONGESTION_MULT * berth_congestion
    )
    discharge_at = actual_arrival + (discharge_lag * 3600).astype("timedelta64[s]")
    lfd = discharge_at + (free_days.astype(float) * 24 * 3600).astype("timedelta64[s]")

    chassis_p = np.array([P.CHASSIS_SHORT_P.get(k, P.CHASSIS_SHORT_P_DEFAULT) for k in lane])
    chassis_short = rng.random(n) < chassis_p                                   # draw 17
    appointment_lag = (                                                         # draw 18
        P.APPOINTMENT_BASE_H
        + _gamma(rng, P.APPOINTMENT_GAMMA, n)
        + np.where(chassis_short, P.APPOINTMENT_CHASSIS_PENALTY_H, 0.0)
    )

    broker_lag = P.BROKER_LAG_BASE_H + rng.exponential(P.BROKER_LAG_EXP_MEAN_H, n)  # draw 19
    cbp_processing = _gamma(rng, P.CBP_PROCESSING, n)                              # draw 20

    # --- shippers -----------------------------------------------------------
    ranks = np.arange(P.N_SHIPPERS) + 1
    shipper_w = 1.0 / (ranks + P.SHIPPER_ZIPF_OFFSET) ** P.SHIPPER_ZIPF_EXPONENT
    shipper_w /= shipper_w.sum()
    shipper_idx = rng.choice(P.N_SHIPPERS, size=n, p=shipper_w)                 # draw 21
    responsiveness_by_shipper = rng.beta(*P.RESPONSIVENESS_BETA, P.N_SHIPPERS)  # draw 22
    responsiveness = responsiveness_by_shipper[shipper_idx]

    counts = np.bincount(shipper_idx, minlength=P.N_SHIPPERS)
    first_time_by_shipper = counts < P.FIRST_TIME_MAX_SHIPMENTS
    first_time = first_time_by_shipper[shipper_idx]

    stats_stale = rng.random(P.N_SHIPPERS) < P.SHIPPER_STATS_STALE_P            # draw 23
    age_fresh = _gamma(rng, P.SHIPPER_STATS_AGE_FRESH_D, P.N_SHIPPERS) * 24.0   # draw 24
    age_stale = _gamma(rng, P.SHIPPER_STATS_AGE_STALE_D, P.N_SHIPPERS) * 24.0   # draw 25
    stats_age_by_shipper = np.where(stats_stale, age_stale, age_fresh)
    noise = rng.normal(0.0, P.SHIPPER_STATS_NOISE_SD, P.N_SHIPPERS)             # draw 26
    served_by_shipper = np.where(
        stats_stale,
        np.clip(responsiveness_by_shipper + noise, 0.02, 0.98),
        responsiveness_by_shipper,
    )
    shipper_stats_age = stats_age_by_shipper[shipper_idx]
    responsiveness_served = served_by_shipper[shipper_idx]

    # --- carrier warehouse stats (computed from realized slips) -------------
    carrier_stats_age = _gamma(rng, P.CARRIER_STATS_AGE_H, len(carrier_names))  # draw 27
    carrier_noise = rng.normal(0.0, P.CARRIER_STATS_NOISE_SD, len(carrier_names))  # draw 28
    on_time = np.array([
        float((eta_slip_hours[carrier_idx == ci] < P.CARRIER_ON_TIME_SLIP_H).mean())
        for ci in range(len(carrier_names))
    ])
    carrier_score_by_carrier = np.clip(on_time + carrier_noise, 0.01, 0.99)
    carrier_reliability_score = carrier_score_by_carrier[carrier_idx]

    # --- documents ----------------------------------------------------------
    transit_hours = transit_days * 24.0
    clearance_exception = rng.random(n) < P.EXPORT_CLEARANCE_EXCEPTION_P        # draw 29a
    clearance_normal = transit_hours + _gamma(                                  # draw 29b
        rng, P.EXPORT_CLEARANCE_NORMAL_LEAD, n
    )
    clearance_late = P.EXPORT_CLEARANCE_EXCEPTION_BASE_HB - _gamma(             # draw 29c
        rng, P.EXPORT_CLEARANCE_EXCEPTION_GAMMA, n
    )
    export_clearance_hb = np.maximum(
        np.where(clearance_exception, clearance_late, clearance_normal),
        P.EXPORT_CLEARANCE_FLOOR_HB,
    )
    export_status_known = rng.random(n) < P.EXPORT_STATUS_KNOWN_P               # draw 30
    export_status_age = _gamma(rng, P.EXPORT_STATUS_AGE, n)                     # draw 31
    # The status as the feed reports it, observed `export_status_age` hours before arrival.
    # Clearance counts as seen only if it had already happened by the observation moment —
    # which is why a suppression rule built on this signal recovers most wasted outreach and
    # not all of it. Derived, no draw.
    export_status_served = np.where(
        ~export_status_known, "unknown",
        np.where(export_clearance_hb >= export_status_age, "cleared", "pending"),
    )

    invoice_pending_export = rng.random(n) < P.INVOICE_PENDING_EXPORT_P         # draw 32
    invoice_exists_hb = np.where(
        invoice_pending_export,
        export_clearance_hb,
        P.INVOICE_EXISTS[0] + rng.exponential(P.INVOICE_EXISTS[1], n),          # draw 33
    )
    packing_exists_hb = P.PACKING_EXISTS[0] + rng.exponential(P.PACKING_EXISTS[1], n)  # draw 34
    isf_exists_hb = transit_hours - P.ISF_LEAD_BEFORE_LADING_H
    coo_exists_hb = export_clearance_hb

    median = P.PROCRASTINATION_BASE_H + P.PROCRASTINATION_SCALE_H * (
        1.0 - responsiveness
    ) ** P.PROCRASTINATION_EXPONENT
    log_median = np.log(median)
    proc = {                                            # draws 35-38
        doc: rng.lognormal(log_median, P.PROCRASTINATION_SIGMA)
        for doc in P.ENTRY_CRITICAL_DOCS
    }
    exists_hb = {
        "isf": isf_exists_hb,
        "commercial_invoice": invoice_exists_hb,
        "packing_list": packing_exists_hb,
        "certificate_of_origin": coo_exists_hb,
    }
    sent_hb = {d: exists_hb[d] - proc[d] for d in P.ENTRY_CRITICAL_DOCS}

    # --- exam and PGA holds -------------------------------------------------
    p_exam = np.full(n, P.EXAM_BASE_P)
    for lane_key, bonus in P.EXAM_LANE_BONUS.items():
        p_exam = p_exam + np.where(lane == lane_key, bonus, 0.0)
    p_exam = p_exam + np.where(first_time, P.EXAM_FIRST_TIME_BONUS, 0.0)
    p_exam = p_exam + np.where(cargo_value > P.EXAM_HIGH_VALUE_USD, P.EXAM_HIGH_VALUE_BONUS, 0.0)
    p_exam = np.clip(p_exam, *P.EXAM_P_CLIP)
    exam_hold = rng.random(n) < p_exam                                          # draw 39

    types = list(P.EXAM_TYPE_P)
    type_probs = np.tile(np.array([P.EXAM_TYPE_P[t] for t in types]), (n, 1))
    exam_type_idx = _choose(rng, type_probs)                                    # draw 40
    durations = np.zeros((len(types), n))
    for ti, t in enumerate(types):
        durations[ti] = _gamma(rng, P.EXAM_DURATION[t], n)                      # draws 41-43
    exam_hours = np.where(exam_hold, durations[exam_type_idx, np.arange(n)], 0.0)
    exam_type = np.where(exam_hold, np.array(types)[exam_type_idx], "")

    pga_hold = rng.random(n) < P.PGA_P                                          # draw 44
    pga_hours = np.where(pga_hold, _gamma(rng, P.PGA_DURATION, n), 0.0)         # draw 45

    # --- thin exception populations (draws appended at the end; see DRAW_ORDER) ----
    cargo_damage = rng.random(n) < P.CARGO_DAMAGE_P                             # draw 46
    damage_claim = np.where(                                                    # draw 47
        cargo_damage, rng.lognormal(*P.DAMAGE_CLAIM_LOGNORMAL, n), 0.0
    )
    charge_variance_pct = rng.normal(0.0, P.CHARGE_VARIANCE_SD_PCT, n)          # draw 48

    # --- bi-temporal clocks (M13.1; draws appended at the end) ----------------
    # recorded_at = when this system was told. valid_from = when the fact was true.
    # Both are absolute timestamps so the interpreter can answer "what did we believe at
    # decision time" without knowing anything about how the data was produced.
    def _bitemporal(age_hours, lag_spec):
        recorded = actual_arrival - (age_hours * 3600).astype("timedelta64[s]")
        lag = _gamma(rng, lag_spec, n)
        return recorded - (lag * 3600).astype("timedelta64[s]"), recorded

    shipper_valid_from, shipper_recorded_at = _bitemporal(          # draw 49
        shipper_stats_age, P.INGEST_LAG_HOURS["shipper_stats"])
    carrier_valid_from, carrier_recorded_at = _bitemporal(          # draw 50
        carrier_stats_age[carrier_idx], P.INGEST_LAG_HOURS["carrier_stats"])
    eta_valid_from, eta_recorded_at = _bitemporal(                  # draw 51
        eta_feed_age, P.INGEST_LAG_HOURS["eta_feed"])
    export_valid_from, export_recorded_at = _bitemporal(            # draw 52
        export_status_age, P.INGEST_LAG_HOURS["export_status"])

    # --- identity & partition ----------------------------------------------
    origin_code = np.array([o[:3].upper() for o in origin_port])
    dest_code = np.array([d.split("/")[0][:3].upper() for d in dest_port])
    shipment_id = np.array([
        f"{carrier_code[i]}-{4000 + i}-{origin_code[i]}-{dest_code[i]}" for i in range(n)
    ])

    month_index_1based = _months_since(window_start, scheduled_eta) + 1
    partition = np.where(month_index_1based <= P.HISTORY_MONTHS, "history", "holdout")

    order = np.argsort(scheduled_eta, kind="stable")

    columns: dict[str, np.ndarray] = {
        "shipment_id": shipment_id, "lane": lane, "lane_name":
            np.array([lane_meta[k][0] for k in lane_keys])[lane_idx],
        "origin_port": origin_port, "dest_port": dest_port,
        "carrier": carrier, "carrier_code": carrier_code,
        "carrier_reliable": carrier_reliable.astype(int),
        "carrier_reliability_score": carrier_reliability_score,
        "carrier_stats_age_hours": carrier_stats_age[carrier_idx],
        "vessel": vessel,
        "transit_days": transit_days, "transshipment": transships.astype(int),
        "etd_utc": etd, "scheduled_eta_utc": scheduled_eta, "actual_arrival_utc": actual_arrival,
        "eta_slip_hours": eta_slip_hours,
        "eta_feed_age_hours": eta_feed_age, "eta_as_known_utc": eta_as_known,
        "eta_confirmed": eta_confirmed.astype(int),
        "berth_congestion": berth_congestion,
        "discharge_at_utc": discharge_at, "discharge_lag_hours": discharge_lag,
        "free_days": free_days, "lfd_utc": lfd,
        "chassis_short": chassis_short.astype(int),
        "appointment_lag_hours": appointment_lag,
        "broker_lag_hours": broker_lag, "cbp_processing_hours": cbp_processing,
        "port_factor": port_factor,
        "exam_hold": exam_hold.astype(int), "exam_type": exam_type,
        "exam_hold_hours": exam_hours, "pga_hold_hours": pga_hours,
        "shipper_id": np.array([f"SHP-{i:03d}" for i in shipper_idx]),
        "shipper_first_time": first_time.astype(int),
        "shipper_responsiveness_true": responsiveness,
        "shipper_responsiveness_served": responsiveness_served,
        "shipper_stats_age_hours": shipper_stats_age,
        "cargo_value_usd": cargo_value,
        "export_clearance_hb": export_clearance_hb,
        "export_clearance_exception": clearance_exception.astype(int),
        "export_status_known": export_status_known.astype(int),
        "export_status_served": export_status_served,
        "export_status_age_hours": export_status_age,
        "invoice_pending_export": invoice_pending_export.astype(int),
        "cargo_damage_reported": cargo_damage.astype(int),
        "damage_claim_usd": damage_claim,
        "charge_variance_pct": charge_variance_pct,
        "shipper_stats_valid_from_utc": shipper_valid_from,
        "shipper_stats_recorded_at_utc": shipper_recorded_at,
        "carrier_stats_valid_from_utc": carrier_valid_from,
        "carrier_stats_recorded_at_utc": carrier_recorded_at,
        "eta_valid_from_utc": eta_valid_from,
        "eta_recorded_at_utc": eta_recorded_at,
        "export_status_valid_from_utc": export_valid_from,
        "export_status_recorded_at_utc": export_recorded_at,
        "month_index": month_index_1based, "partition": partition,
    }
    for doc in P.ENTRY_CRITICAL_DOCS:
        columns[f"{doc}_exists_hb"] = exists_hb[doc]
        columns[f"{doc}_sent_hb"] = sent_hb[doc]

    return {k: v[order] for k, v in columns.items()}


# ----------------------------------------------------------------- DCSA events

def dcsa_events(cols: dict[str, np.ndarray]) -> list[tuple]:
    """Milestones in DCSA vocabulary: (event_type, code, classifier, timestamp).

    The point of this table is portability. A capability graph binds to `Shipment.eta_utc` in
    the semantic layer; whether that resolves to this generator or to a real carrier feed is a
    deployment concern. Emitting the standard codes is what makes "swap the generator for a
    tracking feed and the graph runs unchanged" a checkable claim rather than a hope.
    """
    hour = np.timedelta64(3600, "s")
    etd = cols["etd_utc"]
    times: dict[tuple[str, str, str], np.ndarray] = {
        ("EQUIPMENT", "GTIN", "ACT"): etd - (P.GATE_IN_BEFORE_ETD_H * hour),
        ("SHIPMENT", "DOCC", "PLN"): etd - (P.DOC_CUTOFF_BEFORE_ETD_H * hour),
        ("TRANSPORT", "DEPA", "PLN"): etd,
        ("TRANSPORT", "ARRI", "PLN"): cols["scheduled_eta_utc"],
        ("TRANSPORT", "ARRI", "ACT"): cols["actual_arrival_utc"],
        ("EQUIPMENT", "DISC", "ACT"): cols["discharge_at_utc"],
        ("EQUIPMENT", "AVDR", "ACT"): cols["discharge_at_utc"],
        ("EQUIPMENT", "GTOT", "PLN"): cols["discharge_at_utc"]
        + (cols["appointment_lag_hours"] * 3600).astype("timedelta64[s]"),
    }
    described = {(e, c, k): d for e, c, k, d in P.DCSA_EVENTS}

    rows: list[tuple] = []
    ids = cols["shipment_id"]
    for (event_type, code, classifier), when in times.items():
        description = described[(event_type, code, classifier)]
        stamps = when.astype("datetime64[s]")
        for i in range(len(ids)):
            rows.append((
                f"{ids[i]}:{code}:{classifier}", str(ids[i]), event_type, code, classifier,
                str(stamps[i]) + "Z", description, None,
            ))

    # per-document receipt, as SHIPMENT events carrying the document type
    arrival = cols["actual_arrival_utc"]
    for doc in P.ENTRY_CRITICAL_DOCS:
        sent = (arrival - (cols[f"{doc}_sent_hb"] * 3600).astype("timedelta64[s]")).astype(
            "datetime64[s]"
        )
        for i in range(len(ids)):
            rows.append((
                f"{ids[i]}:DOCR:{doc}", str(ids[i]), "SHIPMENT", "DOCR", "ACT",
                str(sent[i]) + "Z",
                "Entry-critical document received from shipper", doc,
            ))
    return rows


# ----------------------------------------------------------------- reporting

def marginals(cols: dict[str, np.ndarray]) -> dict[str, Any]:
    """Marginal plausibility statistics — the ONLY quantities calibration may target."""
    n = len(cols["shipment_id"])
    sent = np.vstack([cols[f"{d}_sent_hb"] for d in P.ENTRY_CRITICAL_DOCS])
    exists = np.vstack([cols[f"{d}_exists_hb"] for d in P.ENTRY_CRITICAL_DOCS])

    late_mask = sent < 0.0                       # not volunteered before arrival
    doc_late = late_mask.any(axis=0)
    # recoverable: every document that is late already existed by the last chase point (T-48h)
    recoverable = doc_late & np.where(late_mask, exists >= 48.0, True).all(axis=0)

    unreliable = cols["carrier_reliable"] == 0
    return {
        "n": n,
        "doc_late_rate_at_arrival": float(doc_late.mean()),
        "doc_late_count": int(doc_late.sum()),
        "recoverable_share_of_doc_late": float(recoverable.sum() / max(doc_late.sum(), 1)),
        "exam_or_pga_hold_rate": float(
            ((cols["exam_hold"] == 1) | (cols["pga_hold_hours"] > 0)).mean()
        ),
        "mean_eta_slip_unreliable_h": float(cols["eta_slip_hours"][unreliable].mean()),
        "mean_eta_slip_reliable_h": float(cols["eta_slip_hours"][~unreliable].mean()),
        "early_arrival_rate": float((cols["eta_slip_hours"] < 0).mean()),
        "history_n": int((cols["partition"] == "history").sum()),
        "holdout_n": int((cols["partition"] == "holdout").sum()),
        "stale_shipper_stats_rate": float(
            (cols["shipper_stats_age_hours"] > P.SHIPPER_STATS_SLA_H).mean()
        ),
    }


def check_bands(stats: dict[str, Any]) -> list[str]:
    problems = []
    for key, (lo, hi) in P.PLAUSIBILITY_BANDS.items():
        value = stats[key]
        if not lo <= value <= hi:
            problems.append(f"{key}={value:.4f} outside plausibility band [{lo}, {hi}]")
    return problems


# ----------------------------------------------------------------- persistence

_SQL_TYPES = {"i": "INTEGER", "f": "REAL", "U": "TEXT", "M": "TEXT"}


def write_sqlite(cols: dict[str, np.ndarray], path: Path) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()

    names = list(cols)
    decls = []
    for name in names:
        kind = cols[name].dtype.kind
        decls.append(f'"{name}" {_SQL_TYPES.get(kind, "TEXT")}')

    def to_py(name: str, array: np.ndarray) -> list[Any]:
        if array.dtype.kind == "M":
            return [str(v) + "Z" for v in array.astype("datetime64[s]")]
        if array.dtype.kind == "i":
            return [int(v) for v in array]
        if array.dtype.kind == "f":
            return [float(v) for v in array]
        return [str(v) for v in array]

    values = list(zip(*(to_py(name, cols[name]) for name in names)))

    conn = sqlite3.connect(path)
    try:
        conn.execute(f'CREATE TABLE shipments ({", ".join(decls)})')
        conn.executemany(
            f'INSERT INTO shipments VALUES ({", ".join("?" * len(names))})', values
        )
        conn.execute("CREATE INDEX idx_shipments_partition ON shipments(partition)")
        conn.execute("CREATE UNIQUE INDEX idx_shipments_id ON shipments(shipment_id)")

        conn.execute(
            "CREATE TABLE events ("
            '"event_id" TEXT PRIMARY KEY, "shipment_id" TEXT, "event_type" TEXT, '
            '"event_code" TEXT, "event_classifier" TEXT, "event_date_time_utc" TEXT, '
            '"description" TEXT, "document_type_code" TEXT)'
        )
        conn.executemany(
            "INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?)", dcsa_events(cols)
        )
        conn.execute("CREATE INDEX idx_events_shipment ON events(shipment_id)")

        conn.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
        stats = marginals(cols)
        conn.executemany(
            "INSERT INTO meta VALUES (?, ?)",
            [
                ("seed", str(P.SEED)),
                ("dgp_version", str(P.DGP_VERSION)),
                ("n_shipments", str(len(values))),
                ("params_hash", params_hash()),
                ("disclosure", "Synthetic dataset · seed 20260809 · 2,000 shipments · "
                               "invented carriers · not real freight data"),
                ("marginals", json.dumps(stats, sort_keys=True)),
            ],
        )
        conn.commit()
    finally:
        conn.close()
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def params_hash() -> str:
    """Fingerprint of every parameter, so a screenshot is traceable to a parameter set."""
    payload = {
        k: repr(v) for k, v in vars(P).items()
        if k.isupper() and not k.startswith("_")
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True).encode()
    ).hexdigest()[:16]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", action="store_true", help="print marginals, do not write")
    parser.add_argument("--strict", action="store_true",
                        help="exit non-zero if a marginal is outside its plausibility band")
    args = parser.parse_args()

    cols = generate()
    stats = marginals(cols)
    problems = check_bands(stats)

    for key, value in stats.items():
        band = P.PLAUSIBILITY_BANDS.get(key)
        suffix = ""
        if band:
            suffix = f"   band [{band[0]}, {band[1]}]" + ("  <-- OUTSIDE" if key in
                      " ".join(problems) else "")
        print(f"{key:34s} {value if isinstance(value, int) else round(value, 4)}{suffix}")

    if not args.report:
        fingerprint = write_sqlite(cols, DB_PATH)
        print(f"\nwrote {DB_PATH} · fingerprint {fingerprint} · params {params_hash()}")

    if problems:
        print("\nplausibility bands not met:", file=sys.stderr)
        for p in problems:
            print(f"  {p}", file=sys.stderr)
        return 1 if args.strict else 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
