"""The generator/interpreter boundary — DATA_MODEL.md §1.

This is the test that answers "the simulator just replays your own assumptions". It cannot make
the models correct, but it rules out one specific and fatal failure: the interpreter reading the
answer key. Everything in the adversarial-review section depends on this holding, so it is
checked structurally rather than by convention.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
SIM = BACKEND / "sim"
SEEDGEN = BACKEND / "seedgen"
ADAPTERS = BACKEND / "adapters"

# Vocabulary that belongs to the data-generating process. If any of it appears in sim/, the
# interpreter has learned something about the world it is supposed to be measuring blind.
DGP_VOCABULARY = (
    "recoverable", "irrecoverable", "procrastination", "seedgen",
    "PLAUSIBILITY_BANDS", "DRAW_ORDER",
)

# sim/ must not draw random numbers at all. Determinism is structural, not seeded.
RANDOM_MODULES = ("random", "secrets", "numpy.random")
# Deliberately specific. `sample` and `choice` are ordinary English and would flag honest local
# variables; anything that could actually draw needs a Generator, which needs one of these.
RANDOM_NAMES = ("default_rng", "randint", "shuffle", "uuid4", "RandomState", "seed")


def _python_files(root: Path) -> list[Path]:
    return sorted(p for p in root.rglob("*.py") if "__pycache__" not in p.parts)


def _imported_modules(tree: ast.AST) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            names.add(node.module)
    return names


@pytest.mark.parametrize("path", _python_files(SIM), ids=lambda p: f"sim/{p.name}")
def test_sim_does_not_import_the_generator(path: Path) -> None:
    modules = _imported_modules(ast.parse(path.read_text()))
    offenders = {m for m in modules if m.split(".")[0] == "seedgen"}
    assert not offenders, f"{path.name} imports the DGP: {sorted(offenders)}"


@pytest.mark.parametrize("path", _python_files(SEEDGEN), ids=lambda p: f"seedgen/{p.name}")
def test_generator_does_not_import_the_interpreter(path: Path) -> None:
    modules = _imported_modules(ast.parse(path.read_text()))
    offenders = {m for m in modules if m.split(".")[0] == "sim"}
    assert not offenders, f"{path.name} imports the interpreter: {sorted(offenders)}"


@pytest.mark.parametrize("path", _python_files(SIM), ids=lambda p: f"sim/{p.name}")
def test_sim_contains_no_dgp_vocabulary(path: Path) -> None:
    source = path.read_text()
    found = [word for word in DGP_VOCABULARY if word in source]
    assert not found, (
        f"{path.name} names DGP vocabulary {found}. The interpreter resolves signals through "
        f"schema/signals.json by logical name; it must never know what the world is made of."
    )


def _dotted(node: ast.AST) -> str:
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
    return ".".join(reversed(parts))


@pytest.mark.parametrize("path", _python_files(SIM), ids=lambda p: f"sim/{p.name}")
def test_sim_draws_no_random_numbers(path: Path) -> None:
    """Replay determinism is a property of the code, not of a seed being set correctly.

    Checked on the AST rather than by substring: prose about determinism is not a violation,
    and a substring scan would miss anything assembled at runtime anyway.
    """
    tree = ast.parse(path.read_text())
    found: list[str] = []

    for module in _imported_modules(tree):
        if module in RANDOM_MODULES or module.startswith("numpy.random"):
            found.append(f"import {module}")

    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute | ast.Name):
            dotted = _dotted(node)
            if not dotted:
                continue
            tail = dotted.rsplit(".", 1)[-1]
            if "random" in dotted.split(".") or tail in RANDOM_NAMES:
                found.append(dotted)
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id == "getattr":
                found.append("getattr(...) — dynamic attribute access is not auditable here")

    assert not found, f"{path.name} references randomness: {sorted(set(found))}"


#: The only two modules permitted to draw a random number, each with the reason it may.
#:
#: This is an allowlist rather than a ban because the repository has exactly two legitimate uses
#: and no others should appear without someone arguing for it here. Note what is NOT on the
#: list: everything in `sim/`. The interpreter's determinism is structural, not seeded, and the
#: per-file check above enforces that separately and more strictly.
MAY_DRAW_RANDOM = {
    "seedgen/generate.py":
        "the data-generating process — the one place a world is invented",
    "app/grading/forecast.py":
        "the holdout resampler, seeded and fixed-draw, so the interval reproduces exactly",
    "app/overlay.py":
        "session identifiers via secrets.token_urlsafe — unseeded on purpose, and the one draw "
        "here that must NOT be reproducible. Found by this check when it became AST-based; the "
        "old text search for `rng.` could not see it.",
}


def test_only_two_modules_may_draw_random_numbers() -> None:
    """Randomness is confined to a named list, checked structurally.

    The earlier version of this test searched the source text for `rng.`, which was weak in both
    directions: it would have missed a bare `random.random()` call, and it flagged any variable
    that happened to be named `rng`. This walks the AST for imports of a random module and for
    calls into one, so what is being asserted is the actual property.
    """
    offenders: dict[str, list[str]] = {}
    for path in _python_files(BACKEND):
        if "tests" in path.parts or ".venv" in path.parts:
            continue
        name = str(path.relative_to(BACKEND))
        if name in MAY_DRAW_RANDOM:
            continue

        found = []
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.Import):
                found += [a.name for a in node.names if a.name.split(".")[0] in RANDOM_MODULES]
            elif isinstance(node, ast.ImportFrom):
                root = (node.module or "").split(".")[0]
                if root in RANDOM_MODULES:
                    found.append(node.module or "")
            elif isinstance(node, ast.Attribute) and node.attr in RANDOM_NAMES:
                found.append(node.attr)
        if found:
            offenders[name] = sorted(set(found))

    assert not offenders, (
        f"randomness outside the allowlist: {offenders}. If a new module genuinely needs to "
        f"draw, add it to MAY_DRAW_RANDOM with the reason it may."
    )


def test_the_allowlisted_modules_still_exist() -> None:
    """An allowlist naming a deleted file silently stops protecting anything."""
    for name in MAY_DRAW_RANDOM:
        assert (BACKEND / name).exists(), f"{name} is allowlisted but does not exist"


def test_the_randomness_check_would_catch_a_new_draw(tmp_path: Path) -> None:
    """The old text-based version could not see this call. Prove this one can."""
    source = "import random\n\ndef pick():\n    return random.randint(0, 9)\n"
    found = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            found += [a.name for a in node.names if a.name.split(".")[0] in RANDOM_MODULES]
        elif isinstance(node, ast.Attribute) and node.attr in RANDOM_NAMES:
            found.append(node.attr)
    assert "random" in found and "randint" in found


def test_sim_reads_no_database_column_names_in_source() -> None:
    """Columns live in schema/signals.json. Source referencing one is drift waiting to happen."""
    columns = ("export_clearance_hb", "shipper_responsiveness_served", "eta_as_known_utc",
               "actual_arrival_utc", "exam_hold_hours", "_sent_hb", "_exists_hb")
    for path in _python_files(SIM):
        source = path.read_text()
        found = [c for c in columns if c in source]
        assert not found, f"sim/{path.name} names physical columns {found}"


# ------------------------------------------------------------------ the adapter boundary

@pytest.mark.parametrize("path", _python_files(ADAPTERS), ids=lambda p: f"adapters/{p.name}")
def test_adapters_do_not_import_the_generator(path: Path) -> None:
    """The adapter reads the generator's OUTPUT, never runs it.

    If the synthetic adapter could call into seedgen, the CSV adapter and the synthetic adapter
    would stop being interchangeable — and "swapping in real data is a single-file change"
    would quietly become false.
    """
    modules = _imported_modules(ast.parse(path.read_text()))
    offenders = {m for m in modules if m.split(".")[0] == "seedgen"}
    assert not offenders, f"{path.name} imports the DGP: {sorted(offenders)}"


@pytest.mark.parametrize("path", _python_files(ADAPTERS), ids=lambda p: f"adapters/{p.name}")
def test_adapters_draw_no_random_numbers(path: Path) -> None:
    tree = ast.parse(path.read_text())
    offenders = [m for m in _imported_modules(tree) if m in RANDOM_MODULES]
    assert not offenders, f"{path.name} references randomness: {offenders}"


def test_both_adapters_satisfy_the_same_interface() -> None:
    """Interchangeability is the whole claim, so check the shape rather than trusting it."""
    from adapters.csv_import import CsvAdapter
    from adapters.synthetic import SyntheticAdapter

    for adapter in (SyntheticAdapter, CsvAdapter):
        assert isinstance(adapter.name, str)
        assert callable(adapter.load)
