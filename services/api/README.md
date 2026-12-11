# MindCraft API (Phase 1, in progress)

FastAPI service for the server deployment described in `docs/ARCHITECTURE.md`. The phone app does not need it: the static PWA keeps working with no server.

## What is implemented today

- Application factory with structured JSON logging, one error shape, request id passthrough. `api/main.py`, `api/core/`
- Health and readiness endpoints: `GET /api/v1/health`, `GET /api/v1/ready`, `GET /health`. `api/routers/health.py`
- Configuration from environment only, no secrets in source. `api/core/config.py`
- SQLAlchemy 2.0 models for the Phase 1 core tables: users, workspaces, memberships, api_tokens, notes, tags, note_tags, links, attachments, audit_logs. `api/db/models.py`
- Alembic migration `0001_initial` creating those tables, indexes, constraints, the `citext` extension and the full-text index. `migrations/versions/0001_initial.py`
- Docker image, entrypoint that waits for Postgres then applies migrations, and a compose file with Postgres 16 plus pgvector. `Dockerfile`, `docker-compose.yml`, `scripts/entrypoint.sh`
- Tests: 17, all passing. Health and readiness behaviour, error shape on 404, 405 and validation failures, model metadata against the schema doc, and offline migration SQL generation.

- Routers for auth, tokens, workspaces, notes, tags, search, attachments, backup, audit and collections: 49
  routes across 12 routers, all mounted in `api/main.py` and documented in `docs/API_REFERENCE.md`.
- Tests: 249, covering auth, scopes, notes, tags, search, attachments, backup, audit, collections, rate limits,
  concurrency, the migration, the schema drift and the documents themselves (`tests/test_doc_truth.py`).

## What is not implemented yet

- **The client half.** The PWA never calls this service: it keeps its notes in the browser and works with no
  server. Accounts, sign-in and sharing exist here and nowhere in the app, so a person cannot use them yet.
- **Sync.** There is no delta/push/pull endpoint. Two devices are still two notebooks.
- Server-side retrieval and embeddings: the app does retrieval in the browser (`lib/retrieval.ts`).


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
api/routers/health.py  health and readiness
migrations/            Alembic environment and revisions
tests/                 pytest suite
```
