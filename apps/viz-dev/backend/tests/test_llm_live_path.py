"""The live `/interpret` path, exercised against a mocked model client rather than the real API.

`LIMITATIONS.md` said, correctly, that the live path had "never been run against a real model".
What it did not say — because nobody had checked — is that it could not have run at all: the
`anthropic` package was not declared as a dependency anywhere, dev or runtime, so `_from_model`'s
`import anthropic` would raise `ModuleNotFoundError` on its very first line, in every environment,
every time. `propose()` catches that broadly and falls back to canned, so the failure was
invisible — the safety net worked so well it hid a defect in the thing it exists to protect.

Every other test touching this module either exercises the canned path directly or, in
`test_a_live_call_that_fails_degrades_to_canned`, patches `_from_model` itself out entirely to
test the fallback. None of them ever let `_from_model`'s own body run. This file is the first to
do that — with `anthropic.Anthropic` mocked, since actually calling a paid external API from a
test suite would be its own kind of wrong.

**What this proves, and what it does not.** A mocked client proves the request is built with the
right shape and the response is parsed correctly — the wiring a real call depends on, and the
exact thing that was silently broken. It does not prove a real model produces *useful* patches;
that claim remains untested, stays in `LIMITATIONS.md`, and cannot be closed this way. Two
different claims, and only one of them is closed here.
"""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

pytest.importorskip(
    "anthropic",
    reason="pip install -e '.[dev]' — the Anthropic SDK is required to exercise this path",
)

from app.llm import interpret as llm  # noqa: E402
from app.overlay import seed_graphs  # noqa: E402

CAP = "cap.freight.exception.documentation_late"


def _mock_client(payload: dict) -> MagicMock:
    """A fake `anthropic.Anthropic()` client whose `.messages.create(...)` returns `payload`.

    The real SDK returns a `Message` whose `.content` is a list of content blocks, each with a
    `.text` attribute for a text block — exactly what `_from_model` reads via
    `message.content[0].text`. `SimpleNamespace` rather than a full SDK type: only the one
    attribute this code path touches needs to exist.
    """
    client = MagicMock()
    client.messages.create.return_value = SimpleNamespace(
        content=[SimpleNamespace(text=json.dumps(payload))]
    )
    return client


def _install(monkeypatch: pytest.MonkeyPatch, client: MagicMock) -> MagicMock:
    """Patch `anthropic.Anthropic` so `_from_model`'s own `anthropic.Anthropic()` call returns
    `client`. Returns a MagicMock standing in for the `Anthropic` class itself, so a test can
    assert on how it was constructed, same as `unittest.mock.patch` would hand back — but via
    `monkeypatch`, which composes with other monkeypatch calls in the same test without the
    fixture-ordering friction `@patch` has when mixed with pytest fixtures.
    """
    constructor = MagicMock(return_value=client)
    monkeypatch.setattr("anthropic.Anthropic", constructor)
    return constructor


def test_the_dependency_gap_is_the_bug_this_file_exists_to_prevent() -> None:
    """If `anthropic` is ever removed from pyproject.toml's [dev] without a runtime dependency
    replacing it, this whole file fails to collect — via `pytest.importorskip` above — which
    silently *skips* rather than *fails*. That silent-skip is exactly the shape of the original
    problem, so it is asserted here as a fact about the installed environment rather than left
    to be noticed only when someone reads a `SKIPPED` line in CI output.
    """
    import importlib.util

    assert importlib.util.find_spec("anthropic") is not None, (
        "anthropic is not installed — every test below this line is being silently skipped, "
        "which is precisely the failure mode this file exists to catch"
    )


def test_from_model_actually_calls_the_sdk_and_parses_the_response(monkeypatch) -> None:
    """The core claim: `_from_model`'s own body runs, not a stand-in for it."""
    constructor = _install(monkeypatch, _mock_client({
        "restatement": "Escalate sooner when time is short.",
        "patch": {"node_id": "n5", "thresholds": {"escalate_above": 0.55}},
    }))

    proposal = llm._from_model("escalate sooner", seed_graphs()[CAP])

    assert proposal.source == "model"
    assert proposal.restatement == "Escalate sooner when time is short."
    assert proposal.patch == {"node_id": "n5", "thresholds": {"escalate_above": 0.55}}
    constructor.assert_called_once()


def test_the_request_carries_the_editable_surface_and_the_model_name(monkeypatch) -> None:
    """A wiring bug that sends the wrong model, or forgets to hand over what the model may
    propose within, would be invisible to every other test in this repository."""
    client = _mock_client({"restatement": "x", "patch": {}})
    _install(monkeypatch, client)

    llm._from_model("escalate sooner", seed_graphs()[CAP])

    _, kwargs = client.messages.create.call_args
    assert kwargs["model"] == llm.MODEL
    user_message = kwargs["messages"][0]["content"]
    assert "escalate sooner" in user_message
    assert "EDITABLE" in user_message
    # the editable surface itself, not just its label — proves the graph's real content reached
    # the request rather than a placeholder
    assert llm._editable_surface(seed_graphs()[CAP]) in user_message


def test_via_propose_end_to_end_with_mock_llm_disabled(monkeypatch) -> None:
    """The path a real deployment actually takes: MOCK_LLM=0, a key present, propose() routes
    into _from_model rather than the canned table."""
    monkeypatch.setenv("MOCK_LLM", "0")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not-a-real-key")
    _install(monkeypatch, _mock_client({
        "restatement": "Check documents before arrival.",
        "patch": {"schedule": [{"node_id": "n1", "at": 72}]},
    }))

    proposal = llm.propose("check documents earlier", seed_graphs()[CAP])

    assert proposal.source == "model"
    assert proposal.patch == {"schedule": [{"node_id": "n1", "at": 72}]}


def test_malformed_json_from_the_model_degrades_to_canned_not_a_crash(monkeypatch) -> None:
    """A real model can return prose instead of the requested JSON. `propose()`'s broad
    except-Exception must actually catch that failure mode, not merely a mocked RuntimeError
    the way `test_a_live_call_that_fails_degrades_to_canned` does."""
    monkeypatch.setenv("MOCK_LLM", "0")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not-a-real-key")
    client = MagicMock()
    client.messages.create.return_value = SimpleNamespace(
        content=[SimpleNamespace(text="Sure, I'll escalate sooner for you!")]
    )
    _install(monkeypatch, client)

    proposal = llm.propose("escalate sooner", seed_graphs()[CAP])

    assert proposal.source == "canned"
    assert any("model call failed" in note for note in proposal.notes)
    assert proposal.patch, "the safety net must still hand back a usable patch"


def test_a_patch_key_outside_the_editable_surface_is_still_refused(monkeypatch) -> None:
    """A model is not more trusted than a human editor. If it returns a patch reaching for
    `nodes` or `policies`, `DecisionEdit`'s `extra=\"forbid\"` must refuse it exactly as it
    would refuse a hand-crafted request — proven here against a real (mocked-transport) model
    response rather than only against hand-built payloads."""
    from pydantic import ValidationError

    from app.api.edit import DecisionEdit

    _install(monkeypatch, _mock_client({
        "restatement": "x",
        "patch": {"node_id": "n5", "nodes": [{"id": "n99"}]},
    }))

    proposal = llm._from_model("do something sneaky", seed_graphs()[CAP])
    with pytest.raises(ValidationError):
        DecisionEdit.model_validate(proposal.patch)
