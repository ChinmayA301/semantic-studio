#!/usr/bin/env python3
"""Regenerate every number in the demo script and diff it against the golden file.

    python tools/verify.py            # write golden/demo_results.json
    python tools/verify.py --check    # fail if anything moved

This is the answer to "you picked numbers that flatter the demo". Nothing spoken in the
walkthrough is written by hand: the script is data (`golden/demo_script.json`), the edits are
replayed through the same endpoints a visitor uses, and a figure that cannot be reproduced is a
red build rather than a surprise on stage.
"""

from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))

from app.api.edit import DecisionEdit, _apply  # noqa: E402
from app.api.simulate import series_for, simulate
from app.grading.forecast import grade_change  # noqa: E402
from app.diffengine.tiering import compute_tier  # noqa: E402
from app.overlay import next_version, seed_graphs  # noqa: E402
from sim.dataset import load  # noqa: E402

SCRIPT = REPO / "golden" / "demo_script.json"
GOLDEN = REPO / "golden" / "demo_results.json"

#: rounded before comparison, so a float's last bit cannot fail a build
PRECISION = 4


def _round(value: Any) -> Any:
    return round(value, PRECISION) if isinstance(value, float) else value


def _metrics(payload: dict) -> dict[str, Any]:
    return {name: _round(metric["value"]) for name, metric in payload["metrics"].items()}


def build() -> dict[str, Any]:
    script = json.loads(SCRIPT.read_text())
    capability_id = script["capability_id"]
    data = load()

    graph = copy.deepcopy(seed_graphs()[capability_id])
    baseline = simulate(graph)

    stages = [{
        "id": "baseline",
        "narration": script["baseline_note"],
        "intent_version": graph["intent_version"],
        "metrics": _metrics(baseline),
        "behavior_tests": baseline["behavior_tests"]["label"],
    }]

    for step in script["steps"]:
        edit = DecisionEdit.model_validate(step["edit"])
        before = copy.deepcopy(graph)
        graph = _apply(
            next_version(graph, change_note=edit.change_note, author="verify"), edit
        )
        tier = compute_tier(before, graph)
        graph["change_tier"] = tier.tier
        payload = simulate(graph)
        stages.append({
            "id": step["id"],
            "narration": step["narration"],
            "intent_version": graph["intent_version"],
            "tier": tier.tier,
            "metrics": _metrics(payload),
            "behavior_tests": payload["behavior_tests"]["label"],
        })

    first, last = stages[0]["metrics"], stages[-1]["metrics"]
    delta = {
        name: {
            "before": first[name],
            "after": last[name],
            "change": _round(last[name] - first[name]),
            "pct": _round((last[name] - first[name]) / first[name] * 100) if first[name] else None,
        }
        for name in first
    }

    # M20.1: the grading result is demo output too — the video script speaks "3 of 7" and
    # "5 of 7", so those have to regenerate from the seed like every other spoken figure.
    graded = grade_change(seed_graphs()[capability_id], graph, series_for)

    return {
        "grading": {
            "misses": graded["misses"],
            "graded": graded["graded"],
            "underpowered": graded["underpowered"],
            "rows": {
                row["metric"]: {
                    "forecast": row["forecast"],
                    "realized": row["realized"],
                    "ci_low": row["ci_low"],
                    "ci_high": row["ci_high"],
                    "grade": row["grade"],
                    "establishes_effect": row["establishes_effect"],
                }
                for row in graded["rows"]
            },
        },
        "dataset": {
            "seed": int(data.meta["seed"]),
            "n": data.n,
            "dgp_version": int(data.meta["dgp_version"]),
            "params_hash": data.meta["params_hash"],
        },
        "estimator": baseline["estimator"],
        "basis": baseline["basis"],
        "capability_id": capability_id,
        "stages": stages,
        "delta": delta,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    fresh = build()
    rendered = json.dumps(fresh, indent=2, sort_keys=True) + "\n"

    if not args.check:
        GOLDEN.write_text(rendered)
        print(f"wrote {GOLDEN.relative_to(REPO)}")
        for name, row in fresh["delta"].items():
            pct = f"{row['pct']:+.1f}%" if row["pct"] is not None else "—"
            print(f"  {name:22s} {row['before']:>12} → {row['after']:>12}  {pct:>8}")
        return 0

    if not GOLDEN.exists():
        print("golden/demo_results.json is missing — run `make verify`", file=sys.stderr)
        return 1
    if GOLDEN.read_text() != rendered:
        stored = json.loads(GOLDEN.read_text())
        print("demo numbers no longer reproduce:", file=sys.stderr)
        for name, row in fresh["delta"].items():
            was = stored.get("delta", {}).get(name, {})
            if was.get("after") != row["after"]:
                print(f"  {name}: golden {was.get('after')} vs current {row['after']}",
                      file=sys.stderr)
        print("If the change is intended, run `make verify` and commit the new golden file.",
              file=sys.stderr)
        return 1
    print("every demo number reproduces")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
