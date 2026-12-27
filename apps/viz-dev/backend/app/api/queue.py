"""M15-M17 endpoints — the Improvement Queue.

Everything a queue proposal can do, a human editor can already do by hand. Accepting one runs
the *same* `_apply` → tier → validate → append path as a manual edit, so a proposal cannot reach
a part of the graph the sliders cannot, and an accepted proposal is reviewable, diffable and
revertible exactly like any other version. The only difference is `proposal_source: "observed"`
and an `evidence_ref` naming the observation it came from.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.api.edit import CurrentSession, DecisionEdit, _apply, _validate
from app.api.simulate import simulate
from app.diffengine.tiering import compute_tier
from app.overlay import next_version, seed_graphs
from app.provenance import computed
from app.queue.constraints import (
    DESCRIBES_PROPOSAL,
    WRITES_CONSTRAINT,
    min_statement_length,
    build_rejection,
    suppressed_ids,
    suppression_note,
)
from app.queue.propose import derive, load_observations, score

router = APIRouter(prefix="/api", tags=["queue"])


def _proposal(obs: dict, graph: dict, baseline: dict) -> dict[str, Any] | None:
    patch = derive(obs, graph)
    if patch is None:
        return None

    # The patch goes through the same type a human edit does. If a derivation ever produced a
    # key outside the editable surface this raises here rather than silently widening it.
    edit = DecisionEdit.model_validate(patch)
    draft = _apply(next_version(graph, change_note=edit.change_note, author="queue"), edit)
    candidate = simulate(draft)
    tier = compute_tier(graph, draft)

    return {
        "observation": obs,
        "patch": patch,
        "tier": tier.to_dict(),
        "would_become": draft["intent_version"],
        **score(baseline, candidate, graph),
    }


@router.get("/capabilities/{capability_id}/queue")
def improvement_queue(capability_id: str, session: CurrentSession) -> dict:
    """Observations → derived proposals → ranked by simulated effect.

    Ranking is computed on every request rather than stored. A cached rank would be a number
    with no formula behind it, which is the one thing no panel here is allowed to show.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = session.current(capability_id)
    baseline = simulate(graph)
    suppressed = suppressed_ids(graph)

    items, hidden, already_applied = [], [], []
    for obs in load_observations():
        if obs["capability_id"] != capability_id:
            continue
        if obs["id"] in suppressed:
            hidden.append({"observation_id": obs["id"],
                           "note": suppression_note(graph, obs["id"])})
            continue
        proposal = _proposal(obs, graph, baseline)
        if proposal is None:
            # the graph already reflects this observation — it leaves the queue rather than
            # repeating itself, which is what makes the queue shrink as the graph improves
            already_applied.append(obs["id"])
            continue
        items.append(proposal)

    # Recommended first, then by which declared metric decided it — an improvement in the
    # capability's first-declared metric outranks one in its third. Magnitudes are only
    # comparable within the same metric, so they break ties and never cross them.
    declared = graph["outcome"]["success_metrics"]

    def rank(p: dict) -> tuple:
        deciding = p.get("deciding_metric")
        index = declared.index(deciding) if deciding in declared else len(declared)
        return (p["verdict"] != "recommended", index, -p["improvement"])

    items.sort(key=rank)
    by_verdict = {v: [p for p in items if p["verdict"] == v]
                  for v in ("recommended", "not_recommended", "no_measurable_effect")}

    return {
        "capability_id": capability_id,
        "intent_version": graph["intent_version"],
        "basis": baseline["basis"],
        "items": items,
        "suppressed": hidden,
        "already_applied": already_applied,
        "counts": computed(
            {"total": len(items), **{v: len(ps) for v, ps in by_verdict.items()}},
            formula="proposals derived from observations, replayed against the full dataset",
            n=baseline["metrics"]["doc_holds"]["n"] if "doc_holds" in baseline["metrics"] else 0,
            basis=baseline["basis"],
        ),
        "honesty_note": (
            "Every proposal here is recommended. That is worth distrusting: the observations "
            "are hand-authored fixtures, and a fixture set where every inference turns out "
            "correct is a rigged one."
            if items and all(p["verdict"] == "recommended" for p in items) else
            "Proposals the simulator does not support are ranked last and kept visible. The "
            "evidence for them is real; the inference from it is what replay refutes."
        ),
        "grounding": (
            "Observations are hand-authored fixtures in seed/observations.json. Nothing watches "
            "a real system. What this demonstrates is the mechanism — evidence grounds a "
            "proposal, simulation ranks it, rejection suppresses it — not that real overrides "
            "would produce good proposals."
        ),
    }


