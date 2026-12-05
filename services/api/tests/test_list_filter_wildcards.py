"""B7: the q filter on the note list treats % and _ as plain characters."""
from __future__ import annotations

import pytest

from tests.helpers import auth, register


def create_note(client, user, workspace_id, title, text="nothing special"):
    response = client.post(
        f"/api/v1/workspaces/{workspace_id}/notes",
        json={"title": title, "body": text},
        headers=auth(user["access_token"]),
    )
    assert response.status_code == 201, response.text


@pytest.mark.parametrize(
    ("query", "expected"),
    [("%", ["100% done"]), ("_", ["snake_case"]), ("100%", ["100% done"]), ("\\", ["back\\slash"])],
)
def test_wildcard_characters_match_only_themselves(db_client, query, expected):
    user = register(db_client, f"wild-{abs(hash(query))}@example.com")
    wid = user["workspace_id"]
    for title in ("100% done", "snake_case", "back\\slash", "plain words"):
        create_note(db_client, user, wid, title)
    found = db_client.get(f"/api/v1/workspaces/{wid}/notes", params={"q": query}, headers=auth(user["access_token"]))
    assert found.status_code == 200
    assert [item["title"] for item in found.json()["items"]] == expected


def test_normal_text_search_still_matches_case_insensitively_in_title_and_body(db_client):
    user = register(db_client, "wild-normal@example.com")
    wid = user["workspace_id"]
    create_note(db_client, user, wid, "Passport", "renew soon")
    create_note(db_client, user, wid, "Other", "the PASSPORT is in the drawer")
    create_note(db_client, user, wid, "Unrelated", "nothing")
    found = db_client.get(f"/api/v1/workspaces/{wid}/notes", params={"q": "passport"}, headers=auth(user["access_token"])).json()
    assert sorted(item["title"] for item in found["items"]) == ["Other", "Passport"]
