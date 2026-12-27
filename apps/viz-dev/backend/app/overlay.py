"""Session-scoped intent-graph overlay.

Seed graphs are immutable. Every edit a visitor makes lands in an in-memory overlay keyed by a
cookie, layered over the seed, expiring after two hours. Two people can edit the same capability
on the public demo without seeing each other's work, and `Reset demo` is a dict deletion.

Versions are **append-only**. An edit never mutates an existing version; it writes
`intent_version + 1` with `derived_from` pointing at what it came from. That is what makes the
version timeline a lineage rather than a save history, and it is why the diff engine can always
find a predecessor to compare against.
"""

from __future__ import annotations

import copy
import json
import secrets
import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

CAPS_DIR = Path(__file__).resolve().parent.parent / "seedgen" / "capabilities"
SESSION_COOKIE = "vos_session"
SESSION_TTL = timedelta(hours=2)


@lru_cache(maxsize=1)
def seed_graphs() -> dict[str, dict]:
    """The immutable baseline. Never handed out without a copy."""
    graphs = {}
    for path in sorted(CAPS_DIR.glob("*.v1.json")):
        graph = json.loads(path.read_text())
        graphs[graph["capability_id"]] = graph
    return graphs


@dataclass
class Session:
    id: str
    created_at: datetime
    last_seen: datetime
    #: capability_id -> versions ABOVE the seed, in order. Append-only.
    edits: dict[str, list[dict]] = field(default_factory=dict)
    #: live model calls made this session; the budget exists so a demo cannot be rate-limited
    #: into failing, and exceeding it degrades to the canned response
    llm_calls: int = 0

    @property
    def expires_at(self) -> datetime:
        return self.last_seen + SESSION_TTL

    def versions(self, capability_id: str) -> list[dict]:
        seed = seed_graphs().get(capability_id)
        if seed is None:
            raise KeyError(capability_id)
        return [seed, *self.edits.get(capability_id, [])]

    def current(self, capability_id: str) -> dict:
        return self.versions(capability_id)[-1]

    def append(self, capability_id: str, graph: dict) -> dict:
        self.edits.setdefault(capability_id, []).append(graph)
        return graph

    def reset(self) -> None:
        self.edits.clear()
        self.llm_calls = 0


class SessionStore:
    """In-memory, process-local, swept lazily. Nothing here outlives a restart, by design:
    the demo has no auth and must have no write path that could need it."""

    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}
        self._lock = threading.Lock()

    def get_or_create(self, session_id: str | None) -> tuple[Session, bool]:
        now = datetime.now(timezone.utc)
        with self._lock:
            self._sweep(now)
            if session_id and session_id in self._sessions:
                session = self._sessions[session_id]
                session.last_seen = now
                return session, False
            new_id = secrets.token_urlsafe(16)
            session = Session(id=new_id, created_at=now, last_seen=now)
            self._sessions[new_id] = session
            return session, True

    def _sweep(self, now: datetime) -> None:
        expired = [sid for sid, s in self._sessions.items() if s.last_seen + SESSION_TTL < now]
        for sid in expired:
            del self._sessions[sid]

    @property
    def live(self) -> int:
        return len(self._sessions)


STORE = SessionStore()


def next_version(graph: dict, *, change_note: str | None, author: str) -> dict:
    """A fresh version derived from `graph`. Caller mutates the copy, then validates it.

    `change_tier` is left None here and filled in by the tiering engine once the diff exists —
    it is computed, never authored, and the loader would overwrite anything set by hand.
    """
    draft = copy.deepcopy(graph)
    draft["derived_from"] = graph["intent_version"]
    draft["intent_version"] = graph["intent_version"] + 1
    draft["created_at"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    draft["author"] = author
    draft["change_note"] = change_note
    draft["proposal_source"] = "human"
    draft["evidence_ref"] = None
    draft["change_tier"] = None
    return draft
