"""Level 9 — the generated artifacts.

Three panes, and the distinction between them is the entire point of the reveal:

* **Workflow IR** — `Executed`. Not a sample. The interpreter ran exactly this text, and the
  Verify button re-runs the simulation from whatever is on screen to prove it.
* **Service scaffold** — `Mock`. Deterministically templated. Never executed.
* **Query layer** — `Mock`. Deterministically templated against the semantic bindings.

Two design constraints from the README are load-bearing here, and both are enforced rather than
promised:

**No round-tripping, ever.** These artifacts are read-only and there is no endpoint that accepts
an edited scaffold. Round-trip divergence is the single failure that killed model-driven code
generation, and the defence is to never offer the edit.

**Composable generation, not a black box.** Every emitted block is generated from one named
graph element and carries a comment saying which. A reader can put the pane beside the canvas
and check it line by line; nothing comes out of a monolithic step whose output cannot be
attributed.
"""

from __future__ import annotations

import textwrap
from typing import Any

from sim.expr import BoolOp, Comparison, Expr, ListLiteral, Not, parse

BANNER = (
    "Generated from intent v{version} · not the source of truth · "
    "regenerated on every deploy"
)


def _pyname(value: str) -> str:
    return value.replace(".", "_").replace("-", "_")


def _as_python(source: str, locals_: set[str]) -> str:
    """Render an intent expression as Python.

    The scaffold is never executed, but emitting `if docs.isf_received == false:` would be
    neither valid Python nor checkable against the canvas. Reusing the one parser means the
    rendering cannot drift from the grammar the interpreter actually evaluates.
    """
    def render(node: Expr) -> str:
        if isinstance(node, BoolOp):
            joiner = f" {node.op} "
            return "(" + joiner.join(render(o) for o in node.operands) + ")"
        if isinstance(node, Not):
            return f"not {render(node.operand)}"
        if isinstance(node, Comparison):
            name = node.left.name
            left = name if name in locals_ else f"signals.{_pyname(name)}"
            if isinstance(node.right, ListLiteral):
                return f"{left} in {list(node.right.items)!r}"
            return f"{left} {node.op} {node.right.value!r}"
        raise TypeError(type(node).__name__)

    return render(parse(source))


def service_scaffold(graph: dict) -> str:
    """A FastAPI service shaped like the graph. Templated, never run."""
    version = graph["intent_version"]
    lines: list[str] = [
        f'"""{graph["name"]} — generated service scaffold.',
        "",
        f"{BANNER.format(version=version)}.",
        "",
        "MOCK. This file is never executed and nothing imports it. It exists so the shape of the",
        "implementation is visible; the artifact that actually runs is the Workflow IR.",
        '"""',
        "",
        "from fastapi import APIRouter",
        "from pydantic import BaseModel",
        "",
        "",
        "def normalise(value: float | bool | None) -> float:",
        '    """Scaling declared per signal in schema/signals.json. Stub."""',
        "    return float(value or 0.0)",
        "",
        f'router = APIRouter(prefix="/{_pyname(graph["capability_id"].split(".")[-1])}")',
        "",
        "",
        "class Signals(BaseModel):",
        '    """Every signal this capability reads, from its data_bindings."""',
        "",
    ]

    for binding in graph["data_bindings"]:
        source = binding["source"]
        lines.append(
            f"    {_pyname(binding['logical'])}: float | str | bool | None = None"
            f"  # {source['entity']}.{source['field']}"
            f" · SLA {binding['freshness_sla_hours']:g}h"
        )

    trigger = graph["triggers"][0]
    lines += [
        "",
        "",
        f"# trigger {trigger['id']} — {trigger['type']} on {trigger['signal']}",
        f'@router.post("/evaluate")',
        "def evaluate(signals: Signals) -> dict:",
    ]
    if trigger.get("condition"):
        lines.append(f"    # fires only when: {trigger['condition']}")
    lines += [
        "    state: dict = {}",
    ]
    for node in graph["nodes"]:
        if node["type"] == "decision":
            lines.append(
                f"    state[{node['decision']['output']!r}] = "
                f"{_pyname(node['id'])}_{_pyname(node['decision']['output'])}(signals)"
            )
    lines += ["    return state", "", ""]

    for node in graph["nodes"]:
        decision = node.get("decision")
        if decision:
            lines += _decision_function(node, decision)
        elif node["type"] in ("action", "human_task"):
            lines += _action_stub(node)

    return "\n".join(lines) + "\n"


