"""Intent graph → Workflow IR.

Lowering, not translation. Everything that can be resolved once is resolved once: weights are
normalised, freshness SLAs are attached to the reads that need them, rule actions are split into
target and value, edges become guarded transitions.

Composable per node, deliberately. Each step in the output traces back to exactly one element of
the graph — no monolithic generation step whose output cannot be attributed. That is one of the
design constraints in the README, and it is the difference between a reader being able to check
the IR against the canvas and having to trust it.
"""

from __future__ import annotations

import json
from functools import lru_cache

from sim.expr import parse, parse_assignment
from sim.ir import IR_VERSION, PolicyCheck, Rule, SignalRead, Step, Transition, WorkflowIR
from sim.signals import SCHEMA_DIR, registry


@lru_cache(maxsize=1)
def _staleness_conditions() -> dict[str, str]:
    raw = json.loads((SCHEMA_DIR / "signals.json").read_text())
    return {
        name: spec["staleness_condition"]
        for name, spec in raw["signals"].items()
        if spec.get("staleness_condition")
    }


def compile_graph(graph: dict) -> WorkflowIR:
    bindings = {
        b["logical"]: {
            "sla_hours": float(b["freshness_sla_hours"]),
            "on_breach": b.get("on_breach", "warn"),
            "staleness_condition": _staleness_conditions().get(b["logical"]),
            "entity": f"{b['source']['entity']}.{b['source']['field']}",
        }
        for b in graph["data_bindings"]
    }

    outgoing: dict[str, list[Transition]] = {}
    for edge in graph["edges"]:
        outgoing.setdefault(edge["from"], []).append(
            Transition(to=edge["to"], guard=edge.get("when"), label=edge.get("label"))
        )

    checks_by_node: dict[str, list[PolicyCheck]] = {}
    for policy in graph["policies"]:
        if not policy.get("check"):
            continue
        parse(policy["check"])  # fail at compile time, never at replay time
        for node_id in policy["enforced_at"]:
            checks_by_node.setdefault(node_id, []).append(
                PolicyCheck(id=policy["id"], guard=policy["check"],
                            statement=policy["statement"])
            )

    reg = registry()
    steps: list[Step] = []
    for node in graph["nodes"]:
        step = Step(
            id=node["id"],
            kind=node["type"],
            label=node["label"],
            at_hb=node.get("at"),
            next=outgoing.get(node["id"], []),
            policy_checks=checks_by_node.get(node["id"], []),
            addressed_to=node.get("addressed_to"),
            requests=list(node.get("requests", [])),
            system=node.get("system"),
            role=node.get("role"),
        )

        decision = node.get("decision")
        if decision:
            total = sum(i["weight"] for i in decision["inputs"]) or 1.0
            step.output = decision["output"]
            for entry in decision["inputs"]:
                signal = reg.get(entry["signal"])
                if signal is None:
                    raise KeyError(
                        f"{node['id']}: unknown signal {entry['signal']!r}. "
                        f"Add it to schema/signals.json or use one that exists."
                    )
                if not signal.scoreable:
                    raise ValueError(
                        f"{node['id']}: {entry['signal']!r} has no normaliser, so it cannot "
                        f"contribute to a score."
                    )
            step.reads = [
                SignalRead(
                    signal=entry["signal"],
                    weight=entry["weight"],
                    # normalised here, once, so the interpreter never divides at run time and
                    # the stored graph keeps whatever the user actually typed
                    normalised_weight=round(entry["weight"] / total, 6),
                    direction=entry.get("direction", "higher_increases"),
                    normalise=(reg[entry["signal"]].normalise if entry["signal"] in reg else None),
                    freshness_sla_hours=bindings.get(entry["signal"], {}).get("sla_hours"),
                    on_breach=bindings.get(entry["signal"], {}).get("on_breach"),
                )
                for entry in decision["inputs"]
            ]
            step.rules = []
            for rule in decision.get("rules", []):
                target, value = parse_assignment(rule["then"])
                parse(rule["if"])  # fail at compile time, never at replay time
                step.rules.append(
                    Rule(
                        id=rule["id"], guard=rule["if"], target=target, value=value,
                        authoritative=bool(rule.get("authoritative")),
                    )
                )
            step.threshold_key = decision["primary_threshold"]
            step.threshold_value = float(decision["thresholds"][decision["primary_threshold"]])
            if policy := decision.get("confidence_policy"):
                step.confidence_below = float(policy["below"])
                step.confidence_action = policy["action"]
            if fallback := decision.get("fallback"):
                step.fallback_on = fallback["on"]
                step.fallback_action = fallback["action"]

        steps.append(step)

    for transitions in outgoing.values():
        for transition in transitions:
            if transition.guard:
                parse(transition.guard)

    trigger = graph["triggers"][0]
    return WorkflowIR(
        ir_version=IR_VERSION,
        capability_id=graph["capability_id"],
        intent_version=graph["intent_version"],
        entry=graph["nodes"][0]["id"],
        steps=steps,
        trigger_signal=trigger["signal"],
        trigger_condition=trigger.get("condition"),
        bindings=bindings,
    )
