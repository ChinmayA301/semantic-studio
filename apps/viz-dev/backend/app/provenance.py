"""Provenance is a type, not a convention.

Every number crossing the API boundary is wrapped, with the badge chosen at the point the value
is produced rather than at the point it is rendered. A metric that cannot state its formula and
its row count is not displayed at all.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

Badge = Literal["Computed", "Executed", "Estimated", "Mock"]


class Provenanced(BaseModel):
    """A value plus where it came from. Rendered only by <Provenance> on the client."""

    value: Any
    badge: Badge
    formula: str | None = Field(
        default=None, description="Human-readable definition, shown in the `?` popover."
    )
    numerator: float | None = None
    denominator: float | None = None
    n: int | None = Field(default=None, description="Rows the value was computed over.")
    basis: str | None = Field(
        default=None,
        description="Which population, e.g. 'full dataset · 2,000 shipments'. Never omitted "
                    "for a Computed metric — ambiguity about population loses reviewers.",
    )
    unit: str | None = None


def computed(
    value: Any,
    *,
    formula: str,
    n: int,
    basis: str,
    numerator: float | None = None,
    denominator: float | None = None,
    unit: str | None = None,
) -> Provenanced:
    return Provenanced(
        value=value, badge="Computed", formula=formula, numerator=numerator,
        denominator=denominator, n=n, basis=basis, unit=unit,
    )


def mock(value: Any, *, formula: str | None = None) -> Provenanced:
    return Provenanced(value=value, badge="Mock", formula=formula)
