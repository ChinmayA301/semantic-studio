"""M14.1 gate: the Cedar rendering agrees with the interpreter, checked by the real engine.

`cedarpy` is the Rust Cedar implementation — the one whose evaluator is formally verified in
Lean. It is a dev dependency and is not in the deployed image; replay stays pure Python.

The test that matters is the last section. Rendering policies into Cedar proves nothing on its
own: the text can parse, validate, look entirely reasonable, and still mean something different
from what the interpreter does. So for every authored policy, over generated contexts, Cedar's
allow/deny decision is compared against `sim/expr.py`'s own evaluation of the same check.

This already earned its place. The first draft emitted only `forbid` rules; Cedar denies by
default, so the engine returned Deny for a shipment whose ISF was on file — every context
denied, the invariant inverted. Reading the output would not have caught it, because the text
was correct as far as it went. The fix is the base `permit` documented in `app/policy/cedar.py`.
"""

from __future__ import annotations

import itertools
import json
from pathlib import Path
from typing import Any

import pytest

cedarpy = pytest.importorskip(
    "cedarpy",
    reason="pip install -e '.[dev]' — the Cedar engine is required to check this rendering",
)

from app.policy.cedar import (  # noqa: E402
    CedarUnsupported,
    NAMESPACE,
    _condition,
    context_for,
    graph_to_cedar,
    policy_to_cedar,
)
from sim.expr import identifiers, parse  # noqa: E402
from sim.interpret import evaluate  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
CAPABILITIES = sorted((REPO / "backend" / "seedgen" / "capabilities").glob("*.json"))
GRAPHS = {json.loads(p.read_text())["capability_id"]: json.loads(p.read_text())
          for p in CAPABILITIES}


def _policies_with_checks() -> list[tuple[str, dict, dict]]:
    return [
        (f"{cap.split('.')[-1]}/{policy['id']}", policy, graph)
        for cap, graph in GRAPHS.items()
        for policy in graph["policies"]
        if policy.get("check")
    ]


CHECKED = _policies_with_checks()


# ------------------------------------------------------------------ it is real Cedar

@pytest.mark.parametrize("capability_id", sorted(GRAPHS))
def test_the_rendered_policy_set_parses_in_the_real_engine(capability_id: str) -> None:
    """Not 'looks like Cedar' — is Cedar, according to Cedar."""
    cedarpy.PolicySet.from_str(graph_to_cedar(GRAPHS[capability_id]))


@pytest.mark.parametrize("capability_id", sorted(GRAPHS))
def test_the_rendering_is_stable(capability_id: str) -> None:
    """Level 9 artifacts must regenerate byte-identically or `Verify` means nothing."""
    graph = GRAPHS[capability_id]
    assert graph_to_cedar(graph) == graph_to_cedar(graph)


@pytest.mark.parametrize("capability_id", sorted(GRAPHS))
def test_every_policy_appears_in_the_rendering(capability_id: str) -> None:
    """Including the ones with no `check`. A policy silently absent from the formal artifact
    would read as 'this capability has fewer constraints than it does'."""
    graph = GRAPHS[capability_id]
    rendered = graph_to_cedar(graph)
    for policy in graph["policies"]:
        assert policy["id"] in rendered, policy["id"]


def test_an_unenforceable_policy_says_so_rather_than_vanishing() -> None:
    """p2 on the hero graph has no machine-checkable form. It must render as a comment that
    names itself unenforceable, not as a `forbid` and not as nothing."""
    graph = GRAPHS["cap.freight.exception.documentation_late"]
    p2 = next(p for p in graph["policies"] if p["id"] == "p2")
    assert not p2.get("check"), "precondition: p2 is the policy without a check"

    rendered = policy_to_cedar(p2, "owner")
    assert "NOT MACHINE-CHECKABLE" in rendered
    assert "forbid" not in rendered, "a policy with no check must not become an enforceable rule"
    assert all(line.strip().startswith("//") for line in rendered.splitlines() if line.strip())


def test_the_base_permit_is_present_and_is_why_the_semantics_work() -> None:
    """Cedar denies by default. Without a base permit the set denies everything, which is the
    bug the differential test caught on the first draft."""
    rendered = graph_to_cedar(GRAPHS["cap.freight.exception.documentation_late"])
    assert "permit (principal, action, resource);" in rendered


# ------------------------------------------------------------------ it means the same thing

def _ask(policy_set: str, node_id: str, owner: str, context: dict) -> bool:
    """True when Cedar allows the action at this node under this context."""
    result = cedarpy.is_authorized(
        {
            "principal": f'{NAMESPACE}::Actor::"{owner}"',
            "action": f'{NAMESPACE}::Action::"{node_id}"',
            "resource": f'{NAMESPACE}::Shipment::"S1"',
            "context": context,
        },
        policy_set,
        [],
    )
    return result.decision == cedarpy.Decision.Allow


