"""S5.1 full-text search and S5.2 saved searches, against a real database."""
from __future__ import annotations

from tests.helpers import auth, register


def seed(client, token, workspace_id, notes):
    ids = {}
    for title, body, folder in notes:
        response = client.post(
            f"/api/v1/workspaces/{workspace_id}/notes",
            json={"title": title, "body": body, "folder": folder},
            headers=auth(token),
        )
        assert response.status_code == 201, response.text
        ids[title] = response.json()["id"]
    return ids


CORPUS = [
    ("Weekly review", "shipped the search endpoint and wrote the retro notes", "work"),
    ("Groceries", "milk, bread, olives and tahini", "home"),
    ("Car service", "booked the mechanic for the brakes", "home/admin"),
    ("Reading list", "three papers about retrieval and ranking", "papers"),
]


def test_query_returns_the_expected_note_in_the_top_three(db_client):
    body = register(db_client, "search@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    seed(db_client, token, wid, CORPUS)
    response = db_client.get(f"/api/v1/workspaces/{wid}/search?q=brakes", headers=auth(token))
    assert response.status_code == 200
    items = response.json()["items"]
    assert items and items[0]["title"] == "Car service"
    assert "brakes" in items[0]["snippet"]


def test_ranking_puts_the_better_match_first(db_client):
    body = register(db_client, "ranking@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    seed(
        db_client,
        token,
        wid,
        [
            ("Ranking", "ranking ranking ranking retrieval ranking", "papers"),
            ("Mentions once", "a note that mentions ranking in passing", "papers"),
        ],
    )
    items = db_client.get(f"/api/v1/workspaces/{wid}/search?q=ranking", headers=auth(token)).json()["items"]
    assert items[0]["title"] == "Ranking"
    assert items[0]["score"] >= items[1]["score"]


def test_snippets_are_plain_text_without_markup(db_client):
    body = register(db_client, "snippet@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    seed(db_client, token, wid, CORPUS)
    item = db_client.get(f"/api/v1/workspaces/{wid}/search?q=olives", headers=auth(token)).json()["items"][0]
    assert "<b>" not in item["snippet"] and "</b>" not in item["snippet"]
    assert "olives" in item["snippet"]


def test_tag_operator_filters(db_client):
    body = register(db_client, "searchtag@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    seed(db_client, token, wid, CORPUS)
    db_client.post(
        f"/api/v1/workspaces/{wid}/notes",
        json={"title": "Errand", "body": "buy milk #errand", "folder": "home"},
        headers=auth(token),
    )
    items = db_client.get(f"/api/v1/workspaces/{wid}/search?q=milk tag:errand", headers=auth(token)).json()["items"]
    assert [item["title"] for item in items] == ["Errand"]
    assert items[0]["tags"] == ["errand"]


def test_path_operator_includes_subfolders(db_client):
    body = register(db_client, "searchpath@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    seed(db_client, token, wid, CORPUS)
    items = db_client.get(f"/api/v1/workspaces/{wid}/search?q=path:home", headers=auth(token)).json()["items"]
    titles = {item["title"] for item in items}
    assert titles == {"Groceries", "Car service"}


def test_soft_deleted_notes_are_not_searchable(db_client):
    body = register(db_client, "searchdeleted@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    ids = seed(db_client, token, wid, CORPUS)
    assert db_client.delete(f"/api/v1/notes/{ids['Groceries']}", headers=auth(token)).status_code == 204
    items = db_client.get(f"/api/v1/workspaces/{wid}/search?q=olives", headers=auth(token)).json()["items"]
    assert items == []


def test_empty_query_lists_recent_notes(db_client):
    body = register(db_client, "searchempty@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    seed(db_client, token, wid, CORPUS)
    items = db_client.get(f"/api/v1/workspaces/{wid}/search", headers=auth(token)).json()["items"]
    assert len(items) == len(CORPUS)


def test_hybrid_mode_is_answered_and_says_when_it_is_partial(db_client, monkeypatch):
    monkeypatch.delenv("EMBEDDING_API_KEY", raising=False)
    body = register(db_client, "hybrid@example.com")
    seed(db_client, body["access_token"], body["workspace_id"], CORPUS)
    response = db_client.get(
        f"/api/v1/workspaces/{body['workspace_id']}/search?q=milk&mode=hybrid", headers=auth(body["access_token"])
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["items"], "hybrid must still answer when there is no embedding provider"
    assert payload["partial"] is True


def test_another_users_workspace_cannot_be_searched(db_client):
    alice = register(db_client, "search-alice@example.com")
    bob = register(db_client, "search-bob@example.com")
    seed(db_client, alice["access_token"], alice["workspace_id"], CORPUS)
    response = db_client.get(
        f"/api/v1/workspaces/{alice['workspace_id']}/search?q=milk", headers=auth(bob["access_token"])
    )
    assert response.status_code == 403


def test_saved_search_round_trip(db_client):
    body = register(db_client, "saved@example.com")
    token, wid = body["access_token"], body["workspace_id"]
    seed(db_client, token, wid, CORPUS)
    created = db_client.post(
        f"/api/v1/workspaces/{wid}/search/saved", json={"name": "Milk runs", "query": "milk tag:errand"}, headers=auth(token)
    )
    assert created.status_code == 201
    saved_id = created.json()["id"]

    listed = db_client.get(f"/api/v1/workspaces/{wid}/search/saved", headers=auth(token)).json()
    assert [item["name"] for item in listed] == ["Milk runs"]

    duplicate = db_client.post(
        f"/api/v1/workspaces/{wid}/search/saved", json={"name": "milk runs", "query": "x"}, headers=auth(token)
    )
    assert duplicate.status_code == 409

    run = db_client.get(f"/api/v1/workspaces/{wid}/search/saved/{saved_id}/run", headers=auth(token))
    assert run.status_code == 200
    assert run.json()["filters"]["tags"] == ["errand"]

    assert db_client.delete(f"/api/v1/workspaces/{wid}/search/saved/{saved_id}", headers=auth(token)).status_code == 204
    assert db_client.get(f"/api/v1/workspaces/{wid}/search/saved", headers=auth(token)).json() == []
