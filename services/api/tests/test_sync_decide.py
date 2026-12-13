"""The sync decision, without a database.

These cases are the contract in ADR-0030 expressed as a function. They run everywhere, including
where no PostgreSQL is reachable, because the rule is what matters and the SQL around it is not.
"""
from __future__ import annotations

import pytest

from api.services.sync import Decision, NoteState, decide

LIVE = NoteState(revision=3, deleted=False)
GONE = NoteState(revision=3, deleted=True)


def test_a_new_note_is_created_from_a_zero_base():
    assert decide(None, "upsert", 0) == Decision("create")


@pytest.mark.parametrize("op", ["upsert", "delete", "restore"])
def test_a_zero_base_on_a_note_that_exists_is_a_conflict(op):
    """Two devices, one id: the server refuses rather than replacing what is there."""
    assert decide(LIVE, op, 0).kind == "conflict"


def test_a_base_above_zero_with_no_note_is_a_conflict():
    """The client thinks the note exists and the server has never seen it: deleted elsewhere, or
    never uploaded. Either way it is not a create."""
    decision = decide(None, "upsert", 4)
    assert decision.kind == "conflict"
    assert "does not exist" in decision.reason


def test_a_matching_base_applies():
    assert decide(LIVE, "upsert", 3) == Decision("apply")
    assert decide(LIVE, "delete", 3) == Decision("apply")
    assert decide(GONE, "restore", 3) == Decision("apply")


@pytest.mark.parametrize("base", [1, 2, 4, 99])
def test_a_stale_or_future_base_is_a_conflict(base):
    decision = decide(LIVE, "upsert", base)
    assert decision.kind == "conflict"
    assert "changed" in decision.reason


def test_editing_a_note_deleted_elsewhere_is_a_conflict():
    """The person's text is not lost: the client keeps it as a second note instead of resurrecting
    something another device deleted."""
    decision = decide(GONE, "upsert", 3)
    assert decision.kind == "conflict"
    assert "deleted elsewhere" in decision.reason


def test_deleting_a_note_already_deleted_still_applies():
    """A repeated delete is idempotent, not an error: the tombstone is already there."""
    assert decide(GONE, "delete", 3).kind == "apply"


def test_an_unknown_operation_is_rejected_and_names_the_field():
    decision = decide(LIVE, "merge", 3)
    assert decision.kind == "rejected"
    assert decision.field == "op"


def test_a_negative_base_is_rejected():
    decision = decide(None, "upsert", -1)
    assert decision.kind == "rejected"
    assert decision.field == "base_revision"
