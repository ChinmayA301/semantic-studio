"""Every parameter of the data-generating process.

This file and DATA_MODEL.md are two views of one thing. `tests/test_params_match_doc.py`
parses the tables in the doc and compares them to the values here; they cannot drift silently.

Nothing in this package may be imported by `sim/`. See DATA_MODEL.md §1.
"""

from __future__ import annotations

from datetime import datetime, timezone

SEED = 20260809
N_SHIPMENTS = 2000
DGP_VERSION = 4  # M13 appended bi-temporal ingest lags at the END of the order

WINDOW_START = datetime(2025, 6, 1, tzinfo=timezone.utc)
WINDOW_END = datetime(2026, 7, 31, tzinfo=timezone.utc)
WINDOW_MONTHS = 14
HISTORY_MONTHS = 12  # months 1-12 history, 13-14 holdout

# --- draw order -------------------------------------------------------------
# One Generator, consumed in this order. Adding a draw anywhere shifts everything
# downstream, so the order is frozen and any change is a deliberate reseeding of the world.
DRAW_ORDER = (
    "arrival_month", "arrival_day_frac", "lane", "transit_days", "carrier_u",
    "vessel_u", "cargo_value", "slip_early_u", "slip_early", "slip_base_reliable", "slip_base_unreliable",
    "slip_transship",
    "eta_feed_age_u", "eta_feed_age", "eta_confirmed_u", "berth_congestion_pm",
    "discharge_lag", "chassis_u", "appointment_lag", "broker_lag", "cbp_processing",
    "exam_u", "exam_type_u", "exam_cet", "exam_vacis", "exam_intensive", "pga_u", "pga_hours",
    "shipper_idx", "shipper_responsiveness", "shipper_stats_stale_u", "shipper_stats_age_fresh",
    "shipper_stats_age_stale", "shipper_stats_noise", "carrier_stats_age", "carrier_stats_noise",
    "export_clearance_exception_u", "export_clearance_normal", "export_clearance_late",
    "export_known_u", "export_age",
    "invoice_pending_u", "invoice_exists", "packing_exists",
    "proc_isf", "proc_invoice", "proc_packing", "proc_coo",
    # --- appended at M3. New draws go at the END so every earlier column is unchanged. ---
    "damage_u", "damage_claim", "charge_variance",
    # --- appended at M13.1. Still at the END, so every earlier column is unchanged. ---
    "ingest_lag_shipper", "ingest_lag_carrier", "ingest_lag_eta", "ingest_lag_export",
)

# --- §3 lanes ---------------------------------------------------------------
# key: (name, origin, destination, share, transit_mu, transit_sigma,
#       transships, free_days, port_factor)
LANES = {
    "L1": ("Ambarlı → New York/New Jersey", "Ambarlı", "New York/New Jersey",
           0.26, 24.0, 2.5, False, 4, 1.09),
    "L2": ("Mersin → Houston", "Mersin", "Houston",
           0.22, 28.0, 3.0, False, 5, 1.00),
    "L3": ("İzmir (Aliağa) → Savannah", "İzmir (Aliağa)", "Savannah",
           0.20, 22.0, 2.2, False, 4, 1.03),
    "L4": ("Gemlik → Norfolk", "Gemlik", "Norfolk",
           0.14, 20.0, 2.0, False, 4, 1.00),
    "L5": ("Mersin → Charleston (via Algeciras / Valencia)", "Mersin", "Charleston",
           0.18, 31.0, 4.5, True, 5, 1.05),
}
TRANSIT_CLIP_DAYS = (18.0, 32.0)
MONTH_VOLUME_DIP = {8: 0.85, 1: 0.85}  # August and January, on scheduled-arrival month

# --- §4 carriers ------------------------------------------------------------
# name: (code, share, reliable)
CARRIERS = {
    "Anatolia Lines":          ("ANAT", 0.17, True),
    "Meridian Ocean":          ("MERI", 0.15, True),
    "Bosphorus Maritime":      ("BOSP", 0.14, True),
    "Aegean Blue Shipping":    ("AEGE", 0.12, True),
    "Marmara Star Line":       ("MARM", 0.10, True),
    "Levant Container Express":("LEVA", 0.13, False),
    "Cilicia Freight Lines":   ("CILI", 0.11, False),
    "Pontus Container Co.":    ("PONT", 0.08, False),
}
TRANSSHIP_UNRELIABLE_BOOST = 1.4  # applied on L5 before renormalising

VESSEL_NAMES = (
    "Kavala Spirit", "Aydın Trader", "Iskenderun Dawn", "Selene Bay", "Trabzon Meridian",
    "Halic Voyager", "Adana Horizon", "Bodrum Crest", "Karadeniz Pioneer", "Antalya Reach",
    "Sinop Endeavour", "Ceyhan Mariner", "Datça Sentinel", "Foça Navigator", "Rize Ascent",
    "Alanya Compass", "Samsun Meridian", "Kuşadası Star",
)