def _decision_function(node: dict, decision: dict) -> list[str]:
    total = sum(i["weight"] for i in decision["inputs"]) or 1.0
    name = f"{_pyname(node['id'])}_{_pyname(decision['output'])}"
    threshold_key = decision["primary_threshold"]
    threshold = decision["thresholds"][threshold_key]

    locals_ = {decision["output"]}
    body = [
        f"# node {node['id']} · {node['label']}",
        f"def {name}(signals: Signals) -> bool:",
        f'    """{decision["goal"]}"""',
    ]
    for rule in decision.get("rules", []):
        guard = _as_python(rule["if"], locals_)
        if rule.get("authoritative"):
            value = rule["then"].split("= ", 1)[1]
            body += [
                f"    # {rule['id']} · authoritative — short-circuits the score",
                f"    if {guard}:",
                f"        return {value.title() if value in ('true', 'false') else value}",
            ]
        else:
            body += [
                f"    # {rule['id']} · advisory, folded into the score by the interpreter",
                f"    #   if {guard}: {rule['then']}",
            ]
    body.append("    score = (")
    for index, entry in enumerate(decision["inputs"]):
        share = round(entry["weight"] / total, 4)
        term = f"normalise(signals.{_pyname(entry['signal'])})"
        if entry.get("direction") == "higher_decreases":
            term = f"(1 - {term})"
        # operator leads the continuation line so the trailing comment cannot swallow it
        prefix = "        " if index == 0 else "        + "
        body.append(f"{prefix}{term} * {share}  # weight {entry['weight']}")
    body += [
        "    )",
        f"    return score >= {threshold}  # {threshold_key}",
        "",
        "",
    ]
    return body


def _action_stub(node: dict) -> list[str]:
    exposure = node.get("exposure", "internal")
    return [
        f"# node {node['id']} · {node['label']} · exposure: {exposure}",
        f"def {_pyname(node['id'])}_{_pyname(node['label'].lower().replace(' ', '_'))}() -> None:",
        f'    """MOCK. {node.get("system") or node.get("role")} is not integrated."""',
        "    raise NotImplementedError",
        "",
        "",
    ]


def query_layer(graph: dict) -> str:
    """SQL against the semantic layer, one statement per binding."""
    version = graph["intent_version"]
    lines = [
        f"-- {graph['name']} — generated query layer",
        f"-- {BANNER.format(version=version)}.",
        "--",
        "-- MOCK. Never executed. Each statement resolves one data_binding through the semantic",
        "-- layer; the physical location in the comment is illustrative and is what would differ",
        "-- between two forwarders running the same capability graph.",
        "",
    ]
    for binding in graph["data_bindings"]:
        source = binding["source"]
        lines += [
            f"-- {binding['logical']} · on breach: {binding.get('on_breach', 'warn')}",
            f"-- physical hint: {binding.get('physical_hint') or 'not stated'}",
            "SELECT",
            f"    {source['field']} AS {_pyname(binding['logical'])},",
            "    valid_from,",
            "    recorded_at,",
            f"    (NOW() - recorded_at) > INTERVAL '{binding['freshness_sla_hours']:g} hours'"
            f" AS is_stale",
            f"FROM semantic.{source['entity']}",
            "WHERE shipment_id = :shipment_id;",
            "",
        ]
    return "\n".join(lines)


