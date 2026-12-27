"""Executes the Workflow IR. Never the intent graph.

That distinction is the point. `Level 9` shows the IR and badges it `Executed`, and the `Verify`
button re-runs from the displayed YAML — both of which are only true claims because this module
cannot see the graph at all.

Determinism is structural. There are no random draws here, no clock reads, no dict-ordering
dependencies: the same IR over the same rows produces byte-identical output, which is asserted
rather than assumed.

Time is `hb` — hours before actual arrival. It runs DOWNWARDS: larger hb is earlier.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from sim import effects
from sim.dataset import Dataset
from sim.expr import BoolOp, Comparison, Expr, ListLiteral, Literal, Not, parse
from sim.ir import Step, WorkflowIR
from sim.signals import SCHEMA_DIR, registry
from sim.world import Outcome, resolve_outcome

MAX_STEPS = 64  # the graph is acyclic; this only bounds a malformed IR from Break-it


@lru_cache(maxsize=1)
def _documents() -> dict[str, dict[str, str]]:
    raw = json.loads((SCHEMA_DIR / "signals.json").read_text())
    return {k: v for k, v in raw["documents"].items() if not k.startswith("$")}


@dataclass
class StepRecord:
    step_id: str
    label: str
    kind: str
    at_hb: float | None
    status: str = "ok"
    detail: dict[str, Any] = field(default_factory=dict)


@dataclass
class ShipmentRun:
    shipment_id: str
    path: list[str]
    steps: list[StepRecord]
    outcome: Outcome
    triggered: bool = True
    outreach: int = 0
    wasted_outreach: int = 0
    #: asks made while at least one requested document did not yet exist
    premature_outreach: int = 0
    escalated: bool = False
    documents_obtained: dict[str, float] = field(default_factory=dict)
    #: policy id -> the step at which its invariant did not hold
    policy_violations: dict[str, str] = field(default_factory=dict)

    @property
    def doc_hold(self) -> bool:
        return self.outcome.blocked_by_documents


@dataclass
class RunResult:
    capability_id: str
    intent_version: int
    runs: list[ShipmentRun]

    def by_id(self, shipment_id: str) -> ShipmentRun:
        for run in self.runs:
            if run.shipment_id == shipment_id:
                return run
        raise KeyError(shipment_id)


class Context:
    """One shipment's state during one run. The only thing an expression can see."""

    __slots__ = ("row", "now_hb", "received", "locals", "counters", "notes")

    def __init__(self, row: dict[str, Any], now_hb: float) -> None:
        self.row = row
        self.now_hb = now_hb
        # document -> hb at which it is in hand, as this run has produced it so far
        self.received: dict[str, float] = dict(row["_natural_sent"])
        self.locals: dict[str, Any] = {}
        self.counters: dict[str, int] = {"outreach": 0}
        self.notes: list[str] = []

    def received_by_now(self, doc: str) -> bool:
        return self.received[doc] >= self.now_hb

    def get(self, name: str) -> Any:
        if name in self.locals:
            return self.locals[name]

        signal = registry().get(name)
        if signal is None:
            raise KeyError(f"unknown signal {name!r}")
        spec = signal.spec
        derive = spec.get("derive")

        if derive == "counter":
            return self.counters.get(spec["counter"], 0)
        if derive == "received_at":
            value = self.received_by_now(spec["doc"])
            return (not value) if spec.get("negate") else value
        if derive == "count_missing_at":
            return float(sum(1 for d in _documents() if not self.received_by_now(d)))
        if derive == "fraction_received_at":
            docs = _documents()
            return sum(1 for d in docs if self.received_by_now(d)) / len(docs)
        if derive == "hours_to":
            return self.now_hb - self.row[f"__hb::{spec['column']}"]
        if derive == "status_as_of":
            return self.row["__export_status"]
        if derive == "column_lt":
            return self.row[spec["column"]] < float(spec["value"])
        if derive == "column_gt":
            return self.row[spec["column"]] > float(spec["value"])
        if derive == "demurrage_headroom":
            return self.row["__headroom"]
        return self.row[spec["column"]]


_COMPARE = {
    "==": lambda a, b: a == b,
    "!=": lambda a, b: a != b,
    "<": lambda a, b: a < b,
    "<=": lambda a, b: a <= b,
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
}


def evaluate(node: Expr, ctx: Context) -> bool:
    if isinstance(node, BoolOp):
        if node.op == "and":
            return all(evaluate(o, ctx) for o in node.operands)
        return any(evaluate(o, ctx) for o in node.operands)
    if isinstance(node, Not):
        return not evaluate(node.operand, ctx)
    if isinstance(node, Comparison):
        left = ctx.get(node.left.name)
        if isinstance(node.right, ListLiteral):
            return left in node.right.items
        right = node.right.value
        if isinstance(right, bool):
            left = bool(left)
        return bool(_COMPARE[node.op](left, right))
    raise TypeError(type(node).__name__)


@lru_cache(maxsize=512)
def _compiled(source: str) -> Expr:
    """Parsed once per distinct expression, reused across all 2,000 shipments."""
    return parse(source)