def _candidate_values(check: str) -> list[dict[str, Any]]:
    """Generate contexts over the identifiers a check reads.

    Values are chosen around the literals each identifier is compared against, so cases land on
    the boundaries where a translation error would show — off-by-one on `<=`, or a flipped sign.

    Generation is **per-identifier and type-respecting**: a signal compared against `true` gets
    booleans, one compared against `3` gets integers. An earlier version drew every identifier
    from one shared pool, which fed `1` into a boolean signal and produced a real disagreement —
    Python evaluates `1 == True` as true, Cedar does not. That divergence is genuine and is
    pinned in `test_python_bool_coercion_is_a_known_divergence`, but it is a statement about
    ill-typed input rather than about the translation, so the differential test below stays
    inside each signal's actual domain.
    """
    ast = parse(check)
    per_signal: dict[str, list[Any]] = {}
    for comparison in _comparisons(ast):
        name = comparison.left.name
        value = getattr(comparison.right, "value", None)
        pool = per_signal.setdefault(name, [])
        if isinstance(value, bool):
            pool += [True, False]
        elif isinstance(value, (int, float)):
            pool += [value - 1, value, value + 1]
        elif isinstance(value, str):
            pool += [value, value + "_other"]

    names = sorted(identifiers(ast))
    pools = [sorted(set(per_signal.get(n, [True, False])), key=repr) for n in names]
    return [dict(zip(names, combo)) for combo in itertools.product(*pools)]


def _comparisons(ast):
    from sim.expr import Comparison, walk
    return [n for n in walk(ast) if isinstance(n, Comparison)]


@pytest.mark.parametrize("where,policy,graph", CHECKED, ids=[w for w, _, _ in CHECKED])
def test_cedar_agrees_with_the_interpreter_on_every_generated_context(
    where: str, policy: dict, graph: dict
) -> None:
    """The claim that makes the rendering worth having.

    For each context: the interpreter treats `check == False` as a violation, and Cedar should
    Deny exactly then. Any disagreement means the formal artifact describes different behaviour
    from the thing that actually runs.
    """
    owner = graph["outcome"]["owner"]
    policy_set = graph_to_cedar(graph)
    node_id = policy["enforced_at"][0]
    check = policy["check"]
    compiled = parse(check)

    cases = _candidate_values(check)
    assert cases, f"{where}: generated no contexts to compare"

    disagreements = []
    for values in cases:
        interpreter_ok = bool(evaluate(compiled, _Ctx(values)))
        cedar_ok = _ask(policy_set, node_id, owner, context_for(check, values))
        if interpreter_ok != cedar_ok:
            disagreements.append(
                f"{values}: interpreter {'holds' if interpreter_ok else 'violates'}, "
                f"cedar {'allows' if cedar_ok else 'denies'}"
            )
    assert not disagreements, f"{where} — Cedar and the interpreter disagree:\n" + "\n".join(
        disagreements[:8]
    )


class _Ctx:
    """Minimal evaluation context: the signal lookup `sim.interpret.evaluate` needs."""

    def __init__(self, values: dict[str, Any]) -> None:
        self._values = values

    def get(self, name: str) -> Any:
        return self._values[name]


# ------------------------------------------------------------------ it refuses to lie

def test_python_bool_coercion_is_a_known_divergence() -> None:
    """Found by the differential test, and worth pinning rather than hiding.

    Python's `1 == True` is true; Cedar is strongly typed and a Long is never a Bool. So a
    boolean signal that somehow arrived holding `1` would satisfy the interpreter's check and be
    denied by Cedar. Nothing in the seed produces that — booleans come from boolean columns —
    so it is not a live bug, but it *is* a real difference between the two evaluators and the
    kind of thing that only shows up when a second implementation reads the same policy.

    Recorded here so that if the interpreter ever gains a type check, this test is the thing
    that should start failing.
    """
    graph = GRAPHS["cap.freight.exception.vessel_delay_eta_slip"]
    policy = next(p for p in graph["policies"] if p.get("check"))
    check = policy["check"]
    assert check == "carrier.eta_confirmed == true", "precondition: a boolean check"

    ill_typed = {"carrier.eta_confirmed": 1}
    assert bool(evaluate(parse(check), _Ctx(ill_typed))) is True, "Python coerces 1 to True"
    assert _ask(
        graph_to_cedar(graph), policy["enforced_at"][0], graph["outcome"]["owner"],
        context_for(check, ill_typed),
    ) is False, "Cedar does not coerce Long to Bool"


def test_a_float_threshold_is_refused_rather_than_misrendered() -> None:
    """Cedar's only numeric primitive is Long. Emitting `context.x <= 0.55` would parse and
    compare wrongly, so the renderer raises instead."""
    with pytest.raises(CedarUnsupported, match="not an integer"):
        _condition(parse("score <= 0.55"))


def test_list_membership_does_not_become_cedars_entity_in() -> None:
    """Cedar's `in` is entity-hierarchy membership. Using it for list membership would
    typecheck and silently mean something else entirely."""
    rendered = _condition(parse("lane in ['a', 'b']"))
    assert ".contains(" in rendered
    assert " in " not in rendered


def test_the_float_refusal_is_reachable_from_a_real_policy_shape() -> None:
    """Guard against the refusal being unreachable in practice — if a policy ever needs a
    decimal threshold, this is the error a maintainer will see."""
    policy = {"id": "p9", "statement": "Score must stay under the cap.",
              "enforced_at": ["n1"], "kind": "internal", "check": "score <= 0.55"}
    with pytest.raises(CedarUnsupported):
        policy_to_cedar(policy, "owner")
