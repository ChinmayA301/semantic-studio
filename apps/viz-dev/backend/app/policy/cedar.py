"""M14.1 — intent-graph policies rendered as Cedar.

A policy in this build is an operational invariant: *the CBP entry is never filed before the ISF
is on file*. It has a human statement, a set of nodes it is enforced at, and an optional
machine-checkable `check`. The interpreter evaluates the check and records a violation when it
does not hold.

That is a policy language, invented here, with semantics defined by one Python function. Cedar
is the same shape of thing with formally verified semantics — AWS's authorization language, whose
evaluator is proved correct in Lean. Rendering into Cedar is what lets someone else's verified
engine read our policies.

**What is claimed, and checked by the real engine.** `tests/test_cedar.py` installs `cedarpy`
(the Rust Cedar engine) as a dev dependency and asserts three things: the emitted policy set
parses, it validates against a generated Cedar schema, and — the one that matters — for every
authored policy, over generated contexts, Cedar's allow/deny decision agrees with the
interpreter's own evaluator on every case. A translation nobody differential-tested would be
decoration.

**What is NOT claimed.** The interpreter does not call Cedar. Replay still evaluates the check
through `sim/expr.py`, because introducing a Rust extension into the deterministic replay path
would trade the thing this build is actually about — reproducibility — for a formalism it does
not yet need. Cedar is the *formalization path*: evidence that these policies are expressible in
a language with real semantics, and the migration route if enforcement ever needs to be
verifiable rather than merely deterministic. `cedarpy` is a dev/test dependency and is not in the
deployed image.

**The mapping.** Cedar authorization is `(principal, action, resource, context)`. An operational
invariant is not obviously an authorization question, so the correspondence is stated explicitly:

    principal  the actor executing the step        VOS::Actor::"<owner>"
    action     the node the policy is enforced at  VOS::Action::"<node id>"
    resource   the thing being acted on            VOS::Shipment::"<shipment id>"
    context    the signals the check reads         { docs: { isf_received: true }, ... }

An invariant that must hold becomes a `forbid` when it does not:

    // p1 (regulatory) — The CBP entry is never filed before the ISF is on file.
    forbid (principal, action == VOS::Action::"n8", resource)
    when { !(context.docs.isf_received == true) };

`forbid` rather than `permit` is deliberate and load-bearing. Cedar denies by default, so a
policy set of `permit` rules would make every un-modelled action forbidden — which would be a
faithful authorization model but an unfaithful *operational* one, where the absence of a policy
means "nothing to say", not "prohibited". Rendering invariants as explicit prohibitions keeps
"no policy" meaning "no constraint".

That requires one thing the first draft of this module omitted: an explicit base `permit`. Cedar
denies by default, so a policy set containing only `forbid` rules denies *everything* — the
differential test caught this immediately, with the engine returning `Deny` for a shipment whose
ISF was on file. The emitted set therefore opens with a base `permit`, and Cedar's
forbid-overrides-permit precedence then gives exactly the semantics the interpreter has: allowed
unless a specific invariant is violated. This is the kind of error that reading the output would
not have surfaced — the text looked correct.
"""

from __future__ import annotations

from typing import Any

from sim.expr import BoolOp, Comparison, Expr, ListLiteral, Literal, Not, parse

NAMESPACE = "VOS"


class CedarUnsupported(ValueError):
    """A construct with no faithful Cedar rendering.

    Raised rather than approximated. Emitting Cedar that *looks* right but compares a decimal
    as though it were an integer would produce a formal artifact that lies, which is worse than
    having no formal artifact.
    """


def _literal(value: Any) -> str:
    if isinstance(value, bool):          # before int — bool is an int subclass
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        # Cedar's only numeric primitive is Long. Decimals exist via an extension whose
        # comparisons are method calls (`decimal("1.5").lessThan(...)`) rather than operators,
        # so the uniform operator mapping below would silently misrender them.
        raise CedarUnsupported(
            f"the literal {value} is not an integer, and Cedar's Long type cannot hold it. "
            f"Cedar's decimal extension uses method-call comparisons, which this renderer does "
            f"not emit — so this policy is reported as unrenderable rather than approximated."
        )
    if isinstance(value, str):
        return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'
    raise CedarUnsupported(f"no Cedar literal for {value!r}")


