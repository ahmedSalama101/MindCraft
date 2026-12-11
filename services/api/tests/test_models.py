"""The data model matches docs/DATABASE_SCHEMA.md for the Phase 1 core tables."""
from api.db.models import Base

EXPECTED_TABLES = {
    "users",
    "workspaces",
    "memberships",
    "api_tokens",
    "refresh_tokens",
    "saved_searches",
    "notes",
    "tags",
    "note_tags",
    "links",
    "attachments",
    "audit_logs",
    "collections",
    "note_collections",
    "orphaned_files",
    "tag_corrections",
    "note_changes",
    "chunks",
    "embeddings",
}


def test_table_set():
    assert set(Base.metadata.tables) == EXPECTED_TABLES


def test_every_table_has_a_primary_key():
    for name, table in Base.metadata.tables.items():
        assert table.primary_key.columns, f"{name} has no primary key"


def test_workspace_owned_tables_carry_workspace_id():
    owned = {"notes", "tags", "links", "attachments", "memberships", "audit_logs", "collections"}
    for name in owned:
        assert "workspace_id" in Base.metadata.tables[name].columns, f"{name} is missing workspace_id"


def test_notes_indexes_exist():
    indexes = {index.name for index in Base.metadata.tables["notes"].indexes}
    assert {"notes_ws_updated", "notes_ws_folder"} <= indexes


def test_tag_uniqueness_per_workspace():
    constraints = {c.name for c in Base.metadata.tables["tags"].constraints}
    assert "tags_ws_name_key" in constraints


def test_membership_role_is_constrained():
    checks = [c.name for c in Base.metadata.tables["memberships"].constraints]
    assert "memberships_role_check" in checks


def test_cascade_deletes_from_workspace():
    notes = Base.metadata.tables["notes"]
    fk = next(fk for fk in notes.foreign_keys if fk.parent.name == "workspace_id")
    assert fk.ondelete == "CASCADE"
