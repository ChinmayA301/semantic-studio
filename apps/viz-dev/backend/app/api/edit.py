"""Editing behavior — weights, thresholds, rules, fallbacks. Never code.

Every edit is a **small unit of change**: a named decision node and the parameters inside it.
There is no free-form graph mutation endpoint, because the default edit has to feel like moving
a dial rather than amending a constitution — that mismatch is what model-driven approaches lost
to, and it is a stated design constraint in the README.

The result is validated against the JSON Schema before it is stored. An edit that would produce
an invalid graph is refused with the schema's own message, which is also what makes the
`Break it` affordance a first-class UI state rather than a crash.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field

from app.diffengine.tiering import compute_tier
from app.llm.interpret import propose, strip_numerals
from app.overlay import SESSION_COOKIE, STORE, Session, next_version, seed_graphs

REPO = Path(__file__).resolve().parents[3]

router = APIRouter(prefix="/api", tags=["edit"])


@lru_cache(maxsize=1)
def _validator() -> Draft202012Validator:
    schema = json.loads((REPO / "schema" / "intent-graph.schema.json").read_text())
    return Draft202012Validator(schema)


def session_dependency(request: Request, response: Response) -> Session:
    session, created = STORE.get_or_create(request.cookies.get(SESSION_COOKIE))
    if created:
        response.set_cookie(
            SESSION_COOKIE, session.id,
            max_age=int(2 * 60 * 60), httponly=True, samesite="lax",
        )
    return session


CurrentSession = Annotated[Session, Depends(session_dependency)]


class RuleEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    authoritative: bool


class ScheduleEdit(BaseModel):
    """When an event fires, in hours before arrival. A scheduling point is a parameter — the
    demo's central change is moving the documentation check from arrival to T-72h — but it is
    still structural enough that the tiering engine rates it tier 1, never auto-deployable."""

    model_config = ConfigDict(extra="forbid")

    node_id: str
    at: float


class DecisionEdit(BaseModel):
    """The editable surface of one capability. Nothing outside this is mutable.

    `extra="forbid"` is load-bearing, not tidiness. Pydantic ignores unknown keys by default,
    so a proposal containing `{"nodes": [...]}` would validate as an empty patch and be reported
    as a valid no-op — the node would not be added, but the system would say the change was
    fine. Silently discarding an attempt to reach outside the surface is indistinguishable from
    accepting it, so it is refused by name instead.
    """

    model_config = ConfigDict(extra="forbid")

    node_id: str | None = None
    schedule: list[ScheduleEdit] = Field(default_factory=list)
    weights: dict[str, float] = Field(default_factory=dict)
    thresholds: dict[str, float] = Field(default_factory=dict)
    rules: list[RuleEdit] = Field(default_factory=list)
    confidence_below: float | None = None
    confidence_action: str | None = None
    fallback_on: str | None = None
    fallback_action: str | None = None
    change_note: str | None = None


def _apply(graph: dict, edit: DecisionEdit) -> dict:
    for change in edit.schedule:
        node = next((n for n in graph["nodes"] if n["id"] == change.node_id), None)
        if node is None:
            raise HTTPException(404, f"no node {change.node_id!r}")
        if node["type"] != "event":
            raise HTTPException(
                400, f"{change.node_id!r} is a {node['type']}; only events have a fire time"
            )
        node["at"] = change.at

    if edit.node_id is None:
        return graph

    node = next((n for n in graph["nodes"] if n["id"] == edit.node_id), None)
    if node is None or not node.get("decision"):
        raise HTTPException(404, f"{edit.node_id!r} is not a decision node")
    decision = node["decision"]

    known = {i["signal"] for i in decision["inputs"]}
    unknown = set(edit.weights) - known
    if unknown:
        raise HTTPException(
            400,
            f"{sorted(unknown)} are not inputs to {edit.node_id}. Adding an input changes what "
            f"the decision reads, which is a structural edit, not a parameter one.",
        )
    for entry in decision["inputs"]:
        if entry["signal"] in edit.weights:
            entry["weight"] = round(edit.weights[entry["signal"]], 4)

    unknown_thresholds = set(edit.thresholds) - set(decision["thresholds"])
    if unknown_thresholds:
        raise HTTPException(400, f"unknown thresholds {sorted(unknown_thresholds)}")
    for key, value in edit.thresholds.items():
        decision["thresholds"][key] = round(value, 4)

    by_id = {r["id"]: r for r in decision.get("rules", [])}
    for rule_edit in edit.rules:
        if rule_edit.id not in by_id:
            raise HTTPException(400, f"unknown rule {rule_edit.id!r}")
        by_id[rule_edit.id]["authoritative"] = rule_edit.authoritative

    if edit.confidence_below is not None or edit.confidence_action is not None:
        policy = decision.setdefault("confidence_policy", {"below": 0.6, "action": "route_to_human"})
        if edit.confidence_below is not None:
            policy["below"] = round(edit.confidence_below, 4)
        if edit.confidence_action is not None:
            policy["action"] = edit.confidence_action

    if edit.fallback_on is not None or edit.fallback_action is not None:
        fallback = decision.setdefault("fallback", {"on": "eta_stale", "action": "route_to_human"})
        if edit.fallback_on is not None:
            fallback["on"] = edit.fallback_on
        if edit.fallback_action is not None:
            fallback["action"] = edit.fallback_action

    return graph


def _validate(graph: dict) -> None:
    errors = sorted(_validator().iter_errors(graph), key=lambda e: list(e.path))
    if errors:
        raise HTTPException(
            422,
            {
                "message": "the edit would produce an invalid intent graph",
                "errors": [
                    {"path": ".".join(str(p) for p in e.path), "detail": e.message}
                    for e in errors[:8]
                ],
            },
        )


def _version_summary(graph: dict) -> dict[str, Any]:
    return {
        "intent_version": graph["intent_version"],
        "derived_from": graph.get("derived_from"),
        "created_at": graph["created_at"],
        "author": graph["author"],
        "change_note": graph.get("change_note"),
        "change_tier": graph.get("change_tier"),
        "proposal_source": graph["proposal_source"],
    }


class RawGraph(BaseModel):
    graph: dict[str, Any]


@router.post("/capabilities/{capability_id}/break")
def break_it(
    capability_id: str,
    session: CurrentSession,
    body: Annotated[RawGraph, Body()],
) -> dict:
    """No guardrails: submit any graph and see what the system says about it.

    A prototype that visibly fails when misconfigured is more credible than one that always
    succeeds. Three gates, reported separately because they fail for different reasons:

      1. schema validation  — the shape is wrong
      2. compilation        — an expression does not parse, or names a signal that is not real
      3. behavior tests     — it is valid and runnable, and does the wrong thing

    Nothing is saved. This endpoint cannot write to the session.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = body.graph

    schema_errors = [
        {"path": ".".join(str(p) for p in e.path) or "(root)", "detail": e.message}
        for e in sorted(_validator().iter_errors(graph), key=lambda e: list(e.path))
    ][:12]
    if schema_errors:
        return {
            "stage": "schema",
            "valid": False,
            "schema_errors": schema_errors,
            "message": f"{len(schema_errors)} schema violation(s). Nothing was run.",
        }

    from sim.behavior import evaluate_all, summarise
    from sim.compile import compile_graph
    from sim.dataset import load
    from sim.interpret import run as replay

    try:
        ir = compile_graph(graph)
    except Exception as exc:  # noqa: BLE001 — a parse failure is a UI state, not a crash
        return {
            "stage": "compile",
            "valid": False,
            "schema_errors": [],
            "compile_error": str(exc),
            "message": "The graph is well-shaped but does not compile.",
        }

    try:
        data = load()
        result = replay(ir, data)
        behavior = summarise(evaluate_all(graph, result, data))
    except Exception as exc:  # noqa: BLE001
        return {
            "stage": "replay",
            "valid": False,
            "schema_errors": [],
            "compile_error": str(exc),
            "message": "The graph compiles but could not be replayed.",
        }

    return {
        "stage": "behavior",
        "valid": True,
        "schema_errors": [],
        "behavior_tests": behavior,
        "message": (
            "Valid and runnable. "
            + ("All behavior tests pass." if behavior["all_passed"]
               else f"{behavior['total'] - behavior['passed']} behavior test(s) fail.")
        ),
    }


