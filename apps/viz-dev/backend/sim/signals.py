"""Logical signal registry.

The interpreter never names a database column in its own source. It resolves every identifier
through `schema/signals.json`, keyed by the logical names a graph declares in `data_bindings`.
That is what keeps this package free of DGP vocabulary while still reading DGP-produced
columns — see DATA_MODEL.md §1. Adding a signal is a data change, not a code change.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

SCHEMA_DIR = Path(__file__).resolve().parents[2] / "schema"

Context = Literal["score", "expression", "selector"]


class UnknownSignal(KeyError):
    """Raised when an identifier resolves to nothing. Message is user-facing."""

    def __init__(self, name: str, available: list[str]) -> None:
        near = [a for a in available if a.split(".")[0] == name.split(".")[0]]
        hint = f" Did you mean one of: {', '.join(sorted(near)[:6])}?" if near else ""
        super().__init__(f"unknown signal {name!r}.{hint}")
        self.name = name


class SignalContextError(ValueError):
    """Raised when a signal is real but not permitted in the place it was used."""


@dataclass(frozen=True)
class Signal:
    name: str
    kind: str                      # bound | derived | runtime
    type: str
    usable_in: tuple[Context, ...]
    normalise: dict[str, Any] | None
    spec: dict[str, Any]           # the raw entry; column names live here, not in code

    @property
    def scoreable(self) -> bool:
        return "score" in self.usable_in and self.normalise is not None


@lru_cache(maxsize=1)
def registry() -> dict[str, Signal]:
    raw = json.loads((SCHEMA_DIR / "signals.json").read_text())
    out: dict[str, Signal] = {}
    for name, spec in raw["signals"].items():
        out[name] = Signal(
            name=name,
            kind=spec["kind"],
            type=spec["type"],
            usable_in=tuple(spec.get("usable_in", ["expression"])),
            normalise=spec.get("normalise"),
            spec=spec,
        )
    return out


def resolve(name: str, context: Context, *, locals_: frozenset[str] = frozenset()) -> Signal | None:
    """Resolve an identifier in three scopes, in order.

    1. decision-local outputs (`escalate`, `docs_complete`) — passed in as `locals_`
    2. the registry

    Returns None for a local. Raises UnknownSignal or SignalContextError otherwise.
    """
    if name in locals_:
        return None
    reg = registry()
    signal = reg.get(name)
    if signal is None:
        raise UnknownSignal(name, list(reg))
    if context not in signal.usable_in:
        raise SignalContextError(
            f"signal {name!r} may be used in {', '.join(signal.usable_in)} "
            f"but was used in a {context}"
        )
    return signal
