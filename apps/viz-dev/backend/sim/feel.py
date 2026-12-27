"""M13.3 — the expression grammar as a subset of DMN FEEL.

The grammar in `expr.py` was invented for this build, and an invented notation is a liability:
a reader has no way to know whether `docs.missing_count > 0` means what they think it means, and
there is no external specification to appeal to. FEEL — *Friendly Enough Expression Language*,
the expression language of the OMG's DMN standard — is the notation this problem already has.
Decision tables in DMN are written in it, which is exactly the shape of a weighted decision with
rules.

So this module establishes the relationship precisely, rather than claiming a resemblance.

**What is claimed.** Every expression this repository can parse has an equivalent FEEL text, the
translation is mechanical, and it is *lossless*: parsing the emitted FEEL back yields the
identical AST. `tests/test_feel.py` asserts this over every expression in every capability graph
and over a corpus of hand-written edge cases.

**And now checked by a real engine.** `pySFeel` is a genuine S-FEEL parser/evaluator (SLY-based,
used by `pyDMNrules`), and `tests/test_feel_differential.py` uses it the same way `test_cedar.py`
uses `cedarpy`: for every authored expression, over generated boundary values per identifier, the
rendered FEEL text — with each identifier substituted by its candidate value, since pySFeel's
variable binding is built for DMN glossaries rather than ad hoc evaluation — is evaluated by
pySFeel and compared against `sim/expr.py`'s own evaluation of the original. It found a real gap
on first run: a bare comparison combined with `and`/`or` parsed but silently evaluated to `None`
instead of a boolean, fixed by parenthesising every operand (see `to_feel`'s docstring). FEEL now
has the same standing Cedar does — a translation checked by an independent implementation, not
merely proved lossless against its own round-trip parser.

**What is still NOT claimed.** This is one engine's reading of the S-FEEL subset, not a
certification against the OMG DMN conformance suite, and `pySFeel`'s own docs say it does not aim
to be a syntactically perfect implementation. Read it as "an independent implementation agrees
with this translation on every case tested", which is a real claim and a meaningfully stronger
one than before — not as "this is certified DMN".

**The three concrete-syntax divergences**, which are the whole reason this module exists rather
than the parser simply accepting FEEL:

| construct      | this grammar   | FEEL              | why we differ                          |
|----------------|----------------|-------------------|----------------------------------------|
| equality       | `==`           | `=`               | `=` reads as assignment to most authors |
| string literal | `'iso'`        | `"iso"`           | single quotes avoid escaping in JSON    |
| negation       | `not x`        | `not(x)`          | FEEL's `not` is a function             |
| list membership| `x in [a, b]`  | `x in [a, b]`     | same — FEEL positive unary test        |

Everything else — `and`, `or`, `true`, `false`, comparison operators, dotted paths, parentheses
— is already FEEL. The subset excludes FEEL's arithmetic, function invocation, `for`/`some`/
`every` comprehensions, date/time literals, ranges (`[1..10]`) and contexts. Those exclusions
are deliberate and enforced by `expr.py`, not accidental gaps: an intent graph that can do
arithmetic is one where a threshold's meaning stops being inspectable.
"""

from __future__ import annotations

import re
from typing import Any

from sim.expr import (
    BoolOp,
    Comparison,
    Expr,
    ExpressionError,
    Identifier,
    ListLiteral,
    Literal,
    Not,
)

#: FEEL renders equality as a single `=`; everything else is already shared.
_OP_TO_FEEL = {"==": "=", "!=": "!=", "<": "<", "<=": "<=", ">": ">", ">=": ">="}
_OP_FROM_FEEL = {"=": "==", "!=": "!=", "<": "<", "<=": "<=", ">": ">", ">=": ">="}


def _literal(value: Any) -> str:
    if isinstance(value, bool):          # before int — bool is an int subclass
        return "true" if value else "false"
    if isinstance(value, str):
        return '"' + value.replace('"', '\\"') + '"'
    return repr(value)


def to_feel(node: Expr) -> str:
    """Render one parsed expression as FEEL text.

    Parenthesisation is explicit at every boolean level rather than minimal. FEEL's operator
    precedence is not the point of interest here and a reader comparing the two texts should not
    have to hold a precedence table in their head to see that they agree.

    **Every operand of `and`/`or` is individually parenthesised, including a bare comparison.**
    Found by differential-testing against `pySFeel`, a real S-FEEL engine, in
    `tests/test_feel_differential.py`: `pySFeel` parses `a > 0 and b > 0` but silently evaluates
    it to `None` rather than a boolean — each side of `and`/`or` has to carry its own parens, or
    the engine accepts the text without erroring and simply refuses to produce a value. Wrapping
    unconditionally costs nothing (over-parenthesising is always valid FEEL) and is the same
    instinct the module already applies at the outer level, made consistent one level deeper.
    `Not` and nested `BoolOp` operands already parenthesise their own output and are left alone,
    so this only adds parens where none existed.
    """
    if isinstance(node, Comparison):
        path = node.left.name
        if node.op == "in":
            assert isinstance(node.right, ListLiteral)
            items = ", ".join(_literal(v) for v in node.right.items)
            return f"{path} in [{items}]"
        assert isinstance(node.right, Literal)
        return f"{path} {_OP_TO_FEEL[node.op]} {_literal(node.right.value)}"
    if isinstance(node, Not):
        return f"not({to_feel(node.operand)})"
    if isinstance(node, BoolOp):
        def _operand(child: Expr) -> str:
            rendered = to_feel(child)
            # Not/BoolOp already emit their own enclosing parens/braces; a bare Comparison does
            # not, and that is specifically the case pySFeel requires wrapped.
            return rendered if isinstance(child, (Not, BoolOp)) else f"({rendered})"

        joined = f" {node.op} ".join(_operand(operand) for operand in node.operands)
        return f"({joined})"
    raise TypeError(f"not an expression node: {node!r}")