def _normalise(value: Any, spec: dict[str, Any] | None) -> float:
    if spec is None:
        return float(bool(value))
    method = spec["method"]
    if method == "boolean":
        return 1.0 if value else 0.0
    if method == "identity_unit":
        return max(0.0, min(1.0, float(value)))
    lo, hi = float(spec["lo"]), float(spec["hi"])
    return max(0.0, min(1.0, (float(value) - lo) / (hi - lo))) if hi > lo else 0.0


def _run_decision(step: Step, ctx: Context, ir: WorkflowIR) -> StepRecord:
    record = StepRecord(step.step_id if hasattr(step, "step_id") else step.id,
                        step.label, step.kind, step.at_hb)

    stale: list[str] = []
    for read in step.reads:
        binding = ir.bindings.get(read.signal)
        if binding and binding["sla_hours"] is not None:
            age = ctx.row["__age"].get(read.signal)
            if age is not None and age > binding["sla_hours"]:
                stale.append(read.signal)

    fallback_applied = None
    if step.fallback_on and stale:
        for signal in stale:
            condition = ir.bindings.get(signal, {}).get("staleness_condition")
            if condition and condition == step.fallback_on:
                fallback_applied = signal
                break

    contributions = []
    score = 0.0
    for read in step.reads:
        served = ctx.get(read.signal)
        raw = served
        if fallback_applied == read.signal:
            raw = ctx.row["__lane_median"].get(read.signal, raw)
        unit = _normalise(raw, read.normalise)
        if read.direction == "higher_decreases":
            unit = 1.0 - unit
        contribution = unit * read.normalised_weight
        score += contribution
        binding = ir.bindings.get(read.signal, {})
        age = ctx.row["__age"].get(read.signal)
        contributions.append({
            "signal": read.signal, "raw": raw, "normalised": round(unit, 4),
            "weight": read.normalised_weight, "contribution": round(contribution, 4),
            "direction": read.direction,
            # everything the why panel needs to descend intent rather than a stack
            "stale": read.signal in stale,
            "age_hours": round(age, 1) if age is not None else None,
            "sla_hours": binding.get("sla_hours"),
            "on_breach": binding.get("on_breach"),
            "staleness_condition": binding.get("staleness_condition"),
            "substituted": fallback_applied == read.signal,
            "served": served,
        })

    # What the score would have been had the declared fallback fired. This is what turns
    # "the stale binding is the likely root cause" from an assertion into a checkable claim:
    # if substituting the lane median does not flip the decision, the staleness contributed
    # but did not decide, and the panel has to say so.
    counterfactual: dict[str, Any] | None = None
    if stale and fallback_applied is None:
        alternative = 0.0
        for read in step.reads:
            value = ctx.get(read.signal)
            if read.signal in stale:
                value = ctx.row["__lane_median"].get(read.signal, value)
            unit = _normalise(value, read.normalise)
            if read.direction == "higher_decreases":
                unit = 1.0 - unit
            alternative += unit * read.normalised_weight
        threshold = step.threshold_value or 0.0
        counterfactual = {
            "score_if_fallback_applied": round(alternative, 4),
            "would_flip": (alternative >= threshold) != (score >= threshold),
            "substituted": stale,
            "action": step.fallback_action,
        }

    decided = score >= (step.threshold_value or 0.0)
    authoritative_rule = None
    for rule in step.rules:
        if evaluate(_compiled(rule.guard), ctx):
            if rule.authoritative:
                decided = bool(rule.value)
                authoritative_rule = rule.id
                break

    ctx.locals[step.output or "decision"] = decided
    record.detail = {
        "score": round(score, 4),
        "threshold": step.threshold_value,
        "threshold_key": step.threshold_key,
        "output": step.output,
        "decided": decided,
        "contributions": contributions,
        "stale_signals": stale,
        "authoritative_rule": authoritative_rule,
        "fallback_applied": fallback_applied,
        "fallback_declared_on": step.fallback_on,
        "counterfactual": counterfactual,
    }
    if stale and fallback_applied is None:
        record.status = "warning"
        # the seeded defect surfaces here rather than being narrated: the binding went stale,
        # a fallback is declared, and it is keyed on a condition that did not occur
        record.detail["unhandled_staleness"] = stale
    return record


