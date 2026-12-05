"""B2: two writers with the same base revision cannot both win."""
from __future__ import annotations

import threading
import time

from tests.helpers import auth, register
from tests.test_notes import create_note


def test_two_writers_with_the_same_base_revision_one_wins(db_client, monkeypatch):
    import api.routers.notes as n
    real = n.sync_links
    def slow(*a, **k):
        time.sleep(0.4)
        return real(*a, **k)
    monkeypatch.setattr(n, "sync_links", slow)
    b = register(db_client, "b2@example.com")
    note = create_note(db_client, b, b["workspace_id"])
    res = []
    def go(i):
        r = db_client.patch(f"/api/v1/notes/{note['id']}", json={"body": f"w{i}"}, headers={**auth(b["access_token"]), "If-Match": "1"})
        res.append(r.status_code)
    ts = [threading.Thread(target=go, args=(i,)) for i in range(4)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert sorted(res) == [200, 409, 409, 409]
    stored = db_client.get(f"/api/v1/notes/{note['id']}", headers=auth(b["access_token"])).json()
    assert stored["revision"] == 2
    assert stored["body"] in {f"w{i}" for i in range(4)}


def test_a_losing_writer_gets_the_current_note_in_the_409(db_client):
    b = register(db_client, "b2-409@example.com")
    note = create_note(db_client, b, b["workspace_id"])
    headers = {**auth(b["access_token"]), "If-Match": "1"}
    assert db_client.patch(f"/api/v1/notes/{note['id']}", json={"body": "first"}, headers=headers).status_code == 200
    late = db_client.patch(f"/api/v1/notes/{note['id']}", json={"body": "second"}, headers=headers)
    assert late.status_code == 409
    current = late.json()["error"]["details"]["current"]
    assert current["body"] == "first" and current["revision"] == 2


