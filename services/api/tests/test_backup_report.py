"""What an import says it did not keep, without a database.

The import itself is covered against a real database in test_backup.py, which needs Postgres and is
skipped where there is none. This is the part that can be checked anywhere: the report a person reads
after importing a backup their phone wrote.
"""
from __future__ import annotations

import json
from pathlib import Path

from api.services.backup import SUPPORTED_VERSIONS, not_imported_report

FIXTURES = Path(__file__).parent / "fixtures"


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text())


def test_the_versions_the_app_writes_are_accepted():
    # The app writes version 4 today; 3 and 4 both carry fields this server does not store. Accepting
    # only 1 and 2 meant every backup the current app exports was refused with invalid_input.
    assert set(SUPPORTED_VERSIONS) >= {1, 2, 3, 4}


def test_a_version_3_file_reports_its_history_and_nothing_else():
    report = not_imported_report(fixture("backup-v3.json"))
    assert report == {
        "revisions_not_imported": 3,
        "settings_not_imported": False,
        "not_imported": ["version history"],
    }


def test_a_version_4_file_reports_its_history_and_its_preferences():
    report = not_imported_report(fixture("backup-v4.json"))
    assert report == {
        "revisions_not_imported": 3,
        "settings_not_imported": True,
        "not_imported": ["version history", "preferences"],
    }


def test_a_file_with_nothing_in_those_fields_reports_nothing():
    # `null` is how JSON says the file carried nothing there, which is not the same as carrying something
    # this server cannot read.
    report = not_imported_report({"notes": [], "files": [], "revisions": {}, "settings": None})
    assert report == {"revisions_not_imported": 0, "settings_not_imported": False, "not_imported": []}


def test_a_field_in_the_wrong_shape_is_not_silently_treated_as_kept():
    # A history that is a list instead of a map is not something this server stores, and it is not
    # something it can count either; what it must not do is claim the file had no history. Preferences
    # that are a string are the same case, and both are named in the report.
    report = not_imported_report({"revisions": [], "settings": "dark"})
    assert report["not_imported"] == ["version history", "preferences"]
    assert report["revisions_not_imported"] == 0
    assert report["settings_not_imported"] is True


def test_a_history_with_an_entry_this_server_cannot_read_is_not_kept():
    # One unreadable entry is history that did not travel, so the report names it even though the count of
    # entries it could read is zero.
    report = not_imported_report({"revisions": {"note-1": "not a list"}})
    assert report["not_imported"] == ["version history"]
    assert report["revisions_not_imported"] == 0