def _run_outreach(step: Step, ctx: Context) -> StepRecord:
    record = StepRecord(step.id, step.label, step.kind, step.at_hb)
    if step.addressed_to != "shipper":
        record.detail = {"addressed_to": step.addressed_to, "no_effect": True}
        return record

    observed = float(ctx.row["__responsiveness"])
    human = step.kind == "human_task"
    lag = effects.human_chase_lag_hours() if human else effects.response_lag_hours(observed)
    ignored = (not human) and effects.ignores_first_ask(observed) and ctx.counters["outreach"] == 0

    ctx.counters["outreach"] += 1
    wanted = [d for d in _documents() if not ctx.received_by_now(d)]

    obtained, not_yet_in_existence = [], []
    for doc in wanted:
        exists = ctx.row["_exists"][doc]
        if exists < ctx.now_hb:
            # The document does not exist at the moment of the ask. That does NOT make the ask
            # useless: a shipper chased for a certificate still pending clearance sends it when
            # it clears, which the response model handles by never letting a document arrive
            # before it exists. Skipping here instead made an EARLIER check score worse than a
            # later one, which is backwards and would have inverted the headline.
            not_yet_in_existence.append(doc)
        if ignored:
            continue
        landed = effects.obtained_hb(
            exists_hb=exists, sent_hb=ctx.received[doc],
            chase_at_hb=ctx.now_hb, lag_hours=lag,
        )
        if landed > ctx.received[doc]:
            ctx.received[doc] = landed
            obtained.append(doc)

    record.detail = {
        "addressed_to": step.addressed_to,
        "observed_responsiveness": round(observed, 4),
        "response_lag_hours": round(lag, 2),
        "ignored_first_ask": ignored,
        "requested": wanted,
        "obtained": obtained,
        "not_yet_in_existence": not_yet_in_existence,
        "bought_nothing": bool(wanted) and not obtained,
    }
    if wanted and not obtained:
        record.status = "warning"
    return record


def _pick_transition(step: Step, ctx: Context) -> str | None:
    for transition in step.next:
        if transition.guard is None or evaluate(_compiled(transition.guard), ctx):
            return transition.to
    return None


def _untouched(row: dict[str, Any]) -> ShipmentRun:
    """A shipment the trigger did not select. The capability never runs, so the documents
    arrive whenever the shipper would have sent them and the outcome follows from that.

    It still gets an outcome, and still counts in every denominator. Dropping non-triggered
    shipments from the population would make baseline and candidate incomparable the moment a
    trigger changed — which is exactly the edit the demo makes.
    """
    outcome = resolve_outcome(
        last_document_hb=min(row["_natural_sent"].values()),
        broker_lag=row["__broker_lag"], customs_processing=row["__cbp"],
        exam_hold=row["__exam"], pga_hold=row["__pga"],
        discharge_lag=row["__discharge_lag"], appointment_lag=row["__appointment_lag"],
        free_days=row["__free_days"], port_factor=row["__port_factor"],
    )
    return ShipmentRun(
        shipment_id=row["__id"], path=[], steps=[], outcome=outcome, triggered=False,
        documents_obtained=dict(row["_natural_sent"]),
    )


def run_one(ir: WorkflowIR, row: dict[str, Any]) -> ShipmentRun:
    if ir.trigger_condition:
        probe = Context(row, now_hb=0.0)
        if not evaluate(_compiled(ir.trigger_condition), probe):
            return _untouched(row)

    ctx = Context(row, now_hb=0.0)
    path: list[str] = []
    records: list[StepRecord] = []
    escalated = False
    outreach = 0
    wasted = 0
    premature = 0
    violations: dict[str, str] = {}

    current: str | None = ir.entry
    guard = 0
    while current is not None and guard < MAX_STEPS:
        guard += 1
        step = ir.step(current)
        ctx.now_hb = float(step.at_hb) if step.at_hb is not None else ctx.now_hb
        path.append(step.id)

        if step.kind == "decision":
            record = _run_decision(step, ctx, ir)
        elif step.kind in ("action", "human_task"):
            record = _run_outreach(step, ctx)
            if record.detail.get("addressed_to") == "shipper":
                outreach += 1
                detail = record.detail
                # Wasted = the ask moved no document's arrival time. Measured, not assumed:
                # an ask can be answered late and still help, and an ask can be answered
                # promptly and change nothing because the document was coming anyway.
                if detail["bought_nothing"]:
                    wasted += 1
                if detail["not_yet_in_existence"]:
                    premature += 1
            if step.kind == "human_task":
                escalated = True
        else:
            record = StepRecord(step.id, step.label, step.kind, step.at_hb)

        for check in step.policy_checks:
            if not evaluate(_compiled(check.guard), ctx):
                violations.setdefault(check.id, step.id)
                record.detail.setdefault("policy_violations", []).append(check.id)
                if record.status == "ok":
                    record.status = "warning"

        records.append(record)
        current = _pick_transition(step, ctx)

    last_document_hb = min(ctx.received.values())
    outcome = resolve_outcome(
        last_document_hb=last_document_hb,
        broker_lag=row["__broker_lag"],
        customs_processing=row["__cbp"],
        exam_hold=row["__exam"],
        pga_hold=row["__pga"],
        discharge_lag=row["__discharge_lag"],
        appointment_lag=row["__appointment_lag"],
        free_days=row["__free_days"],
        port_factor=row["__port_factor"],
    )
    return ShipmentRun(
        shipment_id=row["__id"], path=path, steps=records, outcome=outcome,
        outreach=outreach, wasted_outreach=wasted, premature_outreach=premature,
        escalated=escalated, policy_violations=violations,
        documents_obtained=dict(ctx.received),
    )


def run(ir: WorkflowIR, data: Dataset, partition: str | None = None) -> RunResult:
    from sim.rows import build_rows

    rows = build_rows(data, partition)
    return RunResult(
        capability_id=ir.capability_id,
        intent_version=ir.intent_version,
        runs=[run_one(ir, row) for row in rows],
    )
