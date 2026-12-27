"""M17 — a rejection is information, so it writes something down.

The usual fate of a declined suggestion is that it disappears and comes back next week. That is
not a UI annoyance, it is a lost fact: *someone who knew something the system did not* looked at
a proposal and said no. The reason they gave is the most valuable thing the queue ever produces,
because unlike an observation it cannot be derived from data.

So rejecting a proposal does two things, and the split is decided by the reason category — the
schema fixes this, it is not a choice made here:

**Contractual, regulatory, capacity** — the rejection describes a constraint of the world that
the graph did not know about. It writes a real `policies[]` entry, which means the constraint is
now first-class: the diff engine reports conflicts against it, tiering treats touching it as at
least tier 2, and the next proposal that would violate it is suppressed with a reference to the
policy that forbids it. A "no" becomes part of the specification.

**Already tried, wrong grounding** — the rejection says something about *this proposal*, not about
the world. `constraint_written` is null (the schema requires it), the observation is suppressed,
and nothing is added to the graph. Writing a policy here would be the failure mode this whole
mechanism risks: a system that accumulates fake rules every time somebody says "not now" until
the specification is mostly noise.

Suppression is per-observation and append-only, held in the session overlay alongside versions.
Nothing here is global; another visitor's rejections are invisible.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

#: Rejection reasons that describe the world, and therefore author a policy. The complement
#: describes the proposal, and authors nothing. Kept as data because the split is a rule about
#: meaning, and burying it in an `if` invites someone to add a category on the wrong side.
WRITES_CONSTRAINT = {"contractual", "regulatory", "capacity"}
DESCRIBES_PROPOSAL = {"already_tried", "wrong_grounding"}

#: Which policy `kind` each constraint-writing category becomes. `capacity` is internal because
#: a staffing limit is a fact about this company, not an obligation imposed on it.
POLICY_KIND = {"contractual": "commercial", "regulatory": "regulatory", "capacity": "internal"}


def min_statement_length() -> int:
    """The graph schema's floor on `policy.statement`, read rather than duplicated.

    A rejection whose reason becomes a policy has to satisfy the policy schema. Discovering that
    only at `_validate` produces a 422 about a `policies[]` entry the caller never mentioned —
    technically correct and useless to act on. Reading the constraint from the schema means the
    endpoint can refuse early and say what it actually wants.
    """
    import json
    from pathlib import Path

    schema = json.loads(
        (Path(__file__).resolve().parents[3] / "schema" / "intent-graph.schema.json").read_text()
    )
    return int(schema["$defs"]["policy"]["properties"]["statement"]["minLength"])


def next_policy_id(graph: dict) -> str:
    used = {int(p["id"][1:]) for p in graph["policies"] if p["id"][1:].isdigit()}
    return f"p{max(used) + 1 if used else 1}"


def build_rejection(
    graph: dict, observation: dict, reason_category: str, reason: str
) -> tuple[dict, dict | None]:
    """Return the `rejected_proposals` entry, and the `policies[]` entry it authors (or None).

    The policy's `enforced_at` is the node the observation was about. That is the honest scope:
    the human said no to changing *this* decision, and inferring a company-wide rule from one
    rejection would be claiming more than they said.
    """
    if reason_category not in WRITES_CONSTRAINT | DESCRIBES_PROPOSAL:
        raise ValueError(f"unknown reason category {reason_category!r}")

    policy: dict[str, Any] | None = None
    if reason_category in WRITES_CONSTRAINT:
        policy = {
            "id": next_policy_id(graph),
            "statement": reason.strip(),
            "enforced_at": [observation["node_id"]],
            "kind": POLICY_KIND[reason_category],
            # No `check`. The reason is a sentence a person wrote, and inventing a
            # machine-checkable form for it would be putting words in their mouth — the diff
            # engine reports it as an unenforceable constraint, which is what it is.
        }

    entry = {
        "observation_id": observation["id"],
        "rejected_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "reason_category": reason_category,
        "reason": reason.strip(),
        "constraint_written": policy["id"] if policy else None,
    }
    return entry, policy


def suppressed_ids(graph: dict) -> set[str]:
    """Observations already rejected against this version — the queue must not re-propose them."""
    return {entry["observation_id"] for entry in graph.get("rejected_proposals", [])}


def suppression_note(graph: dict, observation_id: str) -> str | None:
    """Why an observation is absent from the queue, in the words of whoever rejected it."""
    for entry in graph.get("rejected_proposals", []):
        if entry["observation_id"] == observation_id:
            if entry["constraint_written"]:
                return (
                    f"rejected as {entry['reason_category']} — wrote policy "
                    f"{entry['constraint_written']}: {entry['reason']}"
                )
            return f"rejected as {entry['reason_category']}: {entry['reason']}"
    return None