# --- §5 ETA slip ------------------------------------------------------------
SLIP_EARLY_P = 0.18
SLIP_EARLY_GAMMA = (1.5, 9.0)          # hours arrived ahead of schedule
SLIP_BASE_RELIABLE = (1.6, 7.0)        # Gamma(k, theta), mean 11.2 h
SLIP_BASE_UNRELIABLE = (2.0, 19.0)     # mean 38.0 h
SLIP_TRANSSHIP = (1.8, 14.0)           # mean 25.2 h
WINTER_MONTHS = (11, 12, 1, 2, 3)
WINTER_BASE_MULT = 1.15
WINTER_TRANSSHIP_MULT = 1.35

ETA_FEED_STALLED_P = 0.09
ETA_FEED_AGE_FRESH = (1.3, 3.4)        # mean 4.4 h
ETA_FEED_AGE_STALLED = (1.5, 26.0)     # mean 39 h
ETA_REVISION_HORIZON_H = 48.0          # feed reflects slip in proportion to (1 - age/48)
ETA_EARLY_REVISION_DAMP = 0.45         # carriers revise late slips sooner than early arrivals
ETA_CONFIRMED_P = 0.88

# --- §6 discharge, free time, drayage, demurrage ----------------------------
BERTH_CONGESTION_BETA = (2.0, 3.2)
BERTH_CONGESTION_BUMP = 0.12
BERTH_BUMP_MONTHS = (8, 9, 10)
BERTH_BUMP_PORTS = ("New York/New Jersey", "Savannah")
DISCHARGE_BASE_H = 18.0
DISCHARGE_GAMMA = (1.5, 8.0)
DISCHARGE_CONGESTION_MULT = 1.6
CHASSIS_SHORT_P = {"L1": 0.12, "L2": 0.12}
CHASSIS_SHORT_P_DEFAULT = 0.04
APPOINTMENT_BASE_H = 6.0
APPOINTMENT_GAMMA = (1.4, 9.0)
APPOINTMENT_CHASSIS_PENALTY_H = 8.0

DEMURRAGE_TIERS = ((1, 4, 160.0), (5, 9, 230.0), (10, None, 285.0))
DEMURRAGE_DAY_CAP = 30

# --- §7 exam and PGA holds --------------------------------------------------
EXAM_BASE_P = 0.09
EXAM_LANE_BONUS = {"L2": 0.06, "L5": 0.06}
EXAM_FIRST_TIME_BONUS = 0.07
EXAM_HIGH_VALUE_BONUS = 0.03
EXAM_HIGH_VALUE_USD = 180_000
EXAM_P_CLIP = (0.02, 0.40)
EXAM_TYPE_P = {"CET": 0.55, "VACIS": 0.30, "intensive": 0.15}
EXAM_DURATION = {"CET": (2.0, 18.0), "VACIS": (1.6, 12.0), "intensive": (2.4, 46.0)}
PGA_P = 0.04
PGA_DURATION = (2.0, 36.0)

CARGO_VALUE_LOGNORMAL = (11.3, 0.75)   # median ≈ $80k, long right tail

# --- §8 shippers ------------------------------------------------------------
N_SHIPPERS = 140
SHIPPER_ZIPF_EXPONENT = 0.9
SHIPPER_ZIPF_OFFSET = 3
RESPONSIVENESS_BETA = (2.6, 2.0)       # mean ≈ 0.565
FIRST_TIME_MAX_SHIPMENTS = 3
SHIPPER_STATS_STALE_P = 0.15
SHIPPER_STATS_AGE_FRESH_D = (1.4, 1.6)   # mean 2.2 days
SHIPPER_STATS_AGE_STALE_D = (2.0, 9.0)   # mean 18 days
SHIPPER_STATS_NOISE_SD = 0.18
SHIPPER_STATS_SLA_H = 168.0

CARRIER_STATS_AGE_H = (2.0, 60.0)
CARRIER_STATS_NOISE_SD = 0.04
CARRIER_ON_TIME_SLIP_H = 24.0          # "on time" for the warehouse reliability score

# --- §9 documents -----------------------------------------------------------
ENTRY_CRITICAL_DOCS = ("isf", "commercial_invoice", "packing_list", "certificate_of_origin")

ISF_LEAD_BEFORE_LADING_H = 24.0        # isf data exists at transit_hours - 24
PACKING_EXISTS = (260.0, 70.0)         # base hb + Exp(mean)
INVOICE_EXISTS = (240.0, 60.0)
INVOICE_PENDING_EXPORT_P = 0.12        # invoice gated on export clearance instead

