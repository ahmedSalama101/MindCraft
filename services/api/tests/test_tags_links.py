"""S4.2 tags and S4.3 wiki links, against a real database."""
from __future__ import annotations

from tests.helpers import auth, register


def post_note(client, token, workspace_id, title, body, **extra):
    response = client.post(
        f"/api/v1/workspaces/{workspace_id}/notes",
        json={"title": title, "body": body, **extra},
        headers=auth(token),
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_body_hashtag_creates_one_tag_and_links_the_note(db_client):
    body = register(db_client, "tags@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    note = post_note(db_client, token, wid, "Shopping", "buy milk #errand and #errand again")
    assert note["tags"] == ["errand"]

    tags = db_client.get(f"/api/v1/workspaces/{wid}/tags", headers=auth(token)).json()
    assert [(t["name"], t["count"]) for t in tags] == [("errand", 1)]

    second = post_note(db_client, token, wid, "Second", "#errand")
    assert second["tags"] == ["errand"]
    tags = db_client.get(f"/api/v1/workspaces/{wid}/tags", headers=auth(token)).json()
    assert [(t["name"], t["count"]) for t in tags] == [("errand", 2)]


def test_explicit_tags_are_added_and_kept_without_a_hashtag(db_client):
    body = register(db_client, "explicit@example.com")
    note = post_note(db_client, body["access_token"], body["workspace_id"], "Note", "no tags here", tags=["#Home"])
    assert note["tags"] == ["home"]
    patched = db_client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"body": "still no hashtag"},
        headers={**auth(body["access_token"]), "If-Match": '"1"'},
    )
    assert patched.status_code == 200
    assert patched.json()["tags"] == ["home"]


def test_removing_a_hashtag_removes_the_link_but_keeps_the_tag_row(db_client):
    body = register(db_client, "unlink@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    note = post_note(db_client, token, wid, "Note", "#errand")
    patched = db_client.patch(
        f"/api/v1/notes/{note['id']}", json={"body": "done"}, headers={**auth(token), "If-Match": '"1"'}
    )
    assert patched.json()["tags"] == []
    tags = db_client.get(f"/api/v1/workspaces/{wid}/tags", headers=auth(token)).json()
    assert [(t["name"], t["count"]) for t in tags] == [("errand", 0)]


def test_deleting_a_tag_removes_links_not_notes(db_client):
    body = register(db_client, "deltag@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    note = post_note(db_client, token, wid, "Note", "#errand")
    tag_id = db_client.get(f"/api/v1/workspaces/{wid}/tags", headers=auth(token)).json()[0]["id"]
    assert db_client.delete(f"/api/v1/tags/{tag_id}", headers=auth(token)).status_code == 204
    still_there = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(token))
    assert still_there.status_code == 200
    assert still_there.json()["tags"] == []


def test_renaming_a_tag_keeps_its_notes(db_client):
    body = register(db_client, "rentag@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    note = post_note(db_client, token, wid, "Note", "#errand")
    renamed = db_client.post(
        f"/api/v1/workspaces/{wid}/tags", json={"name": "errand", "new_name": "shopping"}, headers=auth(token)
    )
    assert renamed.status_code == 201
    assert renamed.json()["name"] == "shopping"
    assert db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(token)).json()["tags"] == ["shopping"]


def test_wiki_link_resolves_to_an_existing_note_and_shows_in_backlinks(db_client):
    body = register(db_client, "links@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    target = post_note(db_client, token, wid, "Groceries", "milk")
    source = post_note(db_client, token, wid, "Plan", "shop for [[groceries]] today")

    assert source["links"][0]["target_title"] == "groceries"
    assert source["links"][0]["target_note_id"] == target["id"]

    backlinks = db_client.get(f"/api/v1/notes/{target['id']}/backlinks", headers=auth(token)).json()
    assert [link["source_note_id"] for link in backlinks] == [source["id"]]


def test_a_link_made_before_the_target_exists_resolves_when_it_is_created(db_client):
    body = register(db_client, "forward@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    source = post_note(db_client, token, wid, "Plan", "see [[Future note]]")
    assert source["links"][0]["target_note_id"] is None
    target = post_note(db_client, token, wid, "Future note", "hello")
    source_now = db_client.get(f"/api/v1/notes/{source['id']}", headers=auth(token)).json()
    assert source_now["links"][0]["target_note_id"] == target["id"]


def test_renaming_the_target_updates_the_link_text(db_client):
    body = register(db_client, "rename@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    target = post_note(db_client, token, wid, "Groceries", "milk")
    source = post_note(db_client, token, wid, "Plan", "shop for [[Groceries]]")
    renamed = db_client.patch(
        f"/api/v1/notes/{target['id']}", json={"title": "Shopping list"}, headers={**auth(token), "If-Match": '"1"'}
    )
    assert renamed.status_code == 200
    source_now = db_client.get(f"/api/v1/notes/{source['id']}", headers=auth(token)).json()
    assert source_now["links"][0]["target_title"] == "Shopping list"
    assert source_now["links"][0]["target_note_id"] == target["id"]
    backlinks = db_client.get(f"/api/v1/notes/{target['id']}/backlinks", headers=auth(token)).json()
    assert [link["source_note_id"] for link in backlinks] == [source["id"]]


def test_another_users_tags_are_not_reachable(db_client):
    alice = register(db_client, "tag-alice@example.com")
    bob = register(db_client, "tag-bob@example.com")
    post_note(db_client, alice["access_token"], alice["workspace_id"], "Note", "#errand")
    tag_id = db_client.get(
        f"/api/v1/workspaces/{alice['workspace_id']}/tags", headers=auth(alice["access_token"])
    ).json()[0]["id"]
    assert db_client.delete(f"/api/v1/tags/{tag_id}", headers=auth(bob["access_token"])).status_code == 403
    assert (
        db_client.get(f"/api/v1/workspaces/{alice['workspace_id']}/tags", headers=auth(bob["access_token"])).status_code
        == 403
    )
