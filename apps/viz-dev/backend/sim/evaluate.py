"""Vectorised evaluation of the expression grammar over the seeded population.

Selector context only, for now. `t_hb: "now"` signals — the ones a decision node reads at its own
execution time — raise `RuntimeClockRequired` until the interpreter exists at M6 and can supply a
clock. Failing loudly beats silently substituting arrival time and quietly changing what a
behavior test means.

Same parser, same registry, same grammar as everything else. Evaluation is elementwise over
numpy arrays, so a rule over 2,000 shipments is one pass.
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

import numpy as np

from sim import world
from sim.dataset import Dataset
from sim.expr import BoolOp, Comparison, Expr, ListLiteral, Literal, Not, parse
from sim.signals import SCHEMA_DIR, Signal, registry


class RuntimeClockRequired(NotImplementedError):
    """The signal is evaluated relative to a node's execution time, which selectors do not have."""


@lru_cache(maxsize=1)
def _documents() -> dict[str, dict[str, str]]:
    raw = json.loads((SCHEMA_DIR / "signals.json").read_text())
    return {k: v for k, v in raw["documents"].items() if not k.startswith("$")}


def _received_mask(data: Dataset, doc: str, t_hb: float) -> np.ndarray:
    """True where the document had been volunteered by time `t_hb` (larger hb = earlier)."""
    sent = data.column(_documents()[doc]["sent_column"])
    return sent >= t_hb


def resolve_value(signal: Signal, data: Dataset) -> np.ndarray:
    """Signal -> a value per shipment. Column names come from the registry, never from here."""
    spec = signal.spec
    derive = spec.get("derive")

    if signal.kind == "bound" or derive == "passthrough":
        return data.column(spec["column"])

    if derive in ("count_missing_at", "fraction_received_at", "received_at"):
        t_hb = spec.get("t_hb")
        if t_hb == "now":
            raise RuntimeClockRequired(
                f"{signal.name!r} is evaluated at a node's execution time; "
                f"available from M6 when the interpreter supplies a clock"
            )
        t = float(t_hb)
        if derive == "received_at":
            got = _received_mask(data, spec["doc"], t)
            return ~got if spec.get("negate") else got
        received = np.vstack([_received_mask(data, d, t) for d in _documents()])
        if derive == "count_missing_at":
            return (~received).sum(axis=0).astype(np.float64)
        return received.mean(axis=0)

    if derive == "column_lt":
        return data.column(spec["column"]) < float(spec["value"])
    if derive == "column_gt":
        return data.column(spec["column"]) > float(spec["value"])

    if derive == "demurrage_headroom":
        cols = spec["columns"]
        return world.demurrage_headroom_hours(
            **{key: data.column(column).astype(np.float64) for key, column in cols.items()}
        )

    if derive in ("hours_to", "counter", "status_as_of"):
        raise RuntimeClockRequired(
            f"{signal.name!r} needs the interpreter's clock or run state (M6)"
        )

    raise NotImplementedError(f"no derivation {derive!r} for signal {signal.name!r}")


_COMPARE = {
    "==": lambda a, b: a == b,
    "!=": lambda a, b: a != b,
    "<": lambda a, b: a < b,
    "<=": lambda a, b: a <= b,
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
}


def evaluate(node: Expr, data: Dataset) -> np.ndarray:
    """Evaluate a parsed expression to a boolean mask over the population."""
    if isinstance(node, BoolOp):
        masks = [evaluate(operand, data) for operand in node.operands]
        combine = np.logical_and if node.op == "and" else np.logical_or
        result = masks[0]
        for mask in masks[1:]:
            result = combine(result, mask)
        return result

    if isinstance(node, Not):
        return ~evaluate(node.operand, data)

    if isinstance(node, Comparison):
        signal = registry().get(node.left.name)
        if signal is None:
            raise KeyError(f"unknown signal {node.left.name!r}")
        left = resolve_value(signal, data)
        if isinstance(node.right, ListLiteral):
            return np.isin(left, np.array(node.right.items, dtype=object))
        right: Any = node.right.value
        if isinstance(right, bool) and left.dtype != bool:
            left = left.astype(bool)
        return _COMPARE[node.op](left, right)

    raise TypeError(f"cannot evaluate {type(node).__name__}")


def count(source: str, data: Dataset, partition: str | None = None) -> tuple[int, int]:
    """(matching, total) for an expression over a partition. Returns the denominator too,
    because a count without its denominator is not a `Computed` number."""
    mask = evaluate(parse(source), data)
    scope = data.mask(partition)
    return int((mask & scope).sum()), int(scope.sum())
