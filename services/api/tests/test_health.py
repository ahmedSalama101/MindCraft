"""Health contract: /health always answers with detail, /ready is the container gate."""


def test_health_reports_degraded_without_database(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "degraded"
    assert body["database"] is False
    assert body["migration"] is None


def test_ready_is_503_without_database(client):
    response = client.get("/api/v1/ready")
    assert response.status_code == 503
    assert response.json()["status"] == "not_ready"


def test_root_health_alias(client):
    assert client.get("/health").status_code == 200


def test_request_id_is_echoed(client):
    response = client.get("/api/v1/health", headers={"X-Request-ID": "abc-123"})
    assert response.headers.get("X-Request-ID") == "abc-123"
