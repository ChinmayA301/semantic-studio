"""FastAPI entrypoint.

Serves the API and, in the container, the built frontend as static files from the same
process on the same port. One process, one port — see Dockerfile.
"""

from __future__ import annotations

import hashlib
import os
import subprocess
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api import board, edit, queue, runs, simulate

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent
SEED_DB = BACKEND_DIR / "data" / "seed.sqlite"
STATIC_DIR = BACKEND_DIR / "static"  # populated by the Docker build

SEED_ID = 20260809
DISCLOSURE = (
    "Synthetic dataset · seed 20260809 · 2,000 shipments · "
    "invented carriers · not real freight data"
)

app = FastAPI(
    title="Visual Operations OS",
    description="Intent graph, deterministic simulator, semantic diff. Synthetic data.",
    version="0.1.0",
)

# Dev only: Vite runs on 5173 and proxies /api, but keep CORS open for direct calls.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=True,
)


def _build_sha() -> str:
    if sha := os.environ.get("BUILD_SHA"):
        return sha
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"], cwd=REPO_DIR, stderr=subprocess.DEVNULL
        ).decode().strip()
    except Exception:
        return "unknown"


def _dataset_fingerprint() -> str | None:
    """sha256 of the committed seed database, so any screenshot is traceable to a build."""
    if not SEED_DB.exists():
        return None
    h = hashlib.sha256()
    with SEED_DB.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:16]


app.include_router(edit.router)
app.include_router(board.router)
app.include_router(simulate.router)
app.include_router(runs.router)
app.include_router(queue.router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "seed_db_present": SEED_DB.exists()}


@app.get("/api/about")
def about() -> dict:
    return {
        "build_sha": _build_sha(),
        "seed_id": SEED_ID,
        "dataset_fingerprint": _dataset_fingerprint(),
        "shipments": 2000,
        "mock_llm": os.environ.get("MOCK_LLM", "1") == "1",
        "disclosure": DISCLOSURE,
    }


if STATIC_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

    @app.get("/{full_path:path}")
    def spa(full_path: str) -> FileResponse:
        candidate = STATIC_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html")
