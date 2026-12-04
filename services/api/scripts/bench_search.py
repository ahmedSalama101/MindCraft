"""Measure search latency on a seeded corpus. Run inside the api-postgres CI job.

Usage: DATABASE_URL=... python scripts/bench_search.py [notes] [queries]
It prints p50 and p95 in milliseconds so the number in the docs comes from a real run.
"""
from __future__ import annotations

import os
import random
import statistics
import sys
import time
import uuid

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from api.routers.search import _run_search  # noqa: E402

# A realistic corpus: a few thousand distinct terms, so a query matches a small share of notes.
# A tiny vocabulary would make every query match almost every note and measure the worst case
# rather than normal search.
WORDS = [f"term{index:04d}" for index in range(3000)] + [
    "milk", "bread", "invoice", "meeting", "budget", "travel", "passport", "ranking",
    "retrieval", "search", "kitchen", "repair", "school", "doctor", "receipt", "errand",
]

NOTES = int(sys.argv[1]) if len(sys.argv) > 1 else 10000
QUERIES = int(sys.argv[2]) if len(sys.argv) > 2 else 50


def main() -> int:
    engine = create_engine(os.environ["DATABASE_URL"], future=True)
    Session = sessionmaker(bind=engine, future=True)

    with engine.begin() as connection:
        user_id = connection.execute(
            text("insert into users (email, password_hash) values (:email, 'x') returning id"),
            {"email": f"bench-{uuid.uuid4().hex[:8]}@example.com"},
        ).scalar_one()
        workspace_id = connection.execute(
            text("insert into workspaces (name, owner_id) values ('bench', :owner) returning id"),
            {"owner": user_id},
        ).scalar_one()
        rows = [
            {
                "ws": workspace_id,
                "title": f"Note {index} {random.choice(WORDS)}",
                "body": " ".join(random.choice(WORDS) for _ in range(60)),
                "folder": random.choice(["home", "work", "papers", "home/admin"]),
            }
            for index in range(NOTES)
        ]
        started = time.perf_counter()
        connection.execute(
            text(
                "insert into notes (workspace_id, title, body, folder) "
                "values (:ws, :title, :body, :folder)"
            ),
            rows,
        )
        seed_seconds = time.perf_counter() - started
        # Production tables are kept analysed by autovacuum; without this the planner works from
        # stale statistics and the measurement says more about the planner than about search.
        connection.execute(text("analyze notes"))

    timings: list[float] = []
    with Session() as session:
        for _ in range(QUERIES):
            term = random.choice(WORDS)
            started = time.perf_counter()
            _run_search(session, workspace_id, term, 20, 0)
            timings.append((time.perf_counter() - started) * 1000)

    timings.sort()
    p50 = statistics.median(timings)
    p95 = timings[int(len(timings) * 0.95) - 1]
    print(f"notes={NOTES} queries={QUERIES} seed_seconds={seed_seconds:.1f} p50_ms={p50:.1f} p95_ms={p95:.1f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