class Acceptance(BaseModel):
    model_config = ConfigDict(extra="forbid")
    observation_id: str = Field(pattern=r"^obs_[0-9]{3}$")


class Rejection(BaseModel):
    """`extra="forbid"` for the same reason `DecisionEdit` has it: a rejection that quietly
    ignored an unknown key would be indistinguishable from one that honoured it."""

    model_config = ConfigDict(extra="forbid")
    observation_id: str = Field(pattern=r"^obs_[0-9]{3}$")
    reason_category: str
    reason: str = Field(min_length=1, max_length=400)


def _observation(observation_id: str, capability_id: str) -> dict:
    obs = next((o for o in load_observations()
                if o["id"] == observation_id and o["capability_id"] == capability_id), None)
    if obs is None:
        raise HTTPException(404, f"no observation {observation_id!r} for this capability")
    return obs


@router.post("/capabilities/{capability_id}/queue/accept")
def accept(
    capability_id: str, session: CurrentSession, body: Annotated[Acceptance, Body()]
) -> dict:
    """Accepting writes a normal version — same validation, same tiering, same review path."""
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    graph = session.current(capability_id)
    obs = _observation(body.observation_id, capability_id)
    if obs["id"] in suppressed_ids(graph):
        raise HTTPException(409, f"{obs['id']} was rejected against this version")

    patch = derive(obs, graph)
    if patch is None:
        raise HTTPException(409, f"{obs['id']} is already reflected in the current graph")

    edit = DecisionEdit.model_validate(patch)
    draft = _apply(next_version(graph, change_note=edit.change_note, author="queue"), edit)
    # the two fields that distinguish an observed change from a hand-authored one; the schema
    # reserved them from M1 so this is an extension, not a migration
    draft["proposal_source"] = "observed"
    draft["evidence_ref"] = obs["id"]

    tier = compute_tier(graph, draft)
    draft["change_tier"] = tier.tier
    _validate(draft)
    session.append(capability_id, draft)

    return {
        "capability_id": capability_id,
        "intent_version": draft["intent_version"],
        "evidence_ref": obs["id"],
        "proposal_source": "observed",
        "tier": tier.to_dict(),
    }


@router.post("/capabilities/{capability_id}/queue/reject")
def reject(
    capability_id: str, session: CurrentSession, body: Annotated[Rejection, Body()]
) -> dict:
    """M17 — rejecting suppresses the observation, and may author a policy.

    Whether it does is decided by the reason category, not by the caller: a reason that
    describes the world becomes a constraint, a reason that describes the proposal does not.
    """
    if capability_id not in seed_graphs():
        raise HTTPException(404, f"no capability {capability_id!r}")
    if body.reason_category not in WRITES_CONSTRAINT | DESCRIBES_PROPOSAL:
        raise HTTPException(
            422,
            f"unknown reason_category {body.reason_category!r} — expected one of "
            f"{sorted(WRITES_CONSTRAINT | DESCRIBES_PROPOSAL)}",
        )

    graph = session.current(capability_id)
    obs = _observation(body.observation_id, capability_id)
    if obs["id"] in suppressed_ids(graph):
        raise HTTPException(409, f"{obs['id']} was already rejected against this version")

    # A reason in a constraint-writing category becomes a policy statement, so it has to clear
    # the policy schema's floor. Checked here so the caller is told what is wrong with their
    # reason, rather than receiving a schema error about a `policies[]` entry they never wrote.
    floor = min_statement_length()
    if body.reason_category in WRITES_CONSTRAINT and len(body.reason.strip()) < floor:
        raise HTTPException(
            422,
            f"a {body.reason_category} rejection becomes a policy, so the reason has to read as "
            f"a constraint — at least {floor} characters, not {len(body.reason.strip())}",
        )

    entry, policy = build_rejection(graph, obs, body.reason_category, body.reason)
    draft = next_version(graph, change_note=f"Rejected {obs['id']}: {body.reason_category}",
                         author="ops.manager@demo")
    draft["rejected_proposals"] = [*graph.get("rejected_proposals", []), entry]
    if policy:
        draft["policies"] = [*graph["policies"], policy]

    tier = compute_tier(graph, draft)
    draft["change_tier"] = tier.tier
    _validate(draft)
    session.append(capability_id, draft)

    return {
        "capability_id": capability_id,
        "intent_version": draft["intent_version"],
        "rejected": entry,
        "constraint_written": policy,
        "tier": tier.to_dict(),
        "note": (
            f"Wrote policy {policy['id']}. It is now part of the specification: the diff engine "
            f"reports conflicts against it and changing it is at least tier 2."
            if policy else
            f"No constraint written — {body.reason_category} describes this proposal, not the "
            f"world. The observation is suppressed and nothing was added to the graph."
        ),
    }
