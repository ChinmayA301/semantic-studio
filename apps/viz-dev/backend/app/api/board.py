"""Exception board and capability graphs.

Card counts are evaluated from `schema/exceptions.json` against the seeded population using the
one expression grammar. They are properties of the world, not of any workflow — see
DATA_MODEL.md §1 (M3 correction).
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, HTTPException

from app.api.edit import CurrentSession
from app.overlay import seed_graphs
from app.provenance import Provenanced, computed
from app.views.project import project_all
from sim import evaluate
from sim.dataset import load

REPO = Path(__file__).resolve().parents[3]
SCHEMA_DIR = REPO / "schema"
CAPS_DIR = REPO / "backend" / "seedgen" / "capabilities"

router = APIRouter(prefix="/api", tags=["board"])


@lru_cache(maxsize=1)
def _exception_defs() -> list[dict]:
    return json.loads((SCHEMA_DIR / "exceptions.json").read_text())["exceptions"]


def _capabilities() -> dict[str, dict]:
    """Seed baseline. Anything the visitor is looking at comes from their session overlay."""
    return seed_graphs()


@lru_cache(maxsize=1)
def _basis() -> str:
    data = load()
    return f"full dataset · {data.n:,} shipments"


@lru_cache(maxsize=1)
def board_cards() -> list[dict]:
    data = load()
    cards = []
    for spec in _exception_defs():
        matching, total = evaluate.count(spec["detect"], data)
        capability = _capabilities().get(spec["capability_id"] or "")
        cards.append({
            "id": spec["id"],
            "name": spec["name"],
            "definition": spec["definition"],
            "depth": spec["depth"],
            "capability_id": spec["capability_id"],
            "capability_available": capability is not None,
            "count": computed(
                matching,
                formula=f"count of shipments where  {spec['detect']}",
                numerator=matching, denominator=total, n=total, basis=_basis(),
                unit="shipments",
            ),
            "share": computed(
                round(matching / total, 4),
                formula=f"({spec['detect']}) ÷ shipments",
                numerator=matching, denominator=total, n=total, basis=_basis(),
                unit="share",
            ),
        })
    return cards


@router.get("/board")
def get_board() -> dict:
    data = load()
    return {
        "cards": board_cards(),
        "dataset": {
            "n": data.n,
            "seed": int(data.meta["seed"]),
            "dgp_version": int(data.meta["dgp_version"]),
            "disclosure": data.meta["disclosure"],
        },
    }


@router.get("/capabilities")
def list_capabilities() -> list[dict]:
    return [
        {
            "capability_id": graph["capability_id"],
            "name": graph["name"],
            "intent_version": graph["intent_version"],
            "outcome": graph["outcome"]["statement"],
            "owner": graph["outcome"]["owner"],
            "nodes": len(graph["nodes"]),
        }
        for graph in _capabilities().values()
    ]


@router.get("/capabilities/{capability_id}")
def get_capability(capability_id: str, session: CurrentSession) -> dict:
    """The version THIS visitor is on — their latest edit, or the seed if they have not edited."""
    if capability_id not in _capabilities():
        raise HTTPException(status_code=404, detail=f"no capability {capability_id!r}")
    return session.current(capability_id)


@router.get("/capabilities/{capability_id}/views")
def get_capability_views(capability_id: str, session: CurrentSession) -> dict:
    """Semantic zoom levels 1-4 as projections of the one graph. Level 9 arrives at M10."""
    if capability_id not in _capabilities():
        raise HTTPException(status_code=404, detail=f"no capability {capability_id!r}")
    return {"capability_id": capability_id, "views": project_all(session.current(capability_id))}


@router.get("/signals/{name:path}")
def describe_signal(name: str) -> Provenanced:
    """Backs the `?` affordance on a signal: what it is and where it comes from."""
    from sim.signals import registry

    signal = registry().get(name)
    if signal is None:
        raise HTTPException(status_code=404, detail=f"no signal {name!r}")
    return Provenanced(
        value=name,
        badge="Computed",
        formula=signal.spec.get("description") or f"{signal.kind} signal ({signal.type})",
        basis=_basis(),
    )
