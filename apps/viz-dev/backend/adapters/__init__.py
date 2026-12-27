"""Where the data comes from — exactly two implementations, chosen by env var.

    VOS_ADAPTER=synthetic   (default) the seeded generator
    VOS_ADAPTER=csv_import  a CSV export conforming to contracts/shipment_events.schema.json

A forwarder handing over a CSV export must be enough to run the whole prototype. That is the
point of this package: it is the single file that changes when the synthetic seed is swapped
for real operational data, and nothing downstream of `load()` knows which one it got.

The adapter boundary is also where identifiers get hashed. Nothing unhashed reaches storage —
see DATA_HANDLING.md.
"""

from __future__ import annotations

import os
from typing import Protocol

from sim.dataset import Dataset


class Adapter(Protocol):
    name: str

    def load(self) -> Dataset:
        """Return a Dataset conforming to the contract. Raises on any violation."""
        ...


def get_adapter(name: str | None = None) -> Adapter:
    selected = name or os.environ.get("VOS_ADAPTER", "synthetic")
    if selected == "synthetic":
        from adapters import synthetic

        return synthetic.SyntheticAdapter()
    if selected == "csv_import":
        from adapters import csv_import

        return csv_import.CsvAdapter()
    raise ValueError(
        f"unknown adapter {selected!r}; expected 'synthetic' or 'csv_import'. "
        f"Adding a third means writing one that satisfies the same contract."
    )
