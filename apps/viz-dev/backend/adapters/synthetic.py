"""The seeded generator, behind the adapter interface.

Reads the committed SQLite database. Does not import `seedgen` — the isolation boundary in
DATA_MODEL.md §1 covers the adapter too, so this loads the *output* of the generator rather
than running it.
"""

from __future__ import annotations

from sim.dataset import Dataset, load as load_seed


class SyntheticAdapter:
    name = "synthetic"

    def load(self) -> Dataset:
        return load_seed()
