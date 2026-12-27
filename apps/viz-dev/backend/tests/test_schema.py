"""M1 gate: the schema validates both authored graphs, and every identifier in them resolves.

Schema validation alone is weak — it would happily pass a graph whose edge conditions reference
signals that do not exist. These tests close that gap, so "the schema validates both authored
capabilities" means the graphs are actually executable rather than merely well-shaped.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from sim import expr
from sim.signals import registry, resolve

REPO = Path(__file__).resolve().parents[2]
SCHEMA_DIR = REPO / "schema"
CAPS = REPO / "backend" / "seedgen" / "capabilities"

GRAPH_FILES = sorted(CAPS.glob("*.json"))
GRAPH_IDS = [p.stem for p in GRAPH_FILES]


def load(path: Path) -> dict:
    return json.loads(path.read_text())


@pytest.fixture(scope="module")
def validator() -> Draft202012Validator:
    schema = load(SCHEMA_DIR / "intent-graph.schema.json")
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


@pytest.fixture(params=GRAPH_FILES, ids=GRAPH_IDS)
def graph(request: pytest.FixtureRequest) -> dict:
    return load(request.param)


def test_graph_files_exist() -> None:
    assert GRAPH_FILES, "no authored capabilities found"


def test_schema_validates(validator: Draft202012Validator, graph: dict) -> None:
    errors = sorted(validator.iter_errors(graph), key=lambda e: list(e.path))
    assert not errors, "\n".join(f"{list(e.path)}: {e.message}" for e in errors)


def test_deployment_schema_is_valid() -> None:
    Draft202012Validator.check_schema(load(SCHEMA_DIR / "deployment.schema.json"))


# ------------------------------------------------------------------ addendum §A

def test_change_tier_is_null_exactly_when_there_is_no_predecessor(graph: dict) -> None:
    """A version with no `derived_from` has no diff, and therefore no tier."""
    assert (graph["change_tier"] is None) == (graph.get("derived_from") is None)


def test_prototype_only_authors_human_proposals(graph: dict) -> None:
    assert graph["proposal_source"] == "human"
    assert graph["evidence_ref"] is None


# ------------------------------------------------------------------ referential integrity

def test_edges_and_policies_reference_real_nodes(graph: dict) -> None:
    ids = {n["id"] for n in graph["nodes"]}
    for edge in graph["edges"]:
        assert edge["from"] in ids and edge["to"] in ids, edge
    for policy in graph["policies"]:
        assert set(policy["enforced_at"]) <= ids, policy["id"]
    for test in graph["behavior_tests"]:
        for key in ("expect_path", "expect_path_contains", "expect_path_excludes"):
            assert set(test.get(key, [])) <= ids, (test["id"], key)


def test_every_node_is_reachable_from_the_entry_node(graph: dict) -> None:
    edges = graph["edges"]
    entry = graph["nodes"][0]["id"]
    seen, frontier = {entry}, [entry]
    while frontier:
        current = frontier.pop()
        for edge in edges:
            if edge["from"] == current and edge["to"] not in seen:
                seen.add(edge["to"])
                frontier.append(edge["to"])
    orphans = {n["id"] for n in graph["nodes"]} - seen
    assert not orphans, f"unreachable nodes: {sorted(orphans)}"


def test_graph_is_acyclic(graph: dict) -> None:
    """LIMITATIONS.md #9 claims the model has no loops. Assert it rather than trusting it."""
    outgoing: dict[str, list[str]] = {}
    for edge in graph["edges"]:
        outgoing.setdefault(edge["from"], []).append(edge["to"])
    state: dict[str, int] = {}

    def visit(node: str) -> None:
        if state.get(node) == 2:
            return
        assert state.get(node) != 1, f"cycle through {node}"
        state[node] = 1
        for nxt in outgoing.get(node, []):
            visit(nxt)
        state[node] = 2

    for n in graph["nodes"]:
        visit(n["id"])


# ------------------------------------------------------------------ expressions & signals

def _locals(graph: dict) -> frozenset[str]:
    """Decision outputs are in scope for edge conditions and rule actions."""
    return frozenset(
        n["decision"]["output"] for n in graph["nodes"] if n["type"] == "decision"
    )


