"""G3: change-password for a signed-in user who knows the current password. Reset is deliberately absent."""
from __future__ import annotations

from tests.helpers import PASSWORD, auth, register

NEW = "a brand new passphrase"


def _change(client, token, current, new):
    return client.post(
        "/api/v1/auth/change-password", json={"current_password": current, "new_password": new}, headers=auth(token)
    )


def _login(client, email, password):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def test_change_password_switches_the_login_and_returns_a_fresh_pair(db_client):
    user = register(db_client, "chpw@example.com")
    changed = _change(db_client, user["access_token"], PASSWORD, NEW)
    assert changed.status_code == 200, changed.text
    pair = changed.json()
    assert pair["access_token"] and pair["refresh_token"] != user["refresh_token"]
    assert _login(db_client, user["email"], PASSWORD).status_code == 401
    assert _login(db_client, user["email"], NEW).status_code == 200
    assert db_client.get("/api/v1/auth/me", headers=auth(pair["access_token"])).status_code == 200


def test_old_refresh_tokens_stop_working_but_the_new_one_does(db_client):
    user = register(db_client, "chpw-refresh@example.com")
    pair = _change(db_client, user["access_token"], PASSWORD, NEW).json()
    old = db_client.post("/api/v1/auth/refresh", json={"refresh_token": user["refresh_token"]})
    assert old.status_code == 401
    assert db_client.post("/api/v1/auth/refresh", json={"refresh_token": pair["refresh_token"]}).status_code == 200


def test_a_wrong_current_password_is_refused_and_changes_nothing(db_client):
    user = register(db_client, "chpw-wrong@example.com")
    refused = _change(db_client, user["access_token"], "not the password", NEW)
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "invalid_current_password"
    assert _login(db_client, user["email"], PASSWORD).status_code == 200


def test_the_new_password_must_differ_and_be_long_enough(db_client):
    user = register(db_client, "chpw-rules@example.com")
    assert _change(db_client, user["access_token"], PASSWORD, PASSWORD).status_code == 422
    assert _change(db_client, user["access_token"], PASSWORD, "short").status_code == 422
    assert _login(db_client, user["email"], PASSWORD).status_code == 200


def test_it_needs_authentication_and_refuses_api_tokens(db_client):
    user = register(db_client, "chpw-auth@example.com")
    anonymous = db_client.post("/api/v1/auth/change-password", json={"current_password": PASSWORD, "new_password": NEW})
    assert anonymous.status_code == 401
    token = db_client.post(
        "/api/v1/tokens", json={"name": "cli", "scopes": ["admin"]}, headers=auth(user["access_token"])
    ).json()["token"]
    assert _change(db_client, token, PASSWORD, NEW).status_code == 403
    assert _login(db_client, user["email"], PASSWORD).status_code == 200


def test_guessing_the_current_password_is_rate_limited(db_client):
    user = register(db_client, "chpw-limit@example.com")
    codes = [_change(db_client, user["access_token"], f"guess {i}", NEW).status_code for i in range(7)]
    assert codes[:5] == [403] * 5
    assert 429 in codes[5:]


def test_there_is_no_password_reset_endpoint(db_client):
    for path in ("/api/v1/auth/reset-password", "/api/v1/auth/forgot-password", "/api/v1/auth/password-reset"):
        assert db_client.post(path, json={"email": "x@example.com"}).status_code in (404, 405)
