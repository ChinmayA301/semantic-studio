"""The per-shipment vectors must sum to the aggregates the panel displays.

`sim.metrics.series` exists so the grading harness can resample shipments. That only means
anything if the vector being resampled is the *same* quantity the delta panel reports. If
`series["doc_holds"]` counted a slightly different predicate than `compute()["doc_holds"]`, the
confidence interval would be a correct interval around the wrong number — a failure that would
be invisible on screen, because both figures would look perfectly reasonable on their own.

So: for every graded metric, on every partition, the vector sums to the aggregate.
"""

from __future__ import annotations

import pytest

from app.grading.forecast import GRADED
from app.overlay import seed_graphs
from sim.compile import compile_graph
from sim.dataset import load
from sim.interpret import run
from sim.metrics import SERIES, compute, series

PARTITIONS = (None, "history", "holdout")


@pytest.fixture(scope="module")
def data():
    return load()


@pytest.mark.parametrize("capability_id", sorted(seed_graphs()))
@pytest.mark.parametrize("partition", PARTITIONS, ids=lambda p: p or "full")
def test_each_vector_sums_to_its_aggregate(capability_id: str, partition, data) -> None:
    graph = seed_graphs()[capability_id]
    result = run(compile_graph(graph), data, partition)
    vectors = series(result)
    aggregates = compute(result, data, partition)

    for name in SERIES:
        total = sum(vectors[name])
        expected = aggregates[name]["value"]
        # compute() rounds demurrage_cost for display; compare at that precision
        assert round(total, 2) == pytest.approx(expected, abs=0.01), (
            f"{capability_id}/{partition or 'full'}: series[{name}] sums to {total}, "
            f"but compute() reports {expected}"
        )


@pytest.mark.parametrize("capability_id", sorted(seed_graphs()))
def test_every_vector_has_one_entry_per_shipment(capability_id: str, data) -> None:
    """A resampler drawing indices into these lists assumes they are all the same length and
    aligned to the same shipments."""
    result = run(compile_graph(seed_graphs()[capability_id]), data, "holdout")
    vectors = series(result)
    for name, column in vectors.items():
        assert len(column) == len(result.runs), name


def test_every_graded_metric_has_a_vector() -> None:
    """The grading harness iterates GRADED; a metric in that tuple with no vector would fail
    at request time rather than here."""
    assert set(GRADED) <= set(SERIES), set(GRADED) - set(SERIES)


def test_the_drift_check_would_actually_catch_drift(data) -> None:
    """Prove the comparison is real: perturb one vector and the sum must stop matching."""
    graph = seed_graphs()["cap.freight.exception.documentation_late"]
    result = run(compile_graph(graph), data, "holdout")
    vectors = series(result)
    aggregates = compute(result, data, "holdout")

    tampered = list(vectors["doc_holds"])
    tampered[0] += 1
    assert sum(tampered) != aggregates["doc_holds"]["value"]