def panes(graph: dict, ir_yaml: str) -> list[dict[str, Any]]:
    version = graph["intent_version"]
    return [
        {
            "id": "workflow_ir",
            "title": "Workflow IR",
            "language": "yaml",
            "badge": "Executed",
            "verifiable": True,
            "body": ir_yaml,
            "note": "The interpreter ran this text. Not a sample — press Verify.",
        },
        {
            "id": "service_scaffold",
            "title": "Service scaffold",
            "language": "python",
            "badge": "Mock",
            "verifiable": False,
            "body": service_scaffold(graph),
            "note": "Deterministically templated from the graph. Never executed, never imported.",
        },
        {
            "id": "query_layer",
            "title": "Query layer",
            "language": "sql",
            "badge": "Mock",
            "verifiable": False,
            "body": query_layer(graph),
            "note": "Deterministically templated from the data bindings. Never executed.",
        },
        {
            "id": "formal_rendering",
            "title": "Formal rendering — FEEL + Cedar",
            "language": "text",
            "badge": "Mock",
            "verifiable": False,
            "body": formal_rendering(graph),
            # `Mock` rather than `Executed`, and the note has to be blunt about it: the
            # interpreter evaluates these conditions through sim/expr.py, not through a DMN or
            # Cedar engine. What is checked is the correspondence, in tests, not this text.
            "note": (
                "The same logic in two standard notations. Not executed — the interpreter runs "
                "its own evaluator. The Cedar half is differential-tested against the real "
                "engine; the FEEL half is proved lossless but has no engine to check it."
            ),
        },
    ], BANNER.format(version=version)


def formal_rendering(graph: dict) -> str:
    """M13.3 + M14.1 — the graph's conditions in DMN FEEL, and its policies in Cedar.

    Both halves exist to answer the same objection: that the expression and policy notations
    here are invented, so their meaning is whatever this codebase happens to do. Rendering into
    two standards with published semantics gives a reader something to check against.
    """
    from app.policy.cedar import CedarUnsupported, graph_to_cedar
    from sim.expr import parse
    from sim.feel import to_feel

    lines = [
        "# ── DMN FEEL ─────────────────────────────────────────────────────────────────",
        "#",
        "# Every condition in this capability, in the expression language of the OMG's DMN",
        "# standard. The mapping is lossless: reading this back yields the identical AST",
        "# (tests/test_feel.py). Three concrete-syntax differences from the canvas notation —",
        "# `=` not `==`, double-quoted strings, and `not(x)` as a function — are documented in",
        "# sim/feel.py.",
        "",
    ]

    for node in graph["nodes"]:
        if condition := node.get("trigger", {}).get("condition"):
            lines.append(f"trigger {node['id']:<7} {to_feel(parse(condition))}")
        for rule in node.get("decision", {}).get("rules", []):
            if rule.get("if"):
                # rule ids are scoped to their node, so `r1` alone appears twice in a graph
                # with two decisions and reads as a duplicate
                lines.append(
                    f"rule    {node['id']}.{rule['id']:<4} {to_feel(parse(rule['if']))}"
                )
    for edge in graph.get("edges", []):
        if edge.get("when"):
            lines.append(f"edge    {edge['from']}→{edge['to']:<5} {to_feel(parse(edge['when']))}")

    lines += ["", "# ── Cedar ────────────────────────────────────────────────────────────────────", ""]
    try:
        lines.append(graph_to_cedar(graph))
    except CedarUnsupported as exc:
        # Refusing loudly is the point — a policy that cannot be faithfully rendered must not
        # quietly disappear from the formal artifact.
        lines.append(f"// NOT RENDERABLE: {exc}")
    return "\n".join(lines)


def header(graph: dict) -> str:
    return BANNER.format(version=graph["intent_version"])


READ_ONLY_NOTE = textwrap.dedent(
    """
    Read-only, and there is no way to change that. No endpoint accepts an edited artifact and
    nothing here flows back into the intent graph. Round-trip divergence between a model and its
    generated code is the specific failure that killed model-driven engineering; the defence is
    to never offer the edit.
    """
).strip()