class InterpretRequest(BaseModel):
    text: str


@router.post("/capabilities/{capability_id}/interpret")
def interpret(
    capability_id: str,
    session: CurrentSession,
    body: Annotated[InterpretRequest, Body()],
) -> dict:
    """Free text → a PROPOSED patch, previewed and requiring explicit approval.

    Nothing is saved here. The proposal is validated against the schema and tiered exactly like
    a hand edit, and approving it means calling /edit with the returned patch — the same route
    a slider uses. A model cannot reach the graph by any other path.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = session.current(capability_id)

    proposal = propose(body.text, graph, calls_used=session.llm_calls)
    if proposal.source == "model":
        session.llm_calls += 1

    response: dict[str, Any] = {
        "capability_id": capability_id,
        "source": proposal.source,
        "matched": proposal.matched,
        "notes": proposal.notes,
        # numerals stripped: a sentence a model wrote must never look like a measurement
        "restatement": strip_numerals(proposal.restatement),
        "restatement_badge": "Estimated",
        "patch": proposal.patch,
        "patch_badge": "Computed" if proposal.patch else None,
        "approved": False,
    }

    if not proposal.patch:
        response["valid"] = False
        response["errors"] = [{"path": "", "detail": "no patch proposed"}]
        return response

    try:
        edit = DecisionEdit.model_validate(proposal.patch)
    except Exception as exc:  # noqa: BLE001
        response["valid"] = False
        response["errors"] = [{"path": "patch", "detail": str(exc)[:400]}]
        return response

    draft = _apply(next_version(graph, change_note=edit.change_note, author="interpret"), edit)
    errors = sorted(_validator().iter_errors(draft), key=lambda e: list(e.path))
    if errors:
        response["valid"] = False
        response["errors"] = [
            {"path": ".".join(str(p) for p in e.path), "detail": e.message} for e in errors[:8]
        ]
        return response

    tier = compute_tier(graph, draft)
    response["valid"] = True
    response["errors"] = []
    response["would_become"] = draft["intent_version"]
    response["tier"] = tier.to_dict()
    response["simulation"] = {
        "available": False,
        "note": "Approving this runs it through the same review, simulate and diff path as a "
                "hand edit. Nothing has been evaluated yet.",
    }
    return response


@router.get("/session")
def get_session(session: CurrentSession) -> dict:
    return {
        "session_id": session.id,
        "expires_at": session.expires_at.isoformat(),
        "edited_capabilities": sorted(session.edits),
        "edits": sum(len(v) for v in session.edits.values()),
    }


@router.post("/session/reset")
def reset_session(session: CurrentSession) -> dict:
    """Back to seed. Nothing else in the process is touched — other visitors are unaffected."""
    discarded = sum(len(v) for v in session.edits.values())
    session.reset()
    return {"reset": True, "discarded_versions": discarded}


@router.get("/capabilities/{capability_id}/versions")
def list_versions(capability_id: str, session: CurrentSession) -> dict:
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    versions = session.versions(capability_id)
    return {
        "capability_id": capability_id,
        "current": versions[-1]["intent_version"],
        "versions": [_version_summary(v) for v in versions],
    }


@router.post("/capabilities/{capability_id}/preview")
def preview_edit(
    capability_id: str,
    session: CurrentSession,
    edit: Annotated[DecisionEdit, Body()],
) -> dict:
    """What this edit would change, and what tier it computes to — without saving it.

    Verification gain has to be visible at the point of edit, so nothing can be saved without
    the reviewer having been shown this first.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    current = session.current(capability_id)
    draft = _apply(next_version(current, change_note=edit.change_note, author="ops.manager@demo"),
                   edit)
    _validate(draft)
    tier = compute_tier(current, draft)
    return {
        "would_become": draft["intent_version"],
        "tier": tier.to_dict(),
        "simulation": {
            "available": False,
            "note": "Behavioral consequences arrive at M7. Until then this preview shows the "
                    "structural change and its tier only, and says so rather than implying the "
                    "change has been evaluated.",
        },
    }


@router.post("/capabilities/{capability_id}/edit")
def apply_edit(
    capability_id: str,
    session: CurrentSession,
    edit: Annotated[DecisionEdit, Body()],
) -> dict:
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    current = session.current(capability_id)
    draft = _apply(next_version(current, change_note=edit.change_note, author="ops.manager@demo"),
                   edit)

    tier = compute_tier(current, draft)
    draft["change_tier"] = tier.tier      # computed, never authored
    _validate(draft)

    if tier.tier == 0 and not tier.reasons:
        raise HTTPException(400, "nothing changed")

    session.append(capability_id, draft)
    return {
        "capability_id": capability_id,
        "intent_version": draft["intent_version"],
        "derived_from": draft["derived_from"],
        "tier": tier.to_dict(),
        "versions": [_version_summary(v) for v in session.versions(capability_id)],
    }
