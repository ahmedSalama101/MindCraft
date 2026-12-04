#!/bin/sh
# Wait for the database, apply migrations, then start the app. Failures are loud.
set -e

echo "waiting for database"
python - <<'PY'
import os, time
import psycopg

url = os.environ.get("DATABASE_URL", "")
dsn = url.replace("postgresql+psycopg://", "postgresql://")
for attempt in range(60):
    try:
        with psycopg.connect(dsn, connect_timeout=3) as conn:
            conn.execute("select 1")
        print("database reachable")
        break
    except Exception as exc:  # noqa: BLE001
        print(f"database not ready ({attempt + 1}/60): {exc}")
        time.sleep(2)
else:
    raise SystemExit("database did not become reachable")
PY

echo "applying migrations"
python -m alembic -c alembic.ini upgrade head

echo "starting api"
exec "$@"
