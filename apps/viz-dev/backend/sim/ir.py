"""The Workflow IR — the artifact that is actually executed.

The interpreter runs THIS, not the intent graph. That indirection is the whole reason Level 9's
Workflow IR pane can be badged `Executed` rather than being a decorative code sample: the text
on screen is the text that produced the numbers on the previous screen, and the `Verify` button
re-runs the simulation from exactly that text.

Which imposes a hard constraint on this module: **the IR must be pure data**. No closures, no
lambdas, nothing that survives in memory but not in YAML. Anything needed for execution that
cannot be serialised is built by `prepare()` at load time, from the serialised form, so a
round-tripped IR and an in-memory one are the same program.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

import yaml

IR_VERSION = 1


def _prune(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _prune(v) for k, v in value.items() if v not in (None, [], {})}
    if isinstance(value, list):
        return [_prune(v) for v in value]
    return value


@dataclass
class SignalRead:
    """One input to a decision, with everything the interpreter needs already resolved."""

    signal: str
    weight: float
    normalised_weight: float
    direction: str
    normalise: dict[str, Any] | None = None
    freshness_sla_hours: float | None = None
    on_breach: str | None = None


@dataclass
class Rule:
    id: str
    guard: str
    target: str
    value: Any
    authoritative: bool = False


@dataclass
class PolicyCheck:
    """An invariant that must hold when this step executes.

    Compiled onto every node the policy names in `enforced_at`, so the interpreter can evaluate
    it without seeing the graph — and so a policy is something the run can violate rather than
    a sentence nobody checks.
    """

    id: str
    guard: str
    statement: str


@dataclass
class Transition:
    to: str
    guard: str | None = None
    label: str | None = None


@dataclass
class Step:
    id: str
    kind: str
    label: str
    at_hb: float | None = None
    next: list[Transition] = field(default_factory=list)
    policy_checks: list[PolicyCheck] = field(default_factory=list)

    # decision-only
    output: str | None = None
    reads: list[SignalRead] = field(default_factory=list)
    rules: list[Rule] = field(default_factory=list)
    threshold_key: str | None = None
    threshold_value: float | None = None
    confidence_below: float | None = None
    confidence_action: str | None = None
    fallback_on: str | None = None
    fallback_action: str | None = None

    # action / human_task-only
    addressed_to: str | None = None
    requests: list[str] = field(default_factory=list)
    system: str | None = None
    role: str | None = None


@dataclass
class WorkflowIR:
    ir_version: int
    capability_id: str
    intent_version: int
    entry: str
    steps: list[Step]
    trigger_signal: str
    trigger_condition: str | None = None
    #: logical -> {sla_hours, on_breach, staleness_condition} for freshness checks at run time
    bindings: dict[str, dict[str, Any]] = field(default_factory=dict)

    def step(self, step_id: str) -> Step:
        for candidate in self.steps:
            if candidate.id == step_id:
                return candidate
        raise KeyError(step_id)

    def to_dict(self) -> dict[str, Any]:
        """Pruned of empty fields.

        This text is what Level 9 displays, so a wall of `null` would make the pane read as
        machine spew rather than as something a person can check against the canvas. Pruning is
        safe for the round trip because every omitted key has a dataclass default — asserted by
        test_the_ir_round_trips_through_yaml.
        """
        return _prune(asdict(self))

    def to_yaml(self) -> str:
        """Stable, readable, and the exact text Level 9 shows."""
        return yaml.safe_dump(self.to_dict(), sort_keys=False, width=100, allow_unicode=True)

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> WorkflowIR:
        steps = []
        for step in raw["steps"]:
            data = dict(step)
            data["next"] = [Transition(**t) for t in step.get("next", [])]
            data["reads"] = [SignalRead(**r) for r in step.get("reads", [])]
            data["rules"] = [Rule(**r) for r in step.get("rules", [])]
            data["policy_checks"] = [PolicyCheck(**c) for c in step.get("policy_checks", [])]
            steps.append(Step(**data))
        return cls(
            ir_version=raw["ir_version"],
            capability_id=raw["capability_id"],
            intent_version=raw["intent_version"],
            entry=raw["entry"],
            steps=steps,
            trigger_signal=raw["trigger_signal"],
            trigger_condition=raw.get("trigger_condition"),
            bindings=raw.get("bindings", {}),
        )

    @classmethod
    def from_yaml(cls, text: str) -> WorkflowIR:
        raw = yaml.safe_load(text)
        if raw.get("ir_version") != IR_VERSION:
            raise ValueError(f"unsupported ir_version {raw.get('ir_version')!r}")
        return cls.from_dict(raw)
