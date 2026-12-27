"""The one expression grammar.

Used by edge `when`, rule `if`, trigger `condition`, policy `check` and behavior-test `given`.
One grammar, one parser, one place to be wrong.

    expr       := or
    or         := and ( "or" and )*
    and        := not ( "and" not )*
    not        := "not" not | primary
    primary    := "(" expr ")" | comparison
    comparison := ident op operand
    op         := "==" | "!=" | "<" | "<=" | ">" | ">=" | "in"
    operand    := number | string | "true" | "false" | list
    list       := "[" operand ( "," operand )* "]"
    ident      := [a-z][a-z0-9_]* ( "." [a-z][a-z0-9_]* )*

No arithmetic. No function calls. No assignment — rule `then` is a separate, stricter
production parsed by `parse_assignment`.

Everything that is not in this grammar fails at PARSE time and is surfaced as a validation
error naming the offending token, never as a runtime crash. That is what makes the `Break it`
affordance show a first-class UI error state instead of a stack trace.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterator, Union


class ExpressionError(ValueError):
    """Raised at parse time. The message is intended to be shown to a user."""

    def __init__(self, message: str, source: str, position: int) -> None:
        super().__init__(f"{message} (at character {position} of {source!r})")
        self.message = message
        self.source = source
        self.position = position


# ---------------------------------------------------------------- tokens

_KEYWORDS = {"and", "or", "not", "in", "true", "false"}

_TOKEN_RE = re.compile(
    r"""
    (?P<ws>\s+)
  | (?P<number>-?\d+(?:\.\d+)?)
  | (?P<string>'[^']*')
  | (?P<op>==|!=|<=|>=|<|>)
  | (?P<punct>[()\[\],])
  | (?P<ident>[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)
    """,
    re.VERBOSE,
)


@dataclass(frozen=True)
class Token:
    kind: str
    value: Any
    pos: int


def tokenize(source: str) -> list[Token]:
    tokens: list[Token] = []
    i = 0
    while i < len(source):
        m = _TOKEN_RE.match(source, i)
        if not m:
            raise ExpressionError(f"unexpected character {source[i]!r}", source, i)
        i = m.end()
        kind = m.lastgroup
        text = m.group()
        if kind == "ws":
            continue
        if kind == "number":
            tokens.append(Token("number", float(text) if "." in text else int(text), m.start()))
        elif kind == "string":
            tokens.append(Token("string", text[1:-1], m.start()))
        elif kind == "op":
            tokens.append(Token("op", text, m.start()))
        elif kind == "punct":
            tokens.append(Token(text, text, m.start()))
        else:  # ident — may actually be a keyword
            if text in _KEYWORDS:
                tokens.append(Token(text, text, m.start()))
            else:
                tokens.append(Token("ident", text, m.start()))
    return tokens


# ---------------------------------------------------------------- AST

@dataclass(frozen=True)
class Literal:
    value: Any


@dataclass(frozen=True)
class ListLiteral:
    items: tuple[Any, ...]


@dataclass(frozen=True)
class Identifier:
    name: str


@dataclass(frozen=True)
class Comparison:
    left: Identifier
    op: str
    right: Union[Literal, ListLiteral]


@dataclass(frozen=True)
class Not:
    operand: "Expr"


@dataclass(frozen=True)
class BoolOp:
    op: str  # "and" | "or"
    operands: tuple["Expr", ...] = field(default_factory=tuple)


Expr = Union[Comparison, Not, BoolOp]


# ---------------------------------------------------------------- parser

class _Parser:
    def __init__(self, source: str) -> None:
        self.source = source
        self.tokens = tokenize(source)
        self.i = 0

    def peek(self) -> Token | None:
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def next(self) -> Token:
        if self.i >= len(self.tokens):
            raise ExpressionError("expression ended early", self.source, len(self.source))
        tok = self.tokens[self.i]
        self.i += 1
        return tok

    def expect(self, kind: str) -> Token:
        tok = self.next()
        if tok.kind != kind:
            raise ExpressionError(f"expected {kind}, found {tok.value!r}", self.source, tok.pos)
        return tok

    def parse(self) -> Expr:
        if not self.tokens:
            raise ExpressionError("empty expression", self.source, 0)
        node = self.parse_or()
        if self.peek() is not None:
            tok = self.peek()
            assert tok is not None
            raise ExpressionError(f"unexpected trailing {tok.value!r}", self.source, tok.pos)
        return node

    def parse_or(self) -> Expr:
        operands = [self.parse_and()]
        while (tok := self.peek()) and tok.kind == "or":
            self.next()
            operands.append(self.parse_and())
        return operands[0] if len(operands) == 1 else BoolOp("or", tuple(operands))

    def parse_and(self) -> Expr:
        operands = [self.parse_not()]
        while (tok := self.peek()) and tok.kind == "and":
            self.next()
            operands.append(self.parse_not())
        return operands[0] if len(operands) == 1 else BoolOp("and", tuple(operands))

    def parse_not(self) -> Expr:
        if (tok := self.peek()) and tok.kind == "not":
            self.next()
            return Not(self.parse_not())
        return self.parse_primary()

    def parse_primary(self) -> Expr:
        tok = self.peek()
        if tok is None:
            raise ExpressionError("expression ended early", self.source, len(self.source))
        if tok.kind == "(":
            self.next()
            inner = self.parse_or()
            self.expect(")")
            return inner
        return self.parse_comparison()

    def parse_comparison(self) -> Comparison:
        left = self.next()
        if left.kind != "ident":
            raise ExpressionError(
                f"comparison must start with a signal name, found {left.value!r}",
                self.source, left.pos,
            )
        op_tok = self.next()
        if op_tok.kind == "op":
            op = str(op_tok.value)
        elif op_tok.kind == "in":
            op = "in"
        else:
            raise ExpressionError(
                f"expected a comparison operator after {left.value!r}, found {op_tok.value!r}",
                self.source, op_tok.pos,
            )
        right = self.parse_operand(require_list=(op == "in"))
        return Comparison(Identifier(str(left.value)), op, right)

    def parse_operand(self, *, require_list: bool) -> Literal | ListLiteral:
        tok = self.next()
        if tok.kind == "[":
            items: list[Any] = []
            if (nxt := self.peek()) and nxt.kind == "]":
                self.next()
                raise ExpressionError("empty list is not a valid operand", self.source, tok.pos)
            while True:
                items.append(self._scalar(self.next()))
                sep = self.next()
                if sep.kind == "]":
                    break
                if sep.kind != ",":
                    raise ExpressionError(
                        f"expected ',' or ']', found {sep.value!r}", self.source, sep.pos
                    )
            return ListLiteral(tuple(items))
        if require_list:
            raise ExpressionError("'in' requires a list operand", self.source, tok.pos)
        return Literal(self._scalar(tok))

    def _scalar(self, tok: Token) -> Any:
        if tok.kind in ("number", "string"):
            return tok.value
        if tok.kind == "true":
            return True
        if tok.kind == "false":
            return False
        raise ExpressionError(
            f"expected a number, quoted string, true or false — found {tok.value!r}",
            self.source, tok.pos,
        )


_ASSIGNMENT_RE = re.compile(
    r"^(?P<target>[a-z][a-z0-9_]*) = (?P<value>true|false|-?\d+(?:\.\d+)?|'[^']*')$"
)


def parse(source: str) -> Expr:
    """Parse a boolean expression. Raises ExpressionError with a user-facing message."""
    return _Parser(source).parse()


def parse_assignment(source: str) -> tuple[str, Any]:
    """Parse a rule `then` clause: `<identifier> = <literal>`."""
    m = _ASSIGNMENT_RE.match(source)
    if not m:
        raise ExpressionError(
            "a rule action must be exactly `<name> = <literal>`", source, 0
        )
    raw = m.group("value")
    if raw == "true":
        value: Any = True
    elif raw == "false":
        value = False
    elif raw.startswith("'"):
        value = raw[1:-1]
    else:
        value = float(raw) if "." in raw else int(raw)
    return m.group("target"), value


def walk(node: Expr) -> Iterator[Expr]:
    yield node
    if isinstance(node, Not):
        yield from walk(node.operand)
    elif isinstance(node, BoolOp):
        for operand in node.operands:
            yield from walk(operand)


def identifiers(node: Expr) -> set[str]:
    """Every signal name referenced by the expression."""
    return {n.left.name for n in walk(node) if isinstance(n, Comparison)}
