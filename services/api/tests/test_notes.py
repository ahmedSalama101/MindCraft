"""S4.1: notes CRUD, If-Match revision checks, soft delete, restore, workspace isolation."""
from __future__ import annotations

from sqlalchemy import text

from tests.helpers import auth, register


def create_note(client, body, workspace_id, **fields):
    payload = {"title": "Groceries", "body": "# Groceries\nmilk and bread"}
    payload.update(fields)
    response = client.post(
        f"/api/v1/workspaces/{workspace_id}/notes", json=payload, headers=auth(body["access_token"])
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_create_and_read_a_note(db_client):
    body = register(db_client, "notes@example.com")
    note = create_note(db_client, body, body["workspace_id"], folder="home")
    assert note["revision"] == 1
    assert note["folder"] == "home"
    assert note["tags"] == [] and note["links"] == [] and note["backlinks"] == []

    read = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(body["access_token"]))
    assert read.status_code == 200
    assert read.json()["body"] == note["body"]


def test_list_filters_by_folder_text_and_reports_counts(db_client):
    body = register(db_client, "list-notes@example.com")
    wid = body["workspace_id"]
    create_note(db_client, body, wid, title="Milk", folder="home")
    create_note(db_client, body, wid, title="Passport", folder="papers")

    home = db_client.get(f"/api/v1/workspaces/{wid}/notes?folder=home", headers=auth(body["access_token"])).json()
    assert [item["title"] for item in home["items"]] == ["Milk"]

    searched = db_client.get(f"/api/v1/workspaces/{wid}/notes?q=pass", headers=auth(body["access_token"])).json()
    assert [item["title"] for item in searched["items"]] == ["Passport"]

    detail = db_client.get(f"/api/v1/workspaces/{wid}", headers=auth(body["access_token"])).json()
    assert detail["counts"]["notes"] == 2


def test_pagination_cursor_walks_every_note_once(db_client):
    body = register(db_client, "paging@example.com")
    wid = body["workspace_id"]
    for index in range(5):
        create_note(db_client, body, wid, title=f"Note {index}")

    seen: list[str] = []
    cursor = None
    for _ in range(10):
        url = f"/api/v1/workspaces/{wid}/notes?limit=2"
        if cursor:
            url += f"&cursor={cursor}"
        page = db_client.get(url, headers=auth(body["access_token"])).json()
        seen.extend(item["id"] for item in page["items"])
        cursor = page["next_cursor"]
        if not cursor:
            break
    assert len(seen) == 5
    assert len(set(seen)) == 5


def test_patch_requires_if_match_and_refuses_a_stale_revision(db_client):
    body = register(db_client, "conflict@example.com")
    note = create_note(db_client, body, body["workspace_id"])
    headers = auth(body["access_token"])

    missing = db_client.patch(f"/api/v1/notes/{note['id']}", json={"title": "New"}, headers=headers)
    assert missing.status_code == 428
    assert missing.json()["error"]["code"] == "precondition_required"

    first = db_client.patch(
        f"/api/v1/notes/{note['id']}", json={"title": "New"}, headers={**headers, "If-Match": '"1"'}
    )
    assert first.status_code == 200
    assert first.json()["revision"] == 2

    stale = db_client.patch(
        f"/api/v1/notes/{note['id']}", json={"title": "Stale write"}, headers={**headers, "If-Match": '"1"'}
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "conflict"
    assert stale.json()["error"]["details"]["current"]["revision"] == 2
    assert stale.json()["error"]["details"]["current"]["title"] == "New"


def test_patch_without_changes_keeps_the_revision(db_client):
    body = register(db_client, "noop@example.com")
    note = create_note(db_client, body, body["workspace_id"])
    response = db_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"title": note["title"]},
        headers={**auth(body["access_token"]), "If-Match": '"1"'},
    )
    assert response.status_code == 200
    assert response.json()["revision"] == 1


