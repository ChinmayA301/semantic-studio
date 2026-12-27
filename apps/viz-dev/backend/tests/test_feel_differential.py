"""M13.3, closed: the FEEL rendering agrees with the interpreter, checked by a real S-FEEL engine.

`test_feel.py` proves the translation is *lossless* — parsing our own FEEL text back yields the
identical AST — but that only checks the translation against itself. `LIMITATIONS.md` used to say
plainly that no conformant FEEL implementation existed on PyPI to do better. That turned out to be
wrong: `pySFeel` (a real SLY-based S-FEEL parser/evaluator, the engine `pyDMNrules` is built on)
exists and works. This is the same differential-testing move `test_cedar.py` makes for Cedar,
applied to FEEL — for every authored expression, over generated boundary values, does an
independent implementation agree with `sim/expr.py`'s own evaluation?

**Why substitution instead of a context object.** Cedar's `is_authorized` takes a JSON `context`
and resolves `context.docs.isf_received` against it directly. pySFeel's variable binding is built
for DMN glossaries — an explicit assignment statement, evaluated per decision table — and does
not expose an ad hoc "evaluate this expression against these bindings" entry point; every attempt
at one silently returned `None` rather than erroring (see `_prove_naive_binding_fails` below,
which exists precisely so nobody "fixes" this file back into the broken form without noticing).
So each identifier in the *rendered FEEL text* is replaced by its literal FEEL value before
parsing — turning `docs.missing_count > 0` into `5 > 0` for a given candidate. This still tests
the translation faithfully: operator mapping, literal quoting/casing, and boolean structure are
exactly what would be wrong if the renderer had a bug, and all of that survives substitution
intact. What it does *not* test is identifier resolution, because pySFeel offers no path to test
that against.

**What this found on first run.** `to_feel` rendered a bare comparison combined with `and`/`or`
unparenthesised — `a = 1 and b = 2` — and pySFeel parsed that without error and evaluated it to
`None`, not a boolean. Every comparison operand of `and`/`or` is now individually parenthesised
(see `sim/feel.py::to_feel`). Recorded here as a comment, not hidden, on the same principle
`test_cedar.py` records the base-`permit` bug it found.
"""

from __future__ import annotations

import itertools
import re
from typing import Any

import pytest

pySFeel = pytest.importorskip(
    "pySFeel",
    reason="pip install -e '.[dev]' — a real S-FEEL engine is required to check this rendering",
)

from sim.expr import Comparison, identifiers, parse, walk  # noqa: E402
from sim.feel import _literal, to_feel  # noqa: E402
from sim.interpret import evaluate  # noqa: E402

from tests.test_feel import AUTHORED, EDGE_CASES  # noqa: E402

#: Cases meaningful to differential-test: at least one identifier to vary. A handful of
#: EDGE_CASES exist purely to pin syntax (e.g. rejecting arithmetic downstream) and carry no
#: identifier at all, which would make "generate boundary values" vacuous for them.
CHECKED = [(where, source) for where, source in AUTHORED if identifiers(parse(source))]
CHECKED_EDGE_CASES = [source for source in EDGE_CASES if identifiers(parse(source))]


class _Ctx:
    """Minimal evaluation context: the signal lookup `sim.interpret.evaluate` needs."""

    def __init__(self, values: dict[str, Any]) -> None:
        self._values = values

    def get(self, name: str) -> Any:
        return self._values[name]


def _candidate_values(source: str) -> list[dict[str, Any]]:
    """Generate contexts over the identifiers an expression reads.

    Same shape as `test_cedar.py::_candidate_values` and for the same reason: values are chosen
    around the literals each identifier is compared against, per-identifier and type-respecting,
    so cases land on the boundaries where a translation error would show rather than being drawn
    from one shared untyped pool.
    """
    ast = parse(source)
    per_signal: dict[str, list[Any]] = {}
    for node in walk(ast):
        if not isinstance(node, Comparison) or node.op == "in":
            continue
        value = node.right.value
        pool = per_signal.setdefault(node.left.name, [])
        if isinstance(value, bool):
            pool += [True, False]
        elif isinstance(value, (int, float)):
            pool += [value - 1, value, value + 1]
        elif isinstance(value, str):
            pool += [value, value + "_other"]

    names = sorted(identifiers(ast))
    pools = [sorted(set(per_signal.get(n, [True, False])), key=repr) for n in names]
    return [dict(zip(names, combo)) for combo in itertools.product(*pools)]


def _substitute(rendered: str, values: dict[str, Any]) -> str:
    """Replace each identifier in rendered FEEL text with its literal value.

    Longest names first and `\\b`-bounded, so `docs.missing_count` is not partially matched
    inside `docs.missing_count_total`, and single-letter identifiers like `a` do not match
    inside keywords like `and`. A single combined pattern rather than sequential per-name
    replacement, so one substitution's output can never be re-matched by a later one.
    """
    names = sorted(values, key=len, reverse=True)
    pattern = re.compile(r"\b(" + "|".join(re.escape(n) for n in names) + r")\b")
    return pattern.sub(lambda m: _literal(values[m.group()]), rendered)


