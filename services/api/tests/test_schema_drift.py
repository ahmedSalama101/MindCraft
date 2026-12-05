"""The model must declare exactly the indexes the migrations create.

The database is the authority: migrations run on a real Postgres, and the model is what the
application code and any future autogenerate compare against. When the model declares less
than the database has, model-only tests pass on a schema that would reject the write, and the
first person to run autogenerate is offered a drop of an index nobody meant to remove.

Both directions are checked, because either one is drift.
"""
from __future__ import annotations

import re
from pathlib import Path

from api.db.base import Base

VERSIONS = Path(__file__).resolve().parents[1] / "migrations" / "versions"
CREATE_INDEX = re.compile(
    r"create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?(\w+)\s+on\s+(\w+)",
    re.IGNORECASE,
)


def _indexes_created_by_migrations() -> dict[str, set[str]]:
    found: dict[str, set[str]] = {}
    for path in sorted(VERSIONS.glob("*.py")):
        for name, table in CREATE_INDEX.findall(path.read_text()):
            found.setdefault(table.lower(), set()).add(name)
    return found


def test_the_migrations_are_read_at_all() -> None:
    """Guard the guard: a renamed directory or a regex that stops matching must fail loudly."""
    created = _indexes_created_by_migrations()
    assert created, f"no 'create index' statement found under {VERSIONS}"


def test_every_index_a_migration_creates_is_declared_on_the_model() -> None:
    created = _indexes_created_by_migrations()
    missing: dict[str, list[str]] = {}
    for table, names in created.items():
        model = Base.metadata.tables.get(table)
        if model is None:
            continue
        declared = {index.name for index in model.indexes}
        gap = names - declared
        if gap:
            missing[table] = sorted(gap)
    assert not missing, (
        "the database has indexes the model does not declare, so the model describes a "
        f"looser schema than the one that actually runs: {missing}"
    )


def test_every_index_the_model_declares_is_created_by_a_migration() -> None:
    created = _indexes_created_by_migrations()
    extra: dict[str, list[str]] = {}
    for table, model in Base.metadata.tables.items():
        declared = {index.name for index in model.indexes}
        gap = declared - created.get(table, set())
        if gap:
            extra[table] = sorted(gap)
    assert not extra, f"the model declares indexes no migration creates: {extra}"
