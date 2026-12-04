"""Every error uses the shape fixed in docs/API_REFERENCE.md."""


def test_unknown_route_uses_error_shape(client):
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    body = response.json()
    assert set(body) == {"error"}
    assert body["error"]["code"] == "not_found"
    assert body["error"]["message"]
    assert body["error"]["details"] == {}


def test_method_not_allowed_uses_error_shape(client):
    response = client.post("/api/v1/health")
    assert response.status_code == 405
    assert response.json()["error"]["code"] == "method_not_allowed"


def test_validation_error_uses_error_shape(client):
    # no routes take a body yet, so exercise the handler directly through a temporary route
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from pydantic import BaseModel

    from api.core.errors import install_error_handlers

    app = FastAPI()
    install_error_handlers(app)

    class Body(BaseModel):
        title: str

    @app.post("/echo")
    def echo(body: Body):
        return {"title": body.title}

    response = TestClient(app).post("/echo", json={"nope": 1})
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "invalid_input"
    assert body["error"]["details"]["errors"]


def test_custom_validator_failure_returns_422_not_500(client):
    """A pydantic validator that raises ValueError must not break error serialisation."""
    response = client.post(
        "/api/v1/auth/register",
        json={"email": "not-an-email", "password": "long enough password", "workspace_name": "X"},
    )
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "invalid_input"
    assert any("email" in error["loc"] for error in body["error"]["details"]["errors"])
