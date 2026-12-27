#!/usr/bin/env python3
"""schema/*.schema.json  ->  Pydantic models + TypeScript types.

Schema drift between the front and back end is the most likely silent failure in this build,
so the types are generated from one file and the generated files are checked in. CI runs
`--check`, which regenerates into a temp dir and fails if anything differs — a schema edit
without a codegen run is a red build, not a mystery bug three screens later.

    python tools/codegen.py            # write
    python tools/codegen.py --check    # verify checked-in output is current
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCHEMA_DIR = REPO / "schema"
PY_OUT = REPO / "backend" / "app" / "models" / "generated.py"
TS_OUT = REPO / "frontend" / "src" / "types" / "generated.ts"

VENV_BIN = REPO / "backend" / ".venv" / "bin"
NODE_BIN = REPO / "frontend" / "node_modules" / ".bin"

BANNER = "GENERATED FROM schema/*.schema.json BY tools/codegen.py — DO NOT EDIT."

SCHEMAS = ["intent-graph.schema.json", "deployment.schema.json"]


def _tool(directory: Path, name: str) -> Path:
    path = directory / name
    if not path.exists():
        sys.exit(f"missing {name} at {path} — run `make install` first")
    return path


def generate_python(out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        parts = []
        for name in SCHEMAS:
            piece = Path(tmp) / f"{name}.py"
            subprocess.run(
                [
                    str(_tool(VENV_BIN, "datamodel-codegen")),
                    "--input", str(SCHEMA_DIR / name),
                    "--input-file-type", "jsonschema",
                    "--output", str(piece),
                    "--output-model-type", "pydantic_v2.BaseModel",
                    "--target-python-version", "3.11",
                    "--use-standard-collections",
                    "--use-union-operator",
                    "--use-schema-description",
                    "--use-field-description",
                    "--enum-field-as-literal", "all",
                    "--disable-timestamp",
                    "--formatters", "black",
                ],
                check=True,
            )
            body = piece.read_text()
            # Each schema is generated standalone; keep only one import preamble.
            if parts:
                body = "\n".join(
                    line for line in body.splitlines()
                    if not line.startswith(("from __future__", "from typing", "from pydantic",
                                            "from enum", "from datetime", "import "))
                )
            parts.append(body.rstrip())
        out.write_text(f"# {BANNER}\n# ruff: noqa\n\n" + "\n\n\n".join(parts) + "\n")


def generate_typescript(out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    chunks = [f"// {BANNER}\n"]
    for name in SCHEMAS:
        result = subprocess.run(
            [
                str(_tool(NODE_BIN, "json2ts")),
                str(SCHEMA_DIR / name),
                "--bannerComment", "",
                "--additionalProperties", "false",
                "--style.singleQuote",
                "--no-style.semi",
            ],
            check=True, capture_output=True, text=True,
        )
        chunks.append(result.stdout.strip())
    out.write_text("\n\n".join(chunks) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="fail if checked-in output is stale")
    args = parser.parse_args()

    if not args.check:
        generate_python(PY_OUT)
        generate_typescript(TS_OUT)
        print(f"wrote {PY_OUT.relative_to(REPO)}")
        print(f"wrote {TS_OUT.relative_to(REPO)}")
        return 0

    with tempfile.TemporaryDirectory() as tmp:
        py_tmp, ts_tmp = Path(tmp) / "generated.py", Path(tmp) / "generated.ts"
        generate_python(py_tmp)
        generate_typescript(ts_tmp)
        stale = [
            target.relative_to(REPO)
            for target, fresh in ((PY_OUT, py_tmp), (TS_OUT, ts_tmp))
            if not target.exists() or target.read_text() != fresh.read_text()
        ]
    if stale:
        print("stale generated types: " + ", ".join(map(str, stale)), file=sys.stderr)
        print("run `make codegen`", file=sys.stderr)
        return 1
    print("generated types are current")
    return 0


if __name__ == "__main__":
    if shutil.which("node") is None:
        sys.exit("node is required for TypeScript codegen")
    raise SystemExit(main())