# Turkish export clearance normally completes BEFORE loading, so for most shipments it is
# never the binding constraint. Irrecoverable documentation lateness comes from a minority
# subpopulation — amendment, re-issue, or a chamber-of-commerce certification delay — where
# clearance drags toward arrival.
EXPORT_CLEARANCE_EXCEPTION_P = 0.14
EXPORT_CLEARANCE_NORMAL_LEAD = (1.5, 24.0)   # hb = transit_hours + Gamma(k, theta)
EXPORT_CLEARANCE_EXCEPTION_BASE_HB = 200.0
EXPORT_CLEARANCE_EXCEPTION_GAMMA = (2.0, 70.0)
EXPORT_CLEARANCE_FLOOR_HB = -96.0
EXPORT_STATUS_KNOWN_P = 0.78
EXPORT_STATUS_AGE = (1.3, 8.0)

# Document-transmission delay is heavy-tailed: most documents arrive within a day or two of
# existing, a small minority drag on for weeks. An exponential cannot express both, so the
# delay is lognormal with a responsiveness-dependent MEDIAN and a fixed shape.
PROCRASTINATION_BASE_H = 12.0
PROCRASTINATION_SCALE_H = 130.0
PROCRASTINATION_EXPONENT = 1.6
PROCRASTINATION_SIGMA = 0.90

# --- §10 the two thin exception populations ---------------------------------
# Added at M3 so the four non-hero exception cards have something real to count. Deliberately
# thin: these populations exist so the board is not decorative, not so they are interesting.
CARGO_DAMAGE_P = 0.025
DAMAGE_CLAIM_LOGNORMAL = (8.6, 1.0)      # median ≈ $5.4k
CHARGE_VARIANCE_SD_PCT = 3.2             # Normal(0, sd) percent variance vs quoted charges
CHARGE_MISMATCH_THRESHOLD_PCT = 5.0

# --- §12 bi-temporal ingest lags (M13.1) ------------------------------------
# Every warehouse-served signal has TWO clocks: when the fact was true (valid_from) and when
# this system was told (recorded_at). The gap is the ingest lag. Without both, "what did the
# system believe at decision time" is unanswerable — which is exactly the question the stale
# responsiveness defect turns on.
INGEST_LAG_HOURS = {
    "shipper_stats": (1.6, 5.0),    # Gamma(k, theta); nightly batch, sometimes late
    "carrier_stats": (1.4, 9.0),
    "eta_feed": (1.2, 1.1),         # near-real-time carrier feed
    "export_status": (1.5, 3.0),
}

# --- §13 DCSA event vocabulary (M13.2) --------------------------------------
# Milestones are emitted as DCSA-shaped events so "swap the generator for a Vizion or
# Terminal49 feed and the graph runs unchanged" is a true sentence rather than an aspiration.
# classifier: ACT = actual, PLN = planned.
#   (event_type, code, classifier, description)
DCSA_EVENTS = (
    ("EQUIPMENT", "GTIN", "ACT", "Container gated in at origin terminal"),
    ("SHIPMENT",  "DOCC", "PLN", "Documentation cutoff"),
    ("TRANSPORT", "DEPA", "PLN", "Planned vessel departure"),
    ("TRANSPORT", "ARRI", "PLN", "Planned vessel arrival"),
    ("TRANSPORT", "ARRI", "ACT", "Actual vessel arrival"),
    ("EQUIPMENT", "DISC", "ACT", "Container discharged"),
    ("EQUIPMENT", "AVDR", "ACT", "Container available for delivery"),
    ("EQUIPMENT", "GTOT", "PLN", "Planned gate-out (drayage appointment)"),
)
# Two absences are deliberate.
#   GTOT/ACT — when the container actually leaves depends on the workflow being simulated, so
#     it is an interpreter output, not a seeded fact. Emitting it would put an outcome back
#     into the seed (DATA_MODEL.md §1).
#   DEPA/ACT — the DGP models schedule deviation at ARRIVAL only (§5). There is no independent
#     actual-departure fact to publish, and inventing one would be a fabricated milestone.
# Origin-side milestones are fixed offsets from ETD rather than drawn, so they add no
# randomness and cannot move the calibration in §13.
GATE_IN_BEFORE_ETD_H = 96.0
DOC_CUTOFF_BEFORE_ETD_H = 48.0

# --- §11 outcome model ------------------------------------------------------
BROKER_LAG_BASE_H = 4.0
BROKER_LAG_EXP_MEAN_H = 5.0
CBP_PROCESSING = (1.5, 3.0)

# --- §13 calibration bands (marginals only; never the headline) -------------
PLAUSIBILITY_BANDS = {
    "doc_late_rate_at_arrival": (0.10, 0.16),
    "exam_or_pga_hold_rate": (0.10, 0.18),
    "recoverable_share_of_doc_late": (0.55, 0.70),
    "mean_eta_slip_unreliable_h": (30.0, 50.0),
}
