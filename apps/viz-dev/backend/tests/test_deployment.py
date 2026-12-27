"""The deployment config must match what `LIMITATIONS.md` promises about the public demo.

`LIMITATIONS.md` makes specific, checkable claims about the hosted build: synthetic data only,
no network egress, no auth because nothing persists, sessions that expire. Those are the claims
a reader is most likely to take on trust, because unlike a metric they cannot press `?` on a
deployed config to see it.

So they are asserted here. If someone later flips `VOS_ADAPTER` to point at an import directory,
or drops an API key into the environment, this fails and the document stops being a promise
nobody checked.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
FLY = (REPO / "fly.toml").read_text()
LIMITS = (REPO / "LIMITATIONS.md").read_text()


def _env(key: str) -> str | None:
    """Read a key out of fly.toml's [env] block without a TOML parser.

    Deliberately simple: the file is ours, it is small, and adding a dependency to read six
    lines would be worse than a regex that fails loudly when the shape changes.
    """
    block = re.search(r"\[env\](.*?)(?:\n\[|\Z)", FLY, re.S)
    assert block, "fly.toml has no [env] block — the assertions below cannot be checked"
    found = re.search(rf'^\s*{re.escape(key)}\s*=\s*"([^"]*)"', block.group(1), re.M)
    return found.group(1) if found else None


DOCKERFILE = (REPO / "Dockerfile").read_text()


def test_the_deployed_demo_is_synthetic_only() -> None:
    """A real forwarder's data must never be what the public URL is serving."""
    assert _env("VOS_ADAPTER") == "synthetic"
    assert "Synthetic only" in LIMITS


def test_the_deployed_demo_cannot_call_a_model() -> None:
    """§9: the demo must never depend on a network call, and no key ships with it."""
    assert _env("MOCK_LLM") == "1"
    assert "ANTHROPIC_API_KEY" not in FLY, "an API key must never be committed in fly.toml"
    assert "No network egress" in LIMITS


@pytest.mark.parametrize("setting", ["MOCK_LLM=1", "VOS_ADAPTER=synthetic"])
def test_the_image_is_safe_without_the_deployment_config(setting: str) -> None:
    """The safe values are pinned in the Dockerfile as well as fly.toml.

    Otherwise `container run visual-ops-os` — the command the README gives for verifying the
    image — would rely on application defaults for its safety posture, and a later change to
    those defaults would silently make the bare image behave differently from the deployed one.
    """
    assert setting in DOCKERFILE, f"the image should pin {setting}"


def test_no_secret_is_committed_in_the_deployment_config() -> None:
    """Cheap, and the failure it prevents is unrecoverable once pushed."""
    for pattern in (r"sk-[A-Za-z0-9-]{16,}", r"(?i)api[_-]?key\s*=\s*\"[^\"]{8,}\"",
                    r"(?i)secret\s*=\s*\"[^\"]{8,}\"", r"(?i)token\s*=\s*\"[^\"]{8,}\""):
        assert not re.search(pattern, FLY), f"fly.toml matches a secret pattern: {pattern}"


def test_the_app_runs_on_one_machine_because_sessions_are_process_local() -> None:
    """The overlay is in-memory and not shared. Scaling out would silently break a visitor's
    session, so the config that prevents it is asserted rather than assumed."""
    assert 'auto_stop_machines = "suspend"' in FLY
    assert "min_machines_running = 0" in FLY
    assert "do not survive a redeploy" in LIMITS


def test_the_ha_footgun_is_documented_where_a_deployer_will_see_it() -> None:
    """`fly deploy` defaults to launching a second machine for zero-downtime rollouts, and
    that second machine broke session continuity on the very first deploy of this app: an
    edit written to one machine was invisible to requests that landed on the other, and it
    surfaced as `before == after` with no error — indistinguishable from a silent failure.
    `--ha=false` is the fix, and it has to be spelled out in both places someone would look
    before running `fly deploy`: the config file itself and the README's copy-pasteable
    command."""
    assert "--ha=false" in FLY, "fly.toml should explain the HA footgun and its fix"
    assert "fly deploy --ha=false" in (REPO / "README.md").read_text(), \
        "the README's deploy command should default to --ha=false, not just mention it"


