"""Read-only access to the committed seed database.

Loads every column generically — `SELECT *` — so this module names no physical column and the
logical→physical mapping stays in `schema/signals.json`. Rows are never mutated: candidate
graphs run against a session overlay of the *graph*, never of the data.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "seed.sqlite"


@dataclass(frozen=True)
class Dataset:
    columns: dict[str, np.ndarray]
    meta: dict[str, str]

    @property
    def n(self) -> int:
        return len(next(iter(self.columns.values())))

    def column(self, name: str) -> np.ndarray:
        try:
            return self.columns[name]
        except KeyError as exc:
            raise KeyError(
                f"column {name!r} is not in the seed database; "
                f"schema/signals.json points at a column that does not exist"
            ) from exc

    def mask(self, partition: str | None) -> np.ndarray:
        if partition in (None, "full"):
            return np.ones(self.n, dtype=bool)
        return self.columns["partition"] == partition


@lru_cache(maxsize=1)
def load(path: str | None = None) -> Dataset:
    db = Path(path) if path else DB_PATH
    if not db.exists():
        raise FileNotFoundError(f"{db} is missing — run `make seed`")

    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        cursor = conn.execute("SELECT * FROM shipments ORDER BY rowid")
        names = [d[0] for d in cursor.description]
        rows = cursor.fetchall()
        meta = dict(conn.execute("SELECT key, value FROM meta"))
    finally:
        conn.close()

    columns: dict[str, np.ndarray] = {}
    for i, name in enumerate(names):
        values: list[Any] = [r[i] for r in rows]
        sample = next((v for v in values if v is not None), None)
        if isinstance(sample, str) and sample.endswith("Z") and len(sample) == 20:
            columns[name] = np.array([v[:-1] for v in values], dtype="datetime64[s]")
        elif isinstance(sample, bool | int):
            columns[name] = np.array(values, dtype=np.int64)
        elif isinstance(sample, float):
            columns[name] = np.array(values, dtype=np.float64)
        else:
            columns[name] = np.array(values, dtype=object)

    return Dataset(columns=columns, meta=meta)
