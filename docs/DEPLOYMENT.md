# Deployment

Status: draft v0.1 (2026-12-04). The static app path is live. The server path is planned.

## 1. Static PWA (live today)

- Build: `NEXT_PUBLIC_BASE_PATH=/MindCraft npm run build` produces `out/` and injects the CSP meta tag.
- Publish: `out/` plus `.nojekyll` force-pushed to the `gh-pages` branch of `ahmedsalama101/MindCraft`.
- URL: https://ahmedsalama101.github.io/MindCraft/
- Cache: GitHub Pages serves HTML with a short cache; after a deploy a phone with the app open needs a reload to pick up the new build.
- Rollback: force-push the previous `gh-pages` commit.

## 2. Server (Phase 1, planned)

```bash
git clone https://github.com/ahmedsalama101/MindCraft.git
cd MindCraft
cp .env.example .env
docker compose up -d --build
curl localhost:8000/health
```

Compose services: `api` (FastAPI, uvicorn) and `db` (postgres:16 with pgvector). Migrations run on api start through an entrypoint that waits for the database and applies Alembic.

Environment variables (names fixed by the contract, values never committed):
`DATABASE_URL`, `JWT_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `STORAGE_BACKEND` (`local` or `s3`), `STORAGE_DIR`, `MAX_UPLOAD_MB`, `AI_PROVIDER`, `AI_API_KEY`, `LOG_LEVEL`.

With `ENVIRONMENT=production` the API refuses to start if `JWT_SECRET` is the built-in default or shorter than 32 characters, because a guessable signing secret lets anyone mint a valid session. Generate one with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Development and test are not affected, and the refusal never prints the secret it rejected.

Health endpoint returns `{status, database, migration}`; a container is only healthy when the database answers and the migration version matches the code.

## 3. Backups

- Server: `pg_dump --format=custom` nightly plus a copy of the attachment directory. Restore is `pg_restore` plus the directory, verified by a scripted drill before each release.
- Device: export from the app; the JSON file contains notes, folders and attachment bytes.

## 4. Upgrades

- Migrations are forward-only in production and tested against the previous release's data.
- The API is additive within `v1`; a breaking change ships as `v2`.
- The PWA is deployed independently of the server; a server upgrade never requires a client upgrade.

## 5. What the owner must never have to do

Run a server, hold a database, or manage a certificate. The phone app works with none of this. The server exists for people who want it.

## The compose stack is tested, not just documented

The `compose` job in `.github/workflows/ci.yml` runs `docker compose up -d --build` against the real `services/api/docker-compose.yml`, waits for `GET /api/v1/ready` to answer 200 with the migration version, then registers a user and writes a note through the running container before tearing the stack down. It needs `POSTGRES_PASSWORD` and `JWT_SECRET` set, exactly as a real deployment does.

This check exists because a compose file that nobody runs is a guess. It runs on every push, and a failure prints the container logs.