def test_the_session_ttl_matches_what_the_document_claims() -> None:
    """The one number in the deployment section that lives in code."""
    from app.overlay import SESSION_TTL

    hours = int(SESSION_TTL.total_seconds() // 3600)
    assert f"{hours}-hour" in LIMITS, f"LIMITATIONS.md should say a {hours}-hour TTL"


#: Packages that exist only to differential-test a formalization mapping (Cedar, FEEL) against
#: a real engine. Each is declared in pyproject.toml's [dev] extra specifically so it is absent
#: from the deployed image — replay must stay pure Python, and neither engine may become a
#: silent runtime dependency. Add a new one here the moment it is added to [dev].
DEV_ONLY_PACKAGES = {"cedarpy", "pySFeel"}


def test_dev_only_formalization_engines_are_not_imported_at_runtime() -> None:
    """The Dockerfile installs base dependencies only, never `[dev]` — but that guarantee was
    never actually checked, only assumed from reading the install command. Checked here instead:
    no runtime module may import a dev-only engine, because an import that slips into `app/`,
    `sim/`, `seedgen/` or `adapters/` would make replay depend on a package the image does not
    contain, and the failure would only surface as a crash on a cold start in production.
    """
    import ast

    packages = ("app", "sim", "seedgen", "adapters")
    offenders: dict[str, list[str]] = {}
    for name in packages:
        for path in (REPO / "backend" / name).rglob("*.py"):
            found = []
            for node in ast.walk(ast.parse(path.read_text())):
                if isinstance(node, ast.Import):
                    found += [a.name for a in node.names if a.name in DEV_ONLY_PACKAGES]
                elif isinstance(node, ast.ImportFrom) and node.module in DEV_ONLY_PACKAGES:
                    found.append(node.module)
            if found:
                offenders[str(path.relative_to(REPO))] = found

    assert not offenders, (
        f"dev-only formalization engines imported outside tests/: {offenders}. These packages "
        f"are not in the deployed image — an import here would crash on first use in production."
    )


def test_dev_only_packages_are_actually_declared_as_dev_only() -> None:
    """An entry in DEV_ONLY_PACKAGES that pyproject.toml no longer lists under [dev] would make
    the test above pass for the wrong reason — checking for an absence pyproject.toml never
    risked in the first place."""
    pyproject = (REPO / "backend" / "pyproject.toml").read_text()
    dev_section = pyproject.split("dev = [", 1)[1].split("]", 1)[0]
    for package in DEV_ONLY_PACKAGES:
        assert package in dev_section, f"{package} is not declared under [dev] in pyproject.toml"


def test_the_healthcheck_path_exists() -> None:
    """fly.toml routes its check at a path. If that path 404s the deploy never goes healthy."""
    path = re.search(r'path\s*=\s*"([^"]+)"', FLY)
    assert path, "fly.toml declares no healthcheck path"

    from fastapi.testclient import TestClient

    from app.main import app

    assert TestClient(app).get(path.group(1)).status_code == 200


def test_every_repo_root_data_directory_the_app_reads_is_copied_into_the_image() -> None:
    """Found the hard way: `seed/` was added for the Improvement Queue and not added to the
    Dockerfile. The image built, started, and passed its health check — only `/queue` 500ed,
    because it is the one endpoint that reads that directory. A missing COPY is invisible to
    every check that does not exercise the specific feature, so it is asserted structurally.

    The rule: if a module resolves a path relative to the repo root, the image must contain it.
    """
    import re

    # Walk the source packages by name rather than rglob-ing backend/ — that pulls in .venv,
    # which is tens of thousands of files and took this one test from milliseconds to minutes.
    packages = ("app", "sim", "seedgen", "adapters")
    sources = [p for name in packages for p in (REPO / "backend" / name).rglob("*.py")]
    referenced = set()
    for path in sources:
        # matches REPO / "seed" / ... and PARENT / "golden" / ...
        for match in re.finditer(r'/\s*"([a-z_]+)"\s*/\s*"[^"]+\.(?:json|sqlite|csv)"',
                                 path.read_text()):
            referenced.add(match.group(1))

    root_dirs = {d.name for d in REPO.iterdir() if d.is_dir()}
    data_dirs = {d for d in referenced if d in root_dirs}
    assert data_dirs, "the scan found no repo-root data directories — it has stopped working"

    for directory in sorted(data_dirs):
        assert f"COPY {directory}/" in DOCKERFILE, (
            f"the app reads {directory}/ but the Dockerfile never copies it — the image will "
            f"build and start, and the endpoints reading it will fail at runtime"
        )


def test_the_seed_database_is_committed_and_baked_in() -> None:
    """No migration, no first-run generation — so the deployed numbers are the golden numbers
    by construction rather than by hope."""
    from sim.dataset import DB_PATH

    assert DB_PATH.exists(), "the seed database must be present in the image"
    dockerfile = (REPO / "Dockerfile").read_text()
    assert "COPY backend/ ./backend/" in dockerfile, \
        "the seed lives under backend/, so the image must copy it"


@pytest.mark.parametrize("claim", [
    "Synthetic only",
    "No network egress",
    "No auth and no write path that needs it",
    "Sessions do not survive a redeploy",
    "It scales to zero and cold-starts",
    "The seed database is baked into the image",
])
def test_every_deployment_claim_is_present(claim: str) -> None:
    """Guards against the section being trimmed without the tests above being removed too —
    a passing assertion about a sentence nobody kept would be theatre."""
    assert claim in LIMITS, f"LIMITATIONS.md no longer makes the claim: {claim!r}"
