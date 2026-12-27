"""Behavior tests, declared in the graph and evaluated by the interpreter against real runs.

Why they should be trusted: they are not a separate assertion suite maintained alongside the
artifact — they are fields of the artifact, run against the same executed paths that produce the
metrics. A test cannot pass because someone forgot to update it.

`min_population` exists so a selector matching nothing cannot pass vacuously, which is the way
declarative test suites usually rot.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sim import evaluate as vector
from sim.dataset import Dataset
from sim.expr import parse
from sim.interpret import RunResult


@dataclass
class BehaviorOutcome:
    id: str
    description: str
    given: str
    passed: bool
    population: int
    failures: int
    reason: str | None = None
    example: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id, "description": self.description, "given": self.given,
            "passed": self.passed, "population": self.population, "failures": self.failures,
            "reason": self.reason, "example": self.example,
        }


def evaluate_all(
    graph: dict, result: RunResult, data: Dataset, partition: str | None = None
) -> list[BehaviorOutcome]:
    mask = data.mask(partition)
    ids = [str(v) for v, keep in zip(data.column("shipment_id"), mask, strict=True) if keep]
    paths = {run.shipment_id: run.path for run in result.runs}

    outcomes: list[BehaviorOutcome] = []
    for test in graph.get("behavior_tests", []):
        selected = vector.evaluate(parse(test["given"]), data)
        cohort = [
            shipment_id
            for shipment_id, chosen, keep in zip(ids, selected[mask], mask[mask], strict=True)
            if chosen and keep
        ]
        minimum = int(test.get("min_population", 1))

        if len(cohort) < minimum:
            outcomes.append(BehaviorOutcome(
                id=test["id"], description=test.get("description", ""), given=test["given"],
                passed=False, population=len(cohort), failures=0,
                reason=f"matched {len(cohort)} shipments, below the declared minimum of {minimum} "
                       f"— a test that selects nothing would otherwise pass vacuously",
            ))
            continue

        failures: list[str] = []
        for shipment_id in cohort:
            path = paths.get(shipment_id, [])
            if "expect_path" in test and path != test["expect_path"]:
                failures.append(shipment_id)
            elif not set(test.get("expect_path_contains", [])) <= set(path):
                failures.append(shipment_id)
            elif set(test.get("expect_path_excludes", [])) & set(path):
                failures.append(shipment_id)

        outcomes.append(BehaviorOutcome(
            id=test["id"], description=test.get("description", ""), given=test["given"],
            passed=not failures, population=len(cohort), failures=len(failures),
            reason=None if not failures else f"{len(failures)} of {len(cohort)} took another path",
            example=failures[0] if failures else None,
        ))
    return outcomes


def summarise(outcomes: list[BehaviorOutcome]) -> dict[str, Any]:
    passed = sum(1 for o in outcomes if o.passed)
    return {
        "passed": passed,
        "total": len(outcomes),
        "label": f"{passed}/{len(outcomes)} PASS",
        "all_passed": passed == len(outcomes),
        "tests": [o.to_dict() for o in outcomes],
    }