# ---------------------------------------------------------------- reading FEEL back

_FEEL_TOKEN_RE = re.compile(
    r"""
    (?P<ws>\s+)
  | (?P<number>-?\d+(?:\.\d+)?)
  | (?P<string>"(?:[^"\\]|\\.)*")
  | (?P<op>!=|<=|>=|<|>|=)
  | (?P<punct>[()\[\],])
  | (?P<ident>[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)
    """,
    re.VERBOSE,
)

_FEEL_KEYWORDS = {"and", "or", "not", "in", "true", "false"}


class _FeelParser:
    """Parses the FEEL subset `to_feel` emits, back into the same AST type.

    This exists to make losslessness checkable. It is not a general FEEL parser and does not
    try to be: it accepts exactly the shape this module produces, so a round-trip that succeeds
    is evidence about the translation rather than about the tolerance of the reader.
    """

    def __init__(self, source: str) -> None:
        self.source = source
        self.tokens = self._tokenize(source)
        self.i = 0

    def _tokenize(self, source: str) -> list[tuple[str, Any, int]]:
        out: list[tuple[str, Any, int]] = []
        i = 0
        while i < len(source):
            m = _FEEL_TOKEN_RE.match(source, i)
            if not m:
                raise ExpressionError(f"unexpected character {source[i]!r}", source, i)
            i = m.end()
            kind, text = m.lastgroup, m.group()
            if kind == "ws":
                continue
            if kind == "number":
                out.append(("number", float(text) if "." in text else int(text), m.start()))
            elif kind == "string":
                out.append(("string", text[1:-1].replace('\\"', '"'), m.start()))
            elif kind == "op":
                out.append(("op", text, m.start()))
            elif kind == "punct":
                out.append((text, text, m.start()))
            elif text in _FEEL_KEYWORDS:
                out.append((text, text, m.start()))
            else:
                out.append(("ident", text, m.start()))
        return out

    def _peek(self) -> tuple[str, Any, int] | None:
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def _next(self) -> tuple[str, Any, int]:
        if self.i >= len(self.tokens):
            raise ExpressionError("expression ended early", self.source, len(self.source))
        tok = self.tokens[self.i]
        self.i += 1
        return tok

    def parse(self) -> Expr:
        if not self.tokens:
            raise ExpressionError("empty expression", self.source, 0)
        node = self._parse_or()
        if (tok := self._peek()) is not None:
            raise ExpressionError(f"unexpected trailing {tok[1]!r}", self.source, tok[2])
        return node

    def _parse_or(self) -> Expr:
        operands = [self._parse_and()]
        while (tok := self._peek()) and tok[0] == "or":
            self._next()
            operands.append(self._parse_and())
        return operands[0] if len(operands) == 1 else BoolOp("or", tuple(operands))

    def _parse_and(self) -> Expr:
        operands = [self._parse_unary()]
        while (tok := self._peek()) and tok[0] == "and":
            self._next()
            operands.append(self._parse_unary())
        return operands[0] if len(operands) == 1 else BoolOp("and", tuple(operands))

    def _parse_unary(self) -> Expr:
        tok = self._peek()
        if tok and tok[0] == "not":
            self._next()
            self._expect("(")
            inner = self._parse_or()
            self._expect(")")
            return Not(inner)
        if tok and tok[0] == "(":
            self._next()
            inner = self._parse_or()
            self._expect(")")
            return inner
        return self._parse_comparison()

    def _expect(self, kind: str) -> None:
        tok = self._next()
        if tok[0] != kind:
            raise ExpressionError(f"expected {kind}, found {tok[1]!r}", self.source, tok[2])

    def _parse_comparison(self) -> Comparison:
        left = self._next()
        if left[0] != "ident":
            raise ExpressionError(
                f"comparison must start with a name, found {left[1]!r}", self.source, left[2]
            )
        op_tok = self._next()
        if op_tok[0] == "in":
            self._expect("[")
            items: list[Any] = []
            while True:
                items.append(self._scalar(self._next()))
                sep = self._next()
                if sep[0] == "]":
                    break
                if sep[0] != ",":
                    raise ExpressionError(
                        f"expected ',' or ']', found {sep[1]!r}", self.source, sep[2]
                    )
            return Comparison(Identifier(str(left[1])), "in", ListLiteral(tuple(items)))
        if op_tok[0] != "op":
            raise ExpressionError(
                f"expected a comparison operator, found {op_tok[1]!r}", self.source, op_tok[2]
            )
        return Comparison(
            Identifier(str(left[1])),
            _OP_FROM_FEEL[str(op_tok[1])],
            Literal(self._scalar(self._next())),
        )

    def _scalar(self, tok: tuple[str, Any, int]) -> Any:
        if tok[0] in ("number", "string"):
            return tok[1]
        if tok[0] == "true":
            return True
        if tok[0] == "false":
            return False
        raise ExpressionError(
            f"expected a literal, found {tok[1]!r}", self.source, tok[2]
        )


def parse_feel(source: str) -> Expr:
    """Read FEEL text back into the AST. The inverse of `to_feel` on this subset."""
    return _FeelParser(source).parse()
