#!/usr/bin/env python3
"""Write the seeded dataset out as a contract-conforming CSV export.

Two jobs. It proves the round-trip — export, re-import through the CSV adapter, and the
prototype runs on the result — and it is the template to hand a forwarder when asking for
data: "export these columns, hash nothing, we hash on ingest."

    python tools/export_contract.py --out /tmp/export --limit 50
"""

from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))

from adapters.csv_import import BITEMPORAL_MAP, COLUMN_MAP, EVENT_MAP  # noqa: E402
from sim.dataset import load  # noqa: E402


def export(out: Path, limit: int | None) -> tuple[int, int]:
    data = load()
    n = data.n if limit is None else min(limit, data.n)
    out.mkdir(parents=True, exist_ok=True)

    header = list(COLUMN_MAP)
    for contract_field in BITEMPORAL_MAP:
        header += [
            f"{contract_field}__value",
            f"{contract_field}__valid_from",
            f"{contract_field}__recorded_at",
        ]

    def cell(column: str, row: int) -> str:
        if column not in data.columns:
            return ""
        value = data.columns[column][row]
        if hasattr(value, "astype") and str(value.dtype).startswith("datetime"):
            return str(value) + "Z"
        text = str(value)
        return text + "Z" if column.endswith("_utc") and "T" in text else text

    with (out / "shipments.csv").open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        for row in range(n):
            record = [cell(COLUMN_MAP[f], row) for f in COLUMN_MAP]
            for _field, (value_col, valid_col, recorded_col, _age) in BITEMPORAL_MAP.items():
                record += [cell(value_col, row), cell(valid_col, row), cell(recorded_col, row)]
            writer.writerow(record)

    shipment_ids = {str(data.columns["shipment_id"][i]) for i in range(n)}
    events = 0
    with (out / "events.csv").open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(
            ["event_id", "shipment_id", "event_type", "event_code",
             "event_classifier", "event_date_time", "document_type_code", "description"]
        )
        import sqlite3

        from sim.dataset import DB_PATH

        conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
        try:
            # explicit column order: `SELECT *` returns the table's order, which is not the
            # contract's, and silently transposes description with document_type_code
            for row in conn.execute(
                "SELECT event_id, shipment_id, event_type, event_code, event_classifier, "
                "event_date_time_utc, document_type_code, description FROM events"
            ):
                if row[1] in shipment_ids:
                    writer.writerow(row)
                    events += 1
        finally:
            conn.close()
    return n, events


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--limit", type=int, default=None)
    args = parser.parse_args()
    shipments, events = export(args.out, args.limit)
    print(f"wrote {shipments} shipments and {events} events to {args.out}")
    print(f"re-import with:  VOS_ADAPTER=csv_import VOS_CSV_DIR={args.out} make dev")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
