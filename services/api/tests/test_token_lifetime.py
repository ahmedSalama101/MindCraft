"""B5: a child token can never outlive the token that minted it."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

from tests.helpers import auth, register


def _mint(client, token, scopes, days):
    payload = {"name": "child", "scopes": scopes}
    if days is not None:
        payload["expires_in_days"] = days
    return client.post("/api/v1/tokens", json=payload, headers=auth(token))


def test_a_child_cannot_outlive_a_parent_that_expires_sooner(db_client):
    owner = register(db_client, "life-owner@example.com")
    parent = _mint(db_client, owner["access_token"], ["admin"], 2).json()
    child = _mint(db_client, parent["token"], ["admin"], 30)
    assert child.status_code == 201, child.text
    parent_expiry = datetime.fromisoformat(parent["expires_at"])
    child_expiry = datetime.fromisoformat(child.json()["expires_at"])
    assert child_expiry <= parent_expiry
    assert child_expiry - datetime.now(UTC) < timedelta(days=3)


def test_a_child_of_a_token_with_no_expiry_may_set_one(db_client):
    owner = register(db_client, "life-forever@example.com")
    parent = _mint(db_client, owner["access_token"], ["admin"], None).json()
    assert parent["expires_at"] is None
    child = _mint(db_client, parent["token"], ["admin"], 5)
    assert child.status_code == 201
    assert datetime.fromisoformat(child.json()["expires_at"]) > datetime.now(UTC) + timedelta(days=4)


def test_a_shorter_child_expiry_is_kept_as_asked(db_client):
    owner = register(db_client, "life-short@example.com")
    parent = _mint(db_client, owner["access_token"], ["admin"], 10).json()
    child = _mint(db_client, parent["token"], ["admin"], 1).json()
    assert datetime.fromisoformat(child["expires_at"]) - datetime.now(UTC) < timedelta(days=2)
    assert datetime.fromisoformat(child["expires_at"]) < datetime.fromisoformat(parent["expires_at"])
