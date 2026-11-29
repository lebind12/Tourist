from fastapi.testclient import TestClient

from tourist_support.app import create_app


def test_liveness_without_a_database(monkeypatch) -> None:
    monkeypatch.delenv("SUPPORT_DATABASE_URL", raising=False)
    with TestClient(create_app()) as client:
        response = client.get("/health")
        readiness = client.get("/ready")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert readiness.status_code == 503
    assert readiness.json()["code"] == "SUPPORT_UNAVAILABLE"