def _expressions(graph: dict) -> list[tuple[str, str, str]]:
    """(where, context, source) for every expression in the graph."""
    out: list[tuple[str, str, str]] = []
    for trigger in graph["triggers"]:
        if "condition" in trigger:
            out.append((f"trigger {trigger['id']}", "expression", trigger["condition"]))
    for node in graph["nodes"]:
        for rule in node.get("decision", {}).get("rules", []):
            out.append((f"{node['id']}.{rule['id']}", "expression", rule["if"]))
    for i, edge in enumerate(graph["edges"]):
        if "when" in edge:
            out.append((f"edge {edge['from']}->{edge['to']}", "expression", edge["when"]))
    for policy in graph["policies"]:
        if "check" in policy:
            out.append((f"policy {policy['id']}", "expression", policy["check"]))
    for test in graph["behavior_tests"]:
        out.append((f"behavior test {test['id']}", "selector", test["given"]))
    return out


def test_every_expression_parses(graph: dict) -> None:
    for where, _context, source in _expressions(graph):
        try:
            expr.parse(source)
        except expr.ExpressionError as exc:
            pytest.fail(f"{where}: {exc}")


def test_every_identifier_resolves(graph: dict) -> None:
    locals_ = _locals(graph)
    for where, context, source in _expressions(graph):
        for name in expr.identifiers(expr.parse(source)):
            try:
                resolve(name, context, locals_=locals_)  # type: ignore[arg-type]
            except Exception as exc:
                pytest.fail(f"{where}: {exc}")


def test_every_rule_action_parses_and_targets_its_decision_output(graph: dict) -> None:
    for node in graph["nodes"]:
        decision = node.get("decision")
        if not decision:
            continue
        for rule in decision.get("rules", []):
            target, _value = expr.parse_assignment(rule["then"])
            assert target == decision["output"], (
                f"{node['id']}.{rule['id']} assigns {target!r} "
                f"but the decision outputs {decision['output']!r}"
            )


def test_decision_inputs_are_scoreable_signals(graph: dict) -> None:
    reg = registry()
    for node in graph["nodes"]:
        decision = node.get("decision")
        if not decision:
            continue
        for inp in decision["inputs"]:
            signal = reg.get(inp["signal"])
            assert signal is not None, f"{node['id']}: unknown input signal {inp['signal']!r}"
            assert signal.scoreable, (
                f"{node['id']}: {inp['signal']!r} has no normaliser or is not usable in a score"
            )


def test_ground_truth_signals_cannot_be_scored_or_branched_on(graph: dict) -> None:
    """A graph that could read export-clearance ground truth would be an oracle.

    Selectors may see it — behavior tests describe cohorts. Scores and edge conditions may not.
    """
    reg = registry()
    oracles = {name for name, s in reg.items() if s.usable_in == ("selector",)}
    for where, context, source in _expressions(graph):
        if context == "selector":
            continue
        leaked = expr.identifiers(expr.parse(source)) & oracles
        assert not leaked, f"{where} reads ground truth: {sorted(leaked)}"


def test_primary_threshold_exists_in_thresholds(graph: dict) -> None:
    for node in graph["nodes"]:
        decision = node.get("decision")
        if not decision:
            continue
        assert decision["primary_threshold"] in decision["thresholds"], node["id"]


# ------------------------------------------------------------------ addendum §B envelopes

def _envelopes(graph: dict):
    for node in graph["nodes"]:
        decision = node.get("decision")
        if not decision:
            continue
        for inp in decision["inputs"]:
            if "envelope" in inp:
                yield f"{node['id']}.{inp['signal']}.weight", inp["weight"], inp["envelope"]
        for key, env in decision.get("threshold_envelopes", {}).items():
            yield f"{node['id']}.thresholds.{key}", decision["thresholds"][key], env


def test_envelopes_are_well_formed_and_contain_their_shipped_value(graph: dict) -> None:
    """A shipped graph must not already sit outside a range it declares as safe."""
    for where, value, env in _envelopes(graph):
        assert env["min"] < env["max"], where
        assert env["min"] <= value <= env["max"], (
            f"{where} ships at {value} but declares envelope "
            f"[{env['min']}, {env['max']}]"
        )


def test_threshold_envelope_keys_are_real_thresholds(graph: dict) -> None:
    for node in graph["nodes"]:
        decision = node.get("decision")
        if not decision:
            continue
        unknown = set(decision.get("threshold_envelopes", {})) - set(decision["thresholds"])
        assert not unknown, f"{node['id']}: envelopes for non-existent thresholds {unknown}"
