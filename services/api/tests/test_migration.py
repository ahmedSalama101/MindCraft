"""The migration must produce valid Postgres DDL, verified offline (no server needed)."""
import subprocess
import sys
from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1]


def _offline_sql() -> str:
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "alembic.ini", "upgrade", "head", "--sql"],
        cwd=API_DIR,
        check=False,  # the return code is asserted below, with stderr in the message
        capture_output=True,
        text=True,
        env={
            "PATH": "/usr/bin:/bin:/usr/local/bin",
            "HOME": str(Path.home()),
            "DATABASE_URL": "postgresql+psycopg://mindcraft:mindcraft@127.0.0.1:1/mindcraft",
            "PYTHONPATH": str(API_DIR),
        },
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


def test_migration_sql_creates_every_table():
    sql = _offline_sql().lower()
    for table in (
        "users",
        "workspaces",
        "memberships",
        "api_tokens",
        "notes",
        "tags",
        "note_tags",
        "links",
        "attachments",
        "audit_logs",
    ):
        assert f"create table {table}" in sql, f"missing create table for {table}"


def test_migration_sql_has_the_full_text_index():
    sql = _offline_sql().lower()
    assert "create index notes_fts" in sql
    assert "gin" in sql


def test_migration_declares_the_citext_extension():
    assert "create extension if not exists citext" in _offline_sql().lower()
