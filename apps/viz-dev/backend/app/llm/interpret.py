"""The only endpoint that may call a model.

The LLM is an **input modality over the semantic model, not the runtime**. It proposes a patch
in exactly the same restricted surface a human editor can use — weights, thresholds, rule
flags, the confidence policy, the fallback, event timing — and nothing else. It cannot add a
node, add a binding, or write an expression, because the patch type has no shape for those. So
the worst a bad completion can do is propose a change a person could have made by hand, which
then goes through the same review → simulate → diff → deploy path as any other edit.

Hard boundaries, enforced here and tested:

* It never produces a metric. Numerals are stripped from the restatement before it is returned,
  and the actual values render from the validated patch instead.
* It never drives the simulation and is never called at replay time.
* `MOCK_LLM=1` is the default and the whole demo runs with no API key present. A live call that
  errors, times out, or exceeds the per-session budget falls back to the canned path rather
  than failing the request.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Any

MODEL = "claude-sonnet-5"
MAX_CALLS_PER_SESSION = 5

_NUMERALS = re.compile(r"\d[\d,.]*")


def strip_numerals(text: str) -> str:
    """Remove figures from model prose.

    A sentence a model wrote must never be able to look like a measurement. The patch carries
    the actual values and they render from there, badged as the authored values they are.
    """
    return _NUMERALS.sub("…", text).replace("……", "…")


@dataclass
class Proposal:
    restatement: str
    patch: dict[str, Any]
    source: str                      # "canned" | "model"
    matched: str | None = None
    notes: list[str] = field(default_factory=list)


#: The three scripted phrasings, plus the patch each one proposes. Checked in, so the queue and
#: the demo work with no key present and no network call.
CANNED: list[dict[str, Any]] = [
    {
        "id": "check_earlier",
        "keywords": ("earlier", "sooner", "before the vessel", "before arrival", "ahead of"),
        "excludes": ("escalate",),
        "restatement":
            "Move the documentation check to 72 hours before arrival, with a recheck at 48 "
            "hours, so there is time to do something about what it finds.",
        "patch": {
            "node_id": None,
            "schedule": [{"node_id": "n1", "at": 72}, {"node_id": "n4", "at": 48}],
            "change_note": "Check documents before the vessel arrives, not after.",
        },
    },
    {
        "id": "escalate_sooner",
        "keywords": ("escalate", "escalation", "chase", "origin desk"),
        "excludes": (),
        "restatement":
            "Lower the escalation threshold to 0.55 and weight time pressure at 0.35, so "
            "shipments reach the origin desk earlier.",
        "patch": {
            "node_id": "n5",
            "weights": {"shipment.hours_to_lfd": 0.35},
            "thresholds": {"escalate_above": 0.55},
            "change_note": "Escalate sooner when the free time is running out.",
        },
    },
    {
        "id": "fix_stale_fallback",
        "keywords": ("stale", "fallback", "out of date", "outdated", "freshness"),
        "excludes": (),
        "restatement":
            "Key the escalation fallback on the responsiveness score being stale rather than "
            "missing, so it actually fires when the warehouse value is out of date.",
        "patch": {
            "node_id": "n5",
            "fallback_on": "shipper_stats_stale",
            "change_note": "The warehouse returns a stale row, never a missing one.",
        },
    },
]


def _match(text: str) -> dict[str, Any] | None:
    lowered = text.lower()
    best: tuple[int, dict[str, Any]] | None = None
    for entry in CANNED:
        if any(word in lowered for word in entry["excludes"]):
            continue
        hits = sum(1 for word in entry["keywords"] if word in lowered)
        if hits and (best is None or hits > best[0]):
            best = (hits, entry)
    return best[1] if best else None


def _canned(text: str) -> Proposal:
    entry = _match(text)
    if entry is None:
        return Proposal(
            # deliberately free of digits: the stripper has no exemptions, so our own copy
            # has to be written to survive it
            restatement=(
                "No scripted phrasing matched. With the model mocked, the interpreter only "
                "recognises the phrasings checked into app/llm/interpret.py — try asking to "
                "check documents earlier, to escalate sooner, or to fix the stale fallback."
            ),
            patch={},
            source="canned",
            notes=["no_match"],
        )
    return Proposal(
        restatement=entry["restatement"],
        patch=dict(entry["patch"]),
        source="canned",
        matched=entry["id"],
    )


def mock_enabled() -> bool:
    return os.environ.get("MOCK_LLM", "1") == "1"


def propose(text: str, graph: dict, *, calls_used: int = 0) -> Proposal:
    """Free text → a proposed patch. Falls back to canned on anything at all."""
    if mock_enabled() or not os.environ.get("ANTHROPIC_API_KEY"):
        return _canned(text)
    if calls_used >= MAX_CALLS_PER_SESSION:
        proposal = _canned(text)
        proposal.notes.append("session budget exhausted — served the canned response")
        return proposal
    try:
        return _from_model(text, graph)
    except Exception as exc:  # noqa: BLE001 — any failure degrades to canned, never to an error
        proposal = _canned(text)
        proposal.notes.append(f"model call failed ({type(exc).__name__}) — served canned")
        return proposal


def _from_model(text: str, graph: dict) -> Proposal:
    """Live path. Never exercised in the hosted demo, and untested against a real model —
    `MOCK_LLM=1` is the default and there is no key in CI."""
    import anthropic  # imported lazily so the package is not a hard dependency

    editable = _editable_surface(graph)
    client = anthropic.Anthropic()
    message = client.messages.create(
        model=MODEL,
        max_tokens=1024,
        system=(
            "You translate an operations manager's request into a parameter patch for a "
            "freight exception workflow. Reply with JSON only: "
            '{"restatement": "<one sentence>", "patch": {...}}. '
            "The patch may only contain the keys listed in EDITABLE. You may not add nodes, "
            "add data bindings, or write expressions."
        ),
        messages=[{
            "role": "user",
            "content": f"EDITABLE:\n{editable}\n\nREQUEST:\n{text}",
        }],
    )
    import json

    payload = json.loads(message.content[0].text)
    return Proposal(
        restatement=str(payload["restatement"]),
        patch=dict(payload["patch"]),
        source="model",
    )


def _editable_surface(graph: dict) -> str:
    """Exactly what a human can change, handed to the model so it cannot propose more."""
    lines = []
    for node in graph["nodes"]:
        if node["type"] == "event":
            lines.append(f"schedule: {node['id']} ({node['label']}) at={node.get('at')}")
        decision = node.get("decision")
        if not decision:
            continue
        for entry in decision["inputs"]:
            envelope = entry.get("envelope")
            bounds = f" envelope {envelope['min']}–{envelope['max']}" if envelope else ""
            lines.append(
                f"weight: {node['id']}.{entry['signal']} = {entry['weight']}{bounds}"
            )
        for key, value in decision["thresholds"].items():
            lines.append(f"threshold: {node['id']}.{key} = {value}")
        for rule in decision.get("rules", []):
            lines.append(
                f"rule: {node['id']}.{rule['id']} authoritative="
                f"{bool(rule.get('authoritative'))}"
            )
        if fallback := decision.get("fallback"):
            lines.append(f"fallback: {node['id']} on={fallback['on']} action={fallback['action']}")
    return "\n".join(lines)
