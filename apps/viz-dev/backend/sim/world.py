"""Outcome physics — deterministic clock arithmetic, no randomness, no graph knowledge.

An ASSUMPTION-BEARING module. It is named as such in DATA_MODEL.md §0 and LIMITATIONS.md #3.
Nothing here is fitted; it is a stated model of how a container moves through a terminal.

Coordinates are `hb` — hours before actual vessel arrival. Positive is before arrival, so time
runs *downwards*: later events have smaller `hb`. Getting that backwards is the easiest mistake
to make in this file, so every function states its direction.

Column names arrive from `schema/signals.json` via the caller. This module names none.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

import numpy as np

from sim.signals import SCHEMA_DIR


@lru_cache(maxsize=1)
def _outcome_model() -> dict[str, Any]:
    return json.loads((SCHEMA_DIR / "world.json").read_text())["outcome_model"]


def demurrage_headroom_hours(
    *,
    discharge_lag: np.ndarray,
    broker_lag: np.ndarray,
    cbp: np.ndarray,
    exam: np.ndarray,
    pga: np.ndarray,
    appointment: np.ndarray,
    free_days: np.ndarray,
) -> np.ndarray:
    """Hours of slack before Last Free Day in the BEST case.

    Best case = the entry is filed the instant the vessel arrives, with every document already
    in hand. So this measures *structural* exposure to demurrage: berth congestion, exam holds,
    chassis shortage and the drayage queue, with documentation deliberately excluded.

    That exclusion is the point. It stops the Demurrage Risk card from being a second, noisier
    copy of the Documentation Late card.

        discharge_hb = -discharge_lag                  (discharge happens after arrival)
        release_hb   = -(broker_lag + cbp + exam + pga)
        pickup_hb    = min(discharge_hb, release_hb) - appointment
        lfd_hb       = discharge_hb - free_days * 24

        headroom     = pickup_hb - lfd_hb              (positive = collected before LFD)

    `min` rather than `max` because larger `hb` is earlier: the container is collectable only
    once *both* discharge and CBP release have happened, which is whichever is later in time and
    therefore whichever is smaller in `hb`.
    """
    discharge_hb = -discharge_lag
    release_hb = -(broker_lag + cbp + exam + pga)
    pickup_hb = np.minimum(discharge_hb, release_hb) - appointment
    lfd_hb = discharge_hb - free_days.astype(np.float64) * 24.0
    return pickup_hb - lfd_hb


# --------------------------------------------------------------------- terminal outcome


@dataclass(frozen=True)
class Outcome:
    """What happened to one container, in hours-before-arrival. Larger hb is earlier."""

    entry_filed_hb: float
    release_hb: float
    pickup_hb: float
    lfd_hb: float
    demurrage_days: int
    demurrage_cost: float
    blocked_by_documents: bool


def resolve_outcome(
    *,
    last_document_hb: float,
    broker_lag: float,
    customs_processing: float,
    exam_hold: float,
    pga_hold: float,
    discharge_lag: float,
    appointment_lag: float,
    free_days: float,
    port_factor: float,
) -> Outcome:
    """Documents → entry filing → CBP release → drayage pickup → demurrage.

    The entry cannot be filed before the vessel arrives (hb 0) nor before the last
    entry-critical document is in hand, whichever is later — and later means smaller hb.
    """
    blocked = last_document_hb < 0.0
    entry_filed_hb = min(0.0, last_document_hb) - broker_lag
    release_hb = entry_filed_hb - customs_processing - exam_hold - pga_hold
    discharge_hb = -discharge_lag
    pickup_hb = min(release_hb, discharge_hb) - appointment_lag
    lfd_hb = discharge_hb - free_days * 24.0

    overdue_hours = max(0.0, lfd_hb - pickup_hb)
    days = min(math.ceil(overdue_hours / 24.0), _outcome_model()["demurrage_day_cap"])
    return Outcome(
        entry_filed_hb=entry_filed_hb,
        release_hb=release_hb,
        pickup_hb=pickup_hb,
        lfd_hb=lfd_hb,
        demurrage_days=days,
        demurrage_cost=demurrage_cost(days, port_factor),
        blocked_by_documents=blocked,
    )


def demurrage_cost(days: int, port_factor: float) -> float:
    """Tiered, escalating, scaled by the port. Tiers are data in schema/world.json."""
    total = 0.0
    for tier in _outcome_model()["demurrage_tiers"]:
        start = tier["from_day"]
        end = tier["to_day"] or days
        if days < start:
            break
        total += (min(days, end) - start + 1) * tier["rate_usd"]
    return round(total * port_factor, 2)
