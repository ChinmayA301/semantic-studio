"""The documentation may not cite a file that does not exist.

This exists because the failure recurred three times. Each time the pattern was the same: a
document described something that had been planned, the plan changed, and the prose kept its
confident citation of a path nobody ever wrote. `LIMITATIONS.md` at one point described an
observation layer as "mocked with five fixtures and a schema test" — none of which existed.

That is the worst failure this repository can have, because every other honesty guarantee here
is a claim made in a document. A file that cites `app/analysis/labels.py` for how a label is
computed is not a small typo: it is an audit trail pointing at nothing, and it is indistinguishable
from a fabricated one.

Fixing it by hand is not a fix. This is the fix.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]

#: A backticked path-looking token. Deliberately narrow: `foo.py`, `docs/BAR.md`,
#: `tests/test_x.py::test_y`. Prose in backticks that is not a path will not match.
CITATION = re.compile(r"`([A-Za-z0-9_][A-Za-z0-9_./-]*\.(?:md|json|py|tsx?|toml|ya?ml|csv))"
                      r"(?:::([A-Za-z0-9_]+))?`")

SKIP_DIRS = {"node_modules", ".git", ".venv", "venv", "dist", "__pycache__", ".pytest_cache"}

#: Paths a document names in order to say the thing does NOT exist, or which are supplied by the
#: reader rather than the repo. Each needs a reason, and the reason is checked by a human at
#: review, not by this test — but writing one is the point.
ALLOWED_ABSENT = {
    # LIMITATIONS.md and ARCHITECTURE.md name these to state plainly that they are NOT BUILT.
    # A test that forced them to exist would force the docs to stop saying so.
    "observations.json": "named only to say it does not exist (M15–M17 not built)",
    "observation.schema.json": "named only to say it does not exist",
    "v_bad.json": "named only to say it does not exist",
    # supplied by whoever runs the importer, never committed — DATA_HANDLING.md explains why
    "salt.txt": "held outside the repository by design",
}

#: Where a bare filename may live. Docs cite `test_seed.py`, not `backend/tests/test_seed.py`.
SEARCH_ROOTS = ("", "backend", "frontend", "frontend/src", "backend/tests", "schema", "docs",
                "tools", "contracts", "backend/app", "backend/sim", "backend/seedgen")


def _markdown_files() -> list[Path]:
    return sorted(
        p for p in REPO.rglob("*.md")
        if not any(part in SKIP_DIRS for part in p.parts)
    )


def _resolve(cited: str, doc: Path) -> Path | None:
    """Find a cited path, allowing the relaxed forms documents actually use."""
    candidates = [doc.parent / cited] + [REPO / root / cited for root in SEARCH_ROOTS]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    # last resort: a bare filename cited from anywhere in the tree
    if "/" not in cited:
        for found in REPO.rglob(cited):
            if not any(part in SKIP_DIRS for part in found.parts):
                return found
    return None


def _name(doc: Path) -> str:
    """Label a document for an assertion message, tolerating a doc outside the repo (the
    self-tests below write one into a tmp directory)."""
    try:
        return str(doc.relative_to(REPO))
    except ValueError:
        return doc.name


def _check_files_exist(doc: Path) -> None:
    missing = []
    for match in CITATION.finditer(doc.read_text()):
        cited = match.group(1)
        if Path(cited).name in ALLOWED_ABSENT:
            continue
        if _resolve(cited, doc) is None:
            missing.append(cited)
    assert not missing, (
        f"{_name(doc)} cites files that do not exist: {sorted(set(missing))}. "
        f"Either write them, correct the citation, or add the name to ALLOWED_ABSENT with a "
        f"reason if the document names it in order to say it is not built."
    )


def _check_cited_tests_exist(doc: Path) -> None:
    dead = []
    for match in CITATION.finditer(doc.read_text()):
        cited, test_name = match.group(1), match.group(2)
        if not test_name:
            continue
        path = _resolve(cited, doc)
        if path is None or f"def {test_name}(" not in path.read_text():
            dead.append(f"{cited}::{test_name}")
    assert not dead, f"{_name(doc)} cites tests that do not exist: {sorted(set(dead))}"


@pytest.mark.parametrize("doc", _markdown_files(), ids=lambda p: str(p.relative_to(REPO)))
def test_every_file_a_document_cites_exists(doc: Path) -> None:
    _check_files_exist(doc)


@pytest.mark.parametrize("doc", _markdown_files(), ids=lambda p: str(p.relative_to(REPO)))
def test_every_test_a_document_cites_by_name_exists(doc: Path) -> None:
    """`test_simulate.py::test_repeated_runs_are_byte_identical` has to name a real test.

    Citing a test by name is the strongest form of evidence a document here offers — it says
    "do not take my word for it, run this". A dead one is worse than no citation at all.
    """
    _check_cited_tests_exist(doc)


def test_the_citation_checker_actually_fires(tmp_path: Path) -> None:
    """A guard that cannot fail is decoration — the same standard the provenance audit is held
    to. Prove this one catches the exact failure it was written for."""
    doc = tmp_path / "FAKE.md"
    doc.write_text("The label is computed by `app/analysis/labels.py`, see `test_nothing.py`.")
    with pytest.raises(AssertionError, match="cites files that do not exist"):
        _check_files_exist(doc)


def test_the_dead_test_checker_actually_fires(tmp_path: Path) -> None:
    doc = tmp_path / "FAKE.md"
    doc.write_text("Asserted by `test_golden.py::test_a_test_that_was_never_written`.")
    with pytest.raises(AssertionError, match="cites tests that do not exist"):
        _check_cited_tests_exist(doc)


def test_the_checker_sees_the_documents_it_is_supposed_to_guard() -> None:
    """If the glob silently matched nothing, every parametrized case above would vanish and the
    suite would still be green. Assert the corpus is the one that matters."""
    found = {p.name for p in _markdown_files()}
    for required in ("README.md", "LIMITATIONS.md", "DATA_MODEL.md", "ARCHITECTURE.md",
                     "DATA_HANDLING.md", "LEARN.md", "VIDEO_SCRIPT.md"):
        assert required in found, f"{required} is not being checked"