def test_soft_delete_hides_the_note_then_restore_brings_it_back(db_client):
    body = register(db_client, "delete-note@example.com")
    wid = body["workspace_id"]
    note = create_note(db_client, body, wid)
    headers = auth(body["access_token"])

    assert db_client.delete(f"/api/v1/notes/{note['id']}", headers=headers).status_code == 204
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=headers).status_code == 404
    assert db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=headers).json()["items"] == []
    assert db_client.get(f"/api/v1/workspaces/{wid}", headers=headers).json()["counts"]["notes"] == 0

    restored = db_client.post(f"/api/v1/notes/{note['id']}/restore", headers=headers)
    assert restored.status_code == 200
    assert restored.json()["revision"] == 3
    assert db_client.get(f"/api/v1/workspaces/{wid}/notes", headers=headers).json()["items"][0]["id"] == note["id"]


def test_purge_removes_the_row(db_client, db_engine):
    body = register(db_client, "purge@example.com")
    note = create_note(db_client, body, body["workspace_id"])
    headers = {**auth(body["access_token"]), "If-Match": str(note["revision"])}
    assert db_client.delete(f"/api/v1/notes/{note['id']}?purge=true", headers=headers).status_code == 204
    with db_engine.connect() as connection:
        remaining = connection.execute(text("select count(*) from notes")).scalar_one()
    assert remaining == 0
    assert db_client.post(f"/api/v1/notes/{note['id']}/restore", headers=headers).status_code == 404


def test_another_users_note_is_403(db_client):
    alice = register(db_client, "alice-notes@example.com")
    bob = register(db_client, "bob-notes@example.com")
    note = create_note(db_client, alice, alice["workspace_id"])
    headers = auth(bob["access_token"])
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=headers).status_code == 403
    assert db_client.patch(f"/api/v1/notes/{note['id']}", json={"title": "x"}, headers={**headers, "If-Match": '"1"'}).status_code == 403
    assert db_client.delete(f"/api/v1/notes/{note['id']}", headers=headers).status_code == 403


def test_a_viewer_member_can_read_but_not_write(db_client, db_engine):
    owner = register(db_client, "owner-viewer@example.com")
    viewer = register(db_client, "viewer@example.com")
    note = create_note(db_client, owner, owner["workspace_id"])
    with db_engine.begin() as connection:
        connection.execute(
            text("insert into memberships (workspace_id, user_id, role) values (:wid, :uid, 'viewer')"),
            {"wid": owner["workspace_id"], "uid": _user_id(db_engine, "viewer@example.com")},
        )
    headers = auth(viewer["access_token"])
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=headers).status_code == 200
    assert db_client.patch(
        f"/api/v1/notes/{note['id']}", json={"title": "no"}, headers={**headers, "If-Match": '"1"'}
    ).status_code == 403


def _user_id(engine, email: str) -> str:
    with engine.connect() as connection:
        return str(connection.execute(text("select id from users where email = :email"), {"email": email}).scalar_one())


def test_properties_only_patch_persists_and_bumps_the_revision(db_client, db_engine):
    """B1 check: a PATCH that changes only properties must reach the database, not just the response."""
    body = register(db_client, "props-only@example.com")
    note = create_note(db_client, body, body["workspace_id"])
    patched = db_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"properties": {"status": "draft", "rank": 2}},
        headers={**auth(body["access_token"]), "If-Match": str(note["revision"])},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["properties"] == {"status": "draft", "rank": 2}
    assert patched.json()["revision"] == note["revision"] + 1

    with db_engine.connect() as connection:
        row = connection.execute(
            text("select properties, revision from notes where id = :id"), {"id": note["id"]}
        ).one()
    assert row.properties == {"status": "draft", "rank": 2}
    assert row.revision == note["revision"] + 1

    reread = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(body["access_token"]))
    assert reread.json()["properties"] == {"status": "draft", "rank": 2}
