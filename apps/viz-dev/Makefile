.DEFAULT_GOAL := help
SHELL := /bin/bash
PY := backend/.venv/bin/python
UVICORN := backend/.venv/bin/uvicorn
PYTEST := backend/.venv/bin/pytest

.PHONY: help install dev api web codegen seed verify verify-check test lint build run clean

help:
	@grep -E '^[a-z-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-10s\033[0m %s\n",$$1,$$2}'

install: ## Create the venv and install both toolchains
	cd backend && uv venv --python 3.11 && uv pip install -e ".[dev]"
	cd frontend && npm install

dev: ## Run API (8000) and Vite (5173) together; Vite proxies /api
	@trap 'kill 0' EXIT INT TERM; \
	( cd backend && ../$(UVICORN) app.main:app --reload --port 8000 ) & \
	( cd frontend && npm run dev ) & \
	wait

api: ## API only
	cd backend && ../$(UVICORN) app.main:app --reload --port 8000

web: ## Frontend only
	cd frontend && npm run dev

codegen: ## Regenerate Pydantic + TS types from schema/ (run after any schema edit)
	$(PY) tools/codegen.py

seed: ## Rebuild backend/data/seed.sqlite from the DGP (M2)
	cd backend && ../$(PY) -m seedgen.generate

verify: ## Regenerate every number in the demo script and rewrite golden/
	$(PY) tools/verify.py

verify-check: ## Fail if any demo number no longer reproduces
	$(PY) tools/verify.py --check

test: ## Codegen drift, schema, determinism, isolation, behavior, golden, provenance
	$(PY) tools/codegen.py --check
	$(PY) tools/verify.py --check
	cd backend && ../$(PYTEST) -q
	cd frontend && npm test --if-present

lint:
	cd backend && .venv/bin/ruff check .
	cd frontend && npm run lint --if-present

build: ## Build the frontend into backend/static
	cd frontend && npm run build

run: build ## Single-process production run: FastAPI serves the built frontend on 8000
	cd backend && ../$(UVICORN) app.main:app --port 8000

# --- OCI image ---------------------------------------------------------------
# Apple's `container` (macOS 26+, Apple silicon) and Docker both consume the same Dockerfile.
# CONTAINER is auto-detected; override with `make image CONTAINER=docker`.
CONTAINER ?= $(shell command -v container 2>/dev/null || command -v docker 2>/dev/null || echo NONE)
IMAGE ?= visual-ops-os:dev
SHA := $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)

.PHONY: image image-run image-stop

image: ## Build the OCI image (Apple `container` if present, else docker)
	@if [ "$(CONTAINER)" = "NONE" ]; then \
	  echo "No container runtime found."; \
	  echo "On macOS 26+ Apple silicon, install Apple's:"; \
	  echo "  https://github.com/apple/container/releases  (signed .pkg, needs admin)"; \
	  echo "  then: container system start"; \
	  exit 1; \
	fi
	$(CONTAINER) build --build-arg BUILD_SHA=$(SHA) -t $(IMAGE) .

image-run: ## Run the built image on :8000
	$(CONTAINER) run --rm -p 8000:8000 --name visual-ops-os $(IMAGE)

image-stop:
	-$(CONTAINER) stop visual-ops-os

clean:
	rm -rf backend/static backend/.pytest_cache frontend/dist
