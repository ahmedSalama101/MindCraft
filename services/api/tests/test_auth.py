"""S3.1: register, login, refresh, logout, me. These need a real database."""
from __future__ import annotations

from tests.helpers import PASSWORD, auth, register


def test_register_creates_user_workspace_and_tokens(db_client):
    body = register(db_client, "owner@example.com", "Work")
    assert body["token_type"] == "bearer"
    assert body["expires_in"] > 0
    me = db_client.get("/api/v1/auth/me", headers=auth(body["access_token"]))
    assert me.status_code == 200
    assert me.json()["email"] == "owner@example.com"
    assert [w["name"] for w in me.json()["workspaces"]] == ["Work"]
    assert me.json()["workspaces"][0]["role"] == "owner"


def test_register_rejects_duplicate_email_case_insensitively(db_client):
    register(db_client, "dup@example.com")
    again = db_client.post(
        "/api/v1/auth/register",
        json={"email": "DUP@Example.com", "password": PASSWORD, "workspace_name": "Second"},
    )
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "conflict"


def test_register_rejects_short_password_and_bad_email(db_client):
    short = db_client.post(
        "/api/v1/auth/register", json={"email": "a@example.com", "password": "short", "workspace_name": "X"}
    )
    assert short.status_code == 422
    bad = db_client.post(
        "/api/v1/auth/register", json={"email": "not-an-email", "password": PASSWORD, "workspace_name": "X"}
    )
    assert bad.status_code == 422


def test_login_with_wrong_password_is_401(db_client):
    register(db_client, "login@example.com")
    response = db_client.post(
        "/api/v1/auth/login", json={"email": "login@example.com", "password": "wrong password here"}
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_login_with_unknown_email_is_401_with_the_same_message(db_client):
    response = db_client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": PASSWORD})
    assert response.status_code == 401
    assert response.json()["error"]["message"] == "Email or password is incorrect"


def test_login_succeeds(db_client):
    register(db_client, "good@example.com")
    response = db_client.post("/api/v1/auth/login", json={"email": "good@example.com", "password": PASSWORD})
    assert response.status_code == 200
    assert response.json()["access_token"]


def test_refresh_rotates_and_invalidates_the_old_token(db_client):
    body = register(db_client, "rotate@example.com")
    first = db_client.post("/api/v1/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert first.status_code == 200
    new_refresh = first.json()["refresh_token"]
    assert new_refresh != body["refresh_token"]
    replay = db_client.post("/api/v1/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert replay.status_code == 401
    still_works = db_client.post("/api/v1/auth/refresh", json={"refresh_token": new_refresh})
    assert still_works.status_code == 200


def test_logout_revokes_the_refresh_token(db_client):
    body = register(db_client, "logout@example.com")
    out = db_client.post("/api/v1/auth/logout", json={"refresh_token": body["refresh_token"]})
    assert out.status_code == 204
    after = db_client.post("/api/v1/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert after.status_code == 401


def test_me_requires_a_token(db_client):
    assert db_client.get("/api/v1/auth/me").status_code == 401
    assert db_client.get("/api/v1/auth/me", headers=auth("not-a-jwt")).status_code == 401


def test_password_is_stored_as_argon2(db_engine, db_client):
    from sqlalchemy import text

    register(db_client, "hash@example.com")
    with db_engine.connect() as connection:
        stored = connection.execute(
            text("select password_hash from users where email = 'hash@example.com'")
        ).scalar_one()
    assert stored.startswith("$argon2")
    assert PASSWORD not in stored
