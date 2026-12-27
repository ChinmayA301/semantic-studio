# Single container, one process, one port. No external database, no migration,
# no first-run generation — the seed DB is committed and baked in.

FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
COPY schema/ /schema/
RUN npm run build            # emits ../backend/static -> /backend/static

FROM python:3.11-slim AS api
# MOCK_LLM and VOS_ADAPTER are also set in fly.toml. They are repeated here deliberately: the
# image must be safe to run on its own, without the deployment config supplying the safe values.
# Both match the application defaults, so this pins them rather than changing anything.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MOCK_LLM=1 \
    VOS_ADAPTER=synthetic \
    PORT=8000
WORKDIR /srv

COPY schema/ ./schema/
COPY golden/ ./golden/
# Data directories read at runtime. Both were missing at some point and neither failure was
# visible to the health check: without seed/ the Improvement Queue 500s, and without contracts/
# the CSV adapter does — the deployed demo pins VOS_ADAPTER=synthetic so that one would have
# waited for whoever first ran the image against real data. `test_deployment.py` now asserts
# every repo-root data directory the app reads is copied in.
COPY seed/ ./seed/
COPY contracts/ ./contracts/
COPY backend/ ./backend/
RUN pip install --no-cache-dir -e ./backend
COPY --from=web /backend/static ./backend/static

ARG BUILD_SHA=unknown
ENV BUILD_SHA=${BUILD_SHA}

WORKDIR /srv/backend
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health').status==200 else 1)"

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
