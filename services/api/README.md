# MindCraft API

FastAPI service for the server deployment described in `docs/ARCHITECTURE.md`. The phone app does not need it: the static PWA keeps working with no server.

## What is implemented today

- Application factory with structured JSON logging, one error shape, request id passthrough. `api/main.py`, `api/core/`
- Health and readiness endpoints: `GET /api/v1/health`, `GET /api/v1/ready`, `GET /health`. `api/routers/health.py`
- Configuration from environment only, no secrets in source. `api/core/config.py`
- Auth: register, login, refresh, logout, change password, with hashed passwords and short-lived access tokens. `api/routers/auth.py`
- API tokens with the three scopes `read`, `write` and `admin`, and per-principal quotas. `api/routers/tokens.py`, `api/core/deps.py`
- Workspaces and memberships with the owner, editor and viewer ladder. `api/routers/workspaces.py`
- Notes: create, read, cursor-paged list, update with `If-Match`, soft delete, restore, purge. `api/routers/notes.py`
- Tags, tag corrections, links and collections. `api/routers/tags.py`, `api/routers/collections.py`
- Search over notes, plus saved searches. `api/routers/search.py`
- Attachments with a local-disk or S3-compatible backend, and the `orphaned_files` retry table. `api/routers/attachments.py`, `api/core/storage.py`
- Export and import of a PWA backup. `api/routers/backup.py`
- Audit trail written in the same transaction as the change, readable by the workspace owner. `api/core/audit.py`, `api/routers/audit.py`
- Rate limits on register, login and refresh, plus per-token quotas, and CORS plus security headers. `api/core/rate_limit.py`, `api/core/http_security.py`
- SQLAlchemy 2.0 models for the Phase 1 tables, and Alembic migrations 0001 to 0008. `api/db/models.py`, `migrations/versions/`
- Docker image, entrypoint that waits for Postgres then applies migrations, and a compose file with Postgres 16 plus pgvector. `Dockerfile`, `docker-compose.yml`, `scripts/entrypoint.sh`
- Tests: 212 test functions in 34 files under `tests/`, run with `python -m pytest -q`. Health and readiness, auth and token scopes, notes and concurrency, tags and links, search, attachments and storage backends, backup round trip, audit, rate limits, CORS and headers, and offline migration SQL generation.

## What is not implemented yet

The PWA does not call this service. It has no server URL, no login and no sync, so every route above is reachable only by curl or another client.

Missing on the server: sync between the PWA and the API (ADR-0004, ADR-0009), AI endpoints (chat, embeddings, retrieval), memory, the knowledge graph, agents, and the MCP server. `docs/API_REFERENCE.md` marks which rows exist.

## Run it

With Docker (needs Postgres, provided by compose):

```bash
cp .env.example .env      # set POSTGRES_PASSWORD and JWT_SECRET
docker compose up --build
curl localhost:8000/api/v1/ready
```

Without Docker, for the tests only (no database required):

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q
```

## Verify the migration without a database

```bash
python -m alembic -c alembic.ini upgrade head --sql | head -40
```

This prints the DDL Alembic would run. The test suite asserts the output contains every table, the full-text index and the citext extension.

## Layout

```
api/main.py            app factory, middleware, router mounting under /api/v1
api/core/config.py     settings from environment
api/core/errors.py     AppError plus handlers, one error shape
api/core/logging.py    JSON log formatter
api/db/base.py         engine and session per request
api/db/models.py       Phase 1 models
api/core/audit.py      audit rows, written in the same transaction as the change
api/core/rate_limit.py in-process rate limiter and per-token quotas
api/core/storage.py    local-disk and S3-compatible attachment storage
api/routers/           auth, tokens, workspaces, notes, tags, collections, search,
                       attachments, backup, audit, health
api/schemas/           Pydantic request and response models
migrations/            Alembic environment and eight revisions
tests/                 pytest suite, 212 test functions
```
