"""What an outreach action does to a shipper.

**This is an assumption, not a finding.** It is the softest of the three modelling layers and
the most load-bearing for the headline result, and it is named as such in DATA_MODEL.md §0 and
LIMITATIONS.md #3. The constants live in `schema/world.json` so they can be read without opening
code, and none of them was fitted to an outcome.

Fully deterministic: no draws at replay time anywhere in this file. That is what makes
byte-identical reruns a property of the code rather than of a seed being set correctly.

Three properties are worth naming because each is somewhere a reader could reasonably push:

1. A document can never be obtained before it exists. The only hard constraint, and the one that
   bounds the headline.
2. Response lag is a function of the *observed* responsiveness, so a stale binding mispredicts
   it and the error propagates into the outcome instead of being cosmetic.
3. There is no fitted parameter here.
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from sim.signals import SCHEMA_DIR


@lru_cache(maxsize=1)
def _model() -> dict[str, Any]:
    return json.loads((SCHEMA_DIR / "world.json").read_text())["response_model"]


def response_lag_hours(observed_responsiveness: float) -> float:
    model = _model()
    slack = max(0.0, 1.0 - observed_responsiveness)
    return model["base_lag_hours"] + model["responsiveness_lag_hours"] * (
        slack ** model["responsiveness_exponent"]
    )


def ignores_first_ask(observed_responsiveness: float) -> bool:
    """Below this, an email is not answered and only an escalated human chase lands."""
    return observed_responsiveness < _model()["ignores_first_ask_below"]


def human_chase_lag_hours() -> float:
    return response_lag_hours(_model()["human_chase_responsiveness"])


def obtained_hb(*, exists_hb: float, sent_hb: float, chase_at_hb: float, lag_hours: float) -> float:
    """When a chased document arrives, in hours-before-arrival.

    Time runs DOWNWARDS in this coordinate: larger hb is earlier. So "the later of two events"
    is the smaller number, which is the easiest thing to get backwards in this file.

        replied_hb  = chase_at_hb - lag        the response lands `lag` hours after the ask
        obtained_hb = min(exists_hb, replied)  cannot arrive before the document exists
                    = max(that, sent_hb)       and chasing never makes it later than the
                                               shipper would have sent it unprompted
    """
    replied_hb = chase_at_hb - lag_hours
    return max(min(exists_hb, replied_hb), sent_hb)
