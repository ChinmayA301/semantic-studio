"""Compare Studio against the actual Visual OS interpreter's baseline n5 decision.

Reads a Visual OS checkout and synthetic dataset. It uses the raw score from the
Python decision frame, so a rounded display value cannot hide a threshold mismatch.
The shipment simulator keeps its original policies and never contacts a real service.
"""

import json
import os
from pathlib import Path
import subprocess
import sys


def main():
    checkout = Path(sys.argv[1]).expanduser().resolve()
    backend = checkout / "backend"
    definition = backend / "seedgen/capabilities/documentation_late.v1.json"
    graph = json.loads(definition.read_text())
    sys.path.insert(0, str(backend))
    os.chdir(backend)
    from sim.compile import compile_graph
    from sim.dataset import load
    from sim.interpret import _run_decision, run

    target = _run_decision.__code__
    observations = []

    def decision_return(frame, event, record):
        if event == "return" and record is not None:
            values = frame.f_locals
            context = values["ctx"]
            observations.append({
                "input": {
                    "score": values["score"],
                    "missingIsf": not bool(context.get("docs.isf_received")),
                },
                "escalates": values["decided"],
                "authoritativeRule": values["authoritative_rule"],
                "threshold": values["step"].threshold_value,
            })

    def intercept(frame, event, _arg):
        if event == "call" and frame.f_code is target and frame.f_locals["step"].id == "n5":
            return decision_return

    try:
        sys.settrace(intercept)
        result = run(compile_graph(graph), load())
    finally:
        sys.settrace(None)
    if not observations:
        raise RuntimeError("No Visual OS n5 decisions were observed.")
    program_dir = Path(__file__).resolve().parent
    result_node = subprocess.run(
        ["node", str(program_dir / "check-parity.mjs")],
        input=json.dumps({"shipments": len(result.runs), "observations": observations}),
        check=False, text=True,
        capture_output=True,
    )
    print(result_node.stdout, end="")
    if result_node.stderr:
        print(result_node.stderr, file=sys.stderr, end="")
    return result_node.returncode


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python check-parity.py /path/to/visual-ops-os")
    raise SystemExit(main())