def _condition(node: Expr) -> str:
    """Render one expression as a Cedar condition over `context`."""
    if isinstance(node, Comparison):
        path = f"context.{node.left.name}"
        if node.op == "in":
            assert isinstance(node.right, ListLiteral)
            # Cedar's `in` is entity-hierarchy membership, NOT list membership. Using it here
            # would typecheck and mean something entirely different, so list membership goes
            # through `.contains()` instead.
            items = ", ".join(_literal(v) for v in node.right.items)
            return f"[{items}].contains({path})"
        assert isinstance(node.right, Literal)
        return f"{path} {node.op} {_literal(node.right.value)}"
    if isinstance(node, Not):
        return f"!({_condition(node.operand)})"
    if isinstance(node, BoolOp):
        glue = " && " if node.op == "and" else " || "
        return "(" + glue.join(_condition(operand) for operand in node.operands) + ")"
    raise CedarUnsupported(f"no Cedar rendering for {node!r}")


def policy_to_cedar(policy: dict, owner: str) -> str:
    """One intent-graph policy → one Cedar `forbid` per node it is enforced at."""
    check = policy.get("check")
    statement = policy["statement"].replace("\n", " ").strip()
    kind = policy.get("kind", "internal")

    if not check:
        # A policy with no machine-checkable form is a sentence, and Cedar has no way to
        # represent a sentence. Emitting a vacuous `forbid ... when { true }` would be a
        # policy that denies everything; emitting nothing silently would hide it. So it is
        # rendered as a comment that names itself as unenforceable.
        return (
            f"// {policy['id']} ({kind}) — NOT MACHINE-CHECKABLE, no Cedar equivalent\n"
            f"//   {statement}\n"
            f"//   enforced_at: {', '.join(policy['enforced_at'])} — checked by review, "
            f"not by the interpreter and not by Cedar."
        )

    condition = _condition(parse(check))
    blocks = [f"// {policy['id']} ({kind}) — {statement}"]
    for node_id in policy["enforced_at"]:
        blocks.append(
            f"forbid (\n"
            f"  principal == {NAMESPACE}::Actor::\"{owner}\",\n"
            f"  action == {NAMESPACE}::Action::\"{node_id}\",\n"
            f"  resource\n"
            f")\nwhen {{ !({condition}) }};"
        )
    return "\n".join(blocks)


def graph_to_cedar(graph: dict) -> str:
    """Every policy in a capability graph, as one Cedar policy set."""
    owner = graph["outcome"]["owner"]
    header = [
        f"// Cedar rendering of {graph['capability_id']} v{graph['intent_version']}",
        "//",
        "// Generated from the intent graph. Read-only, like every artifact at Level 9 — there",
        "// is no path by which editing this text changes the graph.",
        "//",
        "// NOT ENFORCED AT RUNTIME. The interpreter evaluates these checks itself; this is the",
        "// formalization path, differential-tested against the real Cedar engine in",
        "// tests/test_cedar.py. See app/policy/cedar.py for the principal/action/resource",
        "// correspondence and why invariants render as `forbid`.",
        "",
        "// Base permit. Cedar denies by default, so without this a set of `forbid` rules would",
        "// deny every action — including the ones no policy says anything about. An operational",
        "// invariant means 'not allowed when violated', not 'allowed only when named', and",
        "// forbid-overrides-permit gives that once the default is open.",
        "permit (principal, action, resource);",
        "",
    ]
    body = [policy_to_cedar(policy, owner) for policy in graph["policies"]]
    return "\n".join(header) + "\n" + "\n\n".join(body) + "\n"


def context_for(check: str, values: dict[str, Any]) -> dict[str, Any]:
    """Build the nested Cedar context record a rendered check reads.

    `docs.isf_received` becomes `{"docs": {"isf_received": ...}}`, because Cedar addresses
    nested records by path where this grammar uses a dotted identifier.
    """
    context: dict[str, Any] = {}
    for name, value in values.items():
        cursor = context
        parts = name.split(".")
        for part in parts[:-1]:
            cursor = cursor.setdefault(part, {})
        cursor[parts[-1]] = value
    return context
