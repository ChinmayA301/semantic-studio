"""M13.3 gate: the expression grammar is a lossless subset of DMN FEEL.

The claim tested here is narrower than "this build runs DMN": every expression this repository
can parse has a FEEL rendering, and reading that rendering back yields the identical AST — proof
against our own round-trip parser, not against an independent implementation.

`tests/test_feel_differential.py` is the other half, checking the same rendering against a real
S-FEEL engine (`pySFeel`). Keep the two separate rather than folding this file into that one:
losslessness is a property of the translation alone and needs no engine to check, so it stays
provable even if the differential-test dependency is ever unavailable.

Losslessness is the property worth having on its own. It means the FEEL text is not a lossy
pretty-print that happens to look like the original — the two are the same object in two
notations, so a reader who trusts FEEL can read our expressions.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from sim.expr import ExpressionError, parse
from sim.feel import parse_feel, to_feel

REPO = Path(__file__).resolve().parents[2]
CAPABILITIES = sorted((REPO / "backend" / "seedgen" / "capabilities").glob("*.json"))


def _every_authored_expression() -> list[tuple[str, str]]:
    """Every expression in every capability graph, with where it came from.

    Collected structurally rather than from a hand-kept list, so a new expression in a new graph
    is covered the moment it is authored.
    """
    found: list[tuple[str, str]] = []
    for path in CAPABILITIES:
        graph = json.loads(path.read_text())
        cap = graph["capability_id"].split(".")[-1]
        for edge in graph.get("edges", []):
            if edge.get("when"):
                found.append((f"{cap}/edge {edge['from']}->{edge['to']}", edge["when"]))
        for policy in graph.get("policies", []):
            if policy.get("check"):
                found.append((f"{cap}/policy {policy['id']}", policy["check"]))
        for test in graph.get("behavior_tests", []):
            if test.get("given"):
                found.append((f"{cap}/test {test['id']}", test["given"]))
        for node in graph.get("nodes", []):
            if node.get("trigger", {}).get("condition"):
                found.append((f"{cap}/trigger {node['id']}", node["trigger"]["condition"]))
            for rule in node.get("decision", {}).get("rules", []):
                if rule.get("if"):
                    found.append((f"{cap}/rule {rule['id']}", rule["if"]))
    return found


AUTHORED = _every_authored_expression()

#: Hand-written cases covering constructs the authored graphs happen not to use. Without these
#: the suite would only prove the translation works on the expressions we already wrote.
EDGE_CASES = [
    "a == true",
    "a != false",
    "a.b.c >= 10",
    "a < -3",
    "a > 1.5",
    "a == 'iso'",
    "a in ['iso', 'fcl']",
    "a in [1, 2, 3]",
    "not a == true",
    "not (a == true and b == false)",
    "a == 1 and b == 2 and c == 3",
    "a == 1 or b == 2",
    "(a == 1 or b == 2) and c == 3",
    "not (not a == true)",
]


def test_the_corpus_is_not_empty() -> None:
    """A parametrized suite over an empty list passes while proving nothing."""
    assert len(AUTHORED) >= 10, f"only found {len(AUTHORED)} authored expressions"


@pytest.mark.parametrize("where,source", AUTHORED, ids=[w for w, _ in AUTHORED])
def test_every_authored_expression_renders_as_feel(where: str, source: str) -> None:
    rendered = to_feel(parse(source))
    assert rendered, where
    assert "==" not in rendered, f"{where}: FEEL uses `=`, not `==` — got {rendered!r}"
    assert "'" not in rendered, f"{where}: FEEL strings are double-quoted — got {rendered!r}"


@pytest.mark.parametrize("where,source", AUTHORED, ids=[w for w, _ in AUTHORED])
def test_every_authored_expression_round_trips(where: str, source: str) -> None:
    """parse -> to_feel -> parse_feel must return the identical AST."""
    original = parse(source)
    assert parse_feel(to_feel(original)) == original, where


@pytest.mark.parametrize("source", EDGE_CASES)
def test_edge_cases_round_trip(source: str) -> None:
    original = parse(source)
    assert parse_feel(to_feel(original)) == original


@pytest.mark.parametrize("source", EDGE_CASES)
def test_rendering_is_idempotent(source: str) -> None:
    """Rendering the round-tripped AST again must give byte-identical text. A translation that
    drifts on the second pass is not a translation."""
    once = to_feel(parse(source))
    assert to_feel(parse_feel(once)) == once


def test_the_three_documented_divergences_are_exactly_these() -> None:
    """The module documents three concrete-syntax differences from FEEL. If a fourth appears,
    the table in `sim/feel.py` and `ARCHITECTURE.md` is now wrong, so pin them."""
    assert to_feel(parse("a == 1")) == "a = 1"                    # equality
    assert to_feel(parse("a == 'x'")) == 'a = "x"'                # string quoting
    assert to_feel(parse("not a == 1")) == "not(a = 1)"           # negation is a function
    # and the one that is NOT a divergence, pinned so nobody "fixes" it
    assert to_feel(parse("a in [1, 2]")) == "a in [1, 2]"


def test_feel_output_is_rejected_by_the_native_parser() -> None:
    """The two notations are genuinely distinct. If `sim/expr.py` happened to accept FEEL, the
    round-trip test above would be vacuous — it would be checking one parser against itself."""
    with pytest.raises(ExpressionError):
        parse('a = 1')          # FEEL equality is not native syntax
    with pytest.raises(ExpressionError):
        parse('a == "x"')       # FEEL double-quoted string is not native syntax


def test_the_feel_parser_rejects_what_the_subset_excludes() -> None:
    """Arithmetic, function calls and ranges are outside the subset by design. The FEEL reader
    must not quietly accept them, or the subset boundary stops being real."""
    for source in ("a + 1 = 2", "count(a) = 1", "a in [1..10]", "a = b"):
        with pytest.raises(ExpressionError):
            parse_feel(source)
