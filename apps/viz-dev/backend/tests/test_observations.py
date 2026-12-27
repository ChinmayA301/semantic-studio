"""M15 gate: the observation layer, and privacy enforced by absence.

`LIMITATIONS.md` used to promise this as an intention — "an observation schema with no field
capable of holding a name, a message body, a quote or a channel reference — absence rather than
policy, and a test asserting it". This is that test.

The property is checked *mechanically against the schema*, not by reading it. A reviewer eyeing
the field list would catch `operator_name`; nobody catches an unconstrained `"type": "string"`
that a future ingester quietly starts putting message bodies in. So the assertion is structural:
every string-typed property in the observation schema is an enum or carries a pattern, and
`additionalProperties` is false at every level. A field capable of holding prose cannot be added
without this failing.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Iterator

import jsonschema
import pytest

REPO = Path(__file__).resolve().parents[2]
SCHEMA = json.loads((REPO / "schema" / "observation.schema.json").read_text())
FIXTURES = json.loads((REPO / "seed" / "observations.json").read_text())
OBSERVATIONS = FIXTURES["observations"]

#: Words that would name a person, a message, or a place a message came from. Checked against
#: property names as a second, cruder net beneath the structural check below.
FORBIDDEN_NAMES = (
    "name", "author", "operator", "user", "who", "email", "message", "body", "text",
    "quote", "comment", "note", "channel", "url", "link", "thread", "slack", "github",
)


def _objects(node: Any) -> Iterator[dict]:
    """Every subschema that declares object properties, anywhere in the document."""
    if isinstance(node, dict):
        if node.get("type") == "object" or "properties" in node:
            yield node
        for value in node.values():
            yield from _objects(value)
    elif isinstance(node, list):
        for item in node:
            yield from _objects(item)


def _string_properties() -> list[tuple[str, dict]]:
    found = []
    for obj in _objects(SCHEMA):
        for name, spec in (obj.get("properties") or {}).items():
            types = spec.get("type")
            types = [types] if isinstance(types, str) else (types or [])
            if "string" in types or "enum" in spec:
                found.append((name, spec))
            if spec.get("type") == "array":
                items = spec.get("items", {})
                if items.get("type") == "string":
                    found.append((f"{name}[]", items))
    return found


# ------------------------------------------------------------------ privacy by absence

def test_the_schema_has_string_fields_to_check() -> None:
    """A structural assertion over an empty list passes while proving nothing."""
    assert len(_string_properties()) >= 5


@pytest.mark.parametrize("name,spec", _string_properties(), ids=lambda x: x if isinstance(x, str) else "")
def test_every_string_field_is_constrained(name: str, spec: dict) -> None:
    """No unbounded string anywhere. An enum or a pattern, or it does not belong in this schema.

    This is the whole privacy guarantee. A `"type": "string"` with no pattern is a field that can
    hold a shipper's name or the body of an email, and no amount of documentation prevents that.
    """
    constrained = "enum" in spec or "pattern" in spec or spec.get("format") in ("date", "date-time")
    assert constrained, (
        f"{name!r} is an unconstrained string. Give it an enum or a pattern — an observation "
        f"must not have anywhere to put prose."
    )


@pytest.mark.parametrize("name,_spec", _string_properties(), ids=lambda x: x if isinstance(x, str) else "")
def test_no_field_is_named_after_a_person_or_a_message(name: str, _spec: dict) -> None:
    for word in FORBIDDEN_NAMES:
        assert word not in name.lower(), f"{name!r} looks like it holds {word}"


def test_additional_properties_is_closed_everywhere() -> None:
    """An open object undoes every constraint above — anything at all could be attached."""
    for obj in _objects(SCHEMA):
        if "properties" in obj:
            assert obj.get("additionalProperties") is False, (
                f"an object with properties {sorted(obj['properties'])} is open"
            )


def test_the_privacy_check_would_catch_a_prose_field() -> None:
    """Prove the structural assertion fires. A guard that cannot fail is decoration."""
    with pytest.raises(AssertionError, match="unconstrained string"):
        test_every_string_field_is_constrained("operator_note", {"type": "string"})


# ------------------------------------------------------------------ the fixtures

def test_the_fixture_set_validates() -> None:
    jsonschema.validate(FIXTURES, SCHEMA)


def test_the_basis_says_these_are_fixtures() -> None:
    """Nothing watches a real system, and the file has to say so in a field rather than a
    comment — a comment does not survive being read by a program."""
    assert FIXTURES["basis"] == "hand_authored_fixture"


def test_observation_ids_are_unique() -> None:
    ids = [o["id"] for o in OBSERVATIONS]
    assert len(ids) == len(set(ids))


@pytest.mark.parametrize("obs", OBSERVATIONS, ids=[o["id"] for o in OBSERVATIONS])
def test_every_observation_points_at_a_real_node(obs: dict) -> None:
    """An observation about a node that does not exist would silently produce no proposal."""
    from app.overlay import seed_graphs

    graph = seed_graphs()[obs["capability_id"]]
    assert obs["node_id"] in {n["id"] for n in graph["nodes"]}


@pytest.mark.parametrize("obs", OBSERVATIONS, ids=[o["id"] for o in OBSERVATIONS])
def test_sample_shipments_exist_in_the_dataset(obs: dict) -> None:
    """Evidence a reader cannot open is not evidence."""
    from sim.dataset import load

    known = set(load().column("shipment_id"))
    for shipment_id in obs["sample_shipment_ids"]:
        assert shipment_id in known, f"{obs['id']} cites unknown shipment {shipment_id}"


def test_the_shipment_pattern_accepts_the_real_alphabet() -> None:
    """The port-code segment must accept Turkish uppercase. A plain [A-Z] class silently
    rejects İZM and with it 375 of the 2,000 seeded shipments."""
    from sim.dataset import load

    pattern = SCHEMA["$defs"]["observation"]["properties"]["sample_shipment_ids"]["items"]["pattern"]
    rejected = [s for s in load().column("shipment_id") if not re.fullmatch(pattern, s)]
    assert not rejected, f"the pattern rejects {len(rejected)} real shipment ids, e.g. {rejected[:3]}"


@pytest.mark.parametrize("obs", OBSERVATIONS, ids=[o["id"] for o in OBSERVATIONS])
def test_the_window_is_consistent(obs: dict) -> None:
    from datetime import date

    first, last = date.fromisoformat(obs["first_seen"]), date.fromisoformat(obs["last_seen"])
    assert first <= last, f"{obs['id']} was first seen after it was last seen"
    assert (last - first).days <= obs["window_days"], (
        f"{obs['id']} spans more days than its declared window"
    )