def _feel_result(source: str, values: dict[str, Any]) -> bool:
    rendered = to_feel(parse(source))
    substituted = _substitute(rendered, values)
    status, value = pySFeel.SFeelParser().sFeelParse(substituted)
    assert not status.get("errors"), f"{substituted!r} did not parse: {status['errors']}"
    assert isinstance(value, bool), f"{substituted!r} evaluated to non-boolean {value!r}"
    return value


# ------------------------------------------------------------------ it means the same thing

@pytest.mark.parametrize("where,source", CHECKED, ids=[w for w, _ in CHECKED])
def test_feel_agrees_with_the_interpreter_on_every_authored_expression(
    where: str, source: str
) -> None:
    """The claim that makes the FEEL rendering worth having, for every expression actually
    authored in a capability graph."""
    cases = _candidate_values(source)
    assert cases, f"{where}: generated no contexts to compare"
    compiled = parse(source)

    disagreements = []
    for values in cases:
        interpreter_result = bool(evaluate(compiled, _Ctx(values)))
        feel_result = _feel_result(source, values)
        if interpreter_result != feel_result:
            disagreements.append(f"{values}: interpreter={interpreter_result} feel={feel_result}")

    assert not disagreements, f"{where} — FEEL and the interpreter disagree:\n" + "\n".join(
        disagreements[:8]
    )


@pytest.mark.parametrize("source", CHECKED_EDGE_CASES)
def test_feel_agrees_with_the_interpreter_on_edge_cases(source: str) -> None:
    """The hand-written corpus covers constructs (nested `not`, chained `and`, mixed `and`/`or`)
    the authored graphs happen not to exercise."""
    cases = _candidate_values(source)
    assert cases
    compiled = parse(source)

    disagreements = []
    for values in cases:
        interpreter_result = bool(evaluate(compiled, _Ctx(values)))
        feel_result = _feel_result(source, values)
        if interpreter_result != feel_result:
            disagreements.append(f"{values}: interpreter={interpreter_result} feel={feel_result}")

    assert not disagreements, f"{source!r} — FEEL and the interpreter disagree:\n" + "\n".join(
        disagreements[:8]
    )


# ------------------------------------------------------------------ it refuses to lie

def test_the_paren_fix_is_load_bearing() -> None:
    """Prove the fix in `to_feel` is doing something, not decoration. Reverting it should make
    this specific case fail exactly the way it failed on first run: pySFeel parses the text
    without error and returns `None` instead of a boolean.

    Literal values, not bare identifiers — pySFeel correctly errors on an unresolved name
    (`Undefined name 'a'`), which is a different failure from the one being pinned here. The
    bug this test guards is specifically about *substituted*, fully-literal FEEL text, which is
    exactly what `_substitute` produces before handing anything to pySFeel.
    """
    unparenthesised = "1 = 1 and 2 = 2 and 3 = 3"
    status, value = pySFeel.SFeelParser().sFeelParse(unparenthesised)
    assert not status.get("errors"), "if this starts erroring, the fix may no longer be needed"
    assert value is None, (
        "pySFeel now returns a value for an unparenthesised and-chain — re-check whether "
        "sim/feel.py's per-operand parenthesising is still necessary"
    )

    parenthesised = "(1 = 1) and (2 = 2) and (3 = 3)"
    status, value = pySFeel.SFeelParser().sFeelParse(parenthesised)
    assert value is True


def test_the_differential_check_would_actually_catch_a_bug() -> None:
    """A guard that cannot fail is decoration — the same standard the provenance audit and the
    Cedar differential test are held to. Simulate the original bug by rendering without the
    per-operand parens and confirm the comparison surfaces a disagreement rather than an error
    that would be silently treated as 'nothing to compare'."""
    naive_rendering = "a = 1 and b = 2"  # what to_feel produced before the fix
    substituted = _substitute(naive_rendering, {"a": 1, "b": 2})
    status, value = pySFeel.SFeelParser().sFeelParse(substituted)
    assert not status.get("errors")
    assert value is not True, "the pre-fix rendering must not silently agree with the interpreter"


def test_pysfeel_variable_binding_is_not_usable_here() -> None:
    """Pins the reason a context object was not used instead of substitution. If a future
    pySFeel release adds real ad hoc binding, this starts failing and `_substitute` can go."""
    p = pySFeel.SFeelParser()
    p.names = {"x": 5}
    status, value = p.sFeelParse("x > 3")
    assert value is None, (
        "pySFeel now appears to support ad hoc variable binding via .names — the substitution "
        "approach in this file may no longer be necessary"
    )
