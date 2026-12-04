"""Small helpers shared by the API tests that need real SQL."""
from __future__ import annotations

from fastapi.testclient import TestClient

PASSWORD = "correct horse battery"


def register(client: TestClient, email: str, workspace_name: str = "Personal") -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": PASSWORD, "workspace_name": workspace_name},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    body["email"] = email
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200, me.text
    body["workspace_id"] = me.json()["workspaces"][0]["id"]
    return body


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
