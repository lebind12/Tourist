import asyncio
import time
import uuid

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from tourist_crowd.api import RunManager, create_app
from tourist_crowd.config import load


def test_production_configuration_uses_named_in_cluster_services(monkeypatch):
    monkeypatch.setenv("CROWD_PROFILE", "production")
    monkeypatch.setenv("CROWD_STATE_FILE", "/var/lib/tourist-crowd/state/run.json")
    config = load()
    assert config.bind_host == "0.0.0.0"
    assert config.production is not None
    assert config.production.queue_origin == "http://queue-app:8081"
    assert config.production.jwks_url == "http://booking-app:8080/member/.well-known/jwks.json"
    for wrong_queue in (
        "http://127.0.0.1:8081/internal/queue", "http://example.org:8081/internal/queue",
        "http://queue-app.evil.svc.cluster.local:8081/internal/queue", "http://queue-app:8081/internal/queue?x=1",
    ):
        monkeypatch.setenv("CROWD_QUEUE_INTERNAL_URL", wrong_queue)
        with pytest.raises(ValueError, match="CROWD_QUEUE_INTERNAL_URL"):
            load()
    monkeypatch.setenv("CROWD_QUEUE_INTERNAL_URL", "http://queue-app.tourist.svc.cluster.local:8081/internal/queue")
    assert load().production.queue_origin == "http://queue-app.tourist.svc.cluster.local:8081"
    monkeypatch.setenv("CROWD_JWKS_URL", "http://example.org:8080/member/.well-known/jwks.json")
    with pytest.raises(ValueError, match="CROWD_JWKS_URL"):
        load()


def test_local_cannot_bind_publicly(monkeypatch):
    monkeypatch.setenv("CROWD_PROFILE", "local")
    monkeypatch.setenv("CROWD_BIND_HOST", "0.0.0.0")
    with pytest.raises(ValueError, match="CROWD_BIND_HOST"):
        load()


def test_production_routes_verify_roles_and_admit_only_allowed_paths(tmp_path):
    from tourist_crowd.access import ProductionAccess

    async def scenario():
        key = ec.generate_private_key(ec.SECP256R1())
        jwk = jwt.algorithms.ECAlgorithm.to_jwk(key.public_key(), as_dict=True)
        jwk.update({"kid": "issuer-1", "alg": "ES256"})
        requests = []
        monitor_failure = None

        def upstream(request):
            requests.append(request)
            if request.url.host == "booking-app":
                assert "Authorization" not in request.headers
                return httpx.Response(200, json={"keys": [jwk]})
            assert request.url.path == "/internal/queue/monitor"
            assert request.headers["Authorization"] == "Bearer test-queue-service"
            assert request.headers["X-Tourist-Actor"] == "bot"
            if monitor_failure is not None:
                return httpx.Response(503, json={"code": monitor_failure})
            return httpx.Response(200, json={"waiting": {"simulated": 1, "actual": 0}})

        now = int(time.time())

        def headers(*, signing_key=key, key_id="issuer-1", **overrides):
            claims = {
                "iss": "tourist-member", "aud": "support-admin", "sub": str(uuid.uuid4()),
                "jti": str(uuid.uuid4()), "iat": now, "exp": now + 900, "role": "DEMO", "display_name": "관리자",
            } | overrides
            token = jwt.encode(claims, signing_key, algorithm="ES256", headers={"kid": key_id})
            return {"Authorization": f"Bearer {token}"}

        async def generate(_limits):
            await asyncio.Future()

        access = ProductionAccess(
            "http://booking-app:8080/member/.well-known/jwks.json", "http://queue-app:8081", "test-queue-service",
            transport=httpx.MockTransport(upstream),
        )
        manager = RunManager(generate, state_file=tmp_path / "run.json")
        app = create_app(manager, production=access)
        current = "/admin/traffic/runs/current"
        runs = "/admin/traffic/runs"
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1",
        ) as client:
            for path in (current, "/admin/queue"):
                assert (await client.get(path)).status_code == 401
            assert not requests
            for credential in (
                {"Authorization": "Bearer test-queue-service"}, headers(aud="member"), headers(role="MEMBER"),
                headers(exp=now - 1), headers(signing_key=ec.generate_private_key(ec.SECP256R1())),
                headers(key_id="unknown"),
            ):
                assert (await client.get(current, headers=credential)).status_code == 401
            demo, owner = headers(), headers(role="OWNER")
            assert (await client.get(current, headers=demo)).status_code == 200
            monitor = await client.get("/admin/queue?eventId=seollal%2Btest", headers=demo)
            assert monitor.json()["waiting"]["simulated"] == 1
            assert monitor.headers["Cache-Control"] == "no-store"
            assert [request.url.host for request in requests] == ["booking-app", "queue-app"]
            assert requests[-1].url.query == b"eventId=seollal%2Btest"
            monitor_failure = "QUEUE_CATALOG_UNAVAILABLE"
            assert (await client.get("/admin/queue", headers=demo)).json()["code"] == monitor_failure
            monitor_failure = "OTHER"
            unavailable = await client.get("/admin/queue", headers=demo)
            assert unavailable.status_code == 502
            assert unavailable.json()["code"] == "UPSTREAM_UNAVAILABLE"
            for path in ("/admin/queue/", "/admin/traffic/other", "/internal/queue/state", current + "/"):
                assert (await client.get(path, headers=demo)).status_code == 404
            assert (await client.delete(runs + "/not-a-run-id", headers=owner)).status_code == 404
            assert (await client.head(current, headers=demo)).status_code == 405
            draft = {"preset": "CUSTOM", "targetWaiting": 3, "durationSeconds": 5}
            assert (await client.post(runs, json=draft, headers=demo)).status_code == 403
            started = await client.post(runs, json=draft, headers=owner)
            assert started.status_code == 201
            stopped = await client.delete(f"{runs}/{started.json()['id']}", headers=owner)
            assert stopped.json()["endReason"] == "MANUAL"

        unavailable_access = ProductionAccess(
            "http://booking-app:8080/member/.well-known/jwks.json", "http://queue-app:8081", "test-queue-service",
            transport=httpx.MockTransport(lambda _request: httpx.Response(503)),
        )
        unavailable_app = create_app(manager, production=unavailable_access)
        async with unavailable_app.router.lifespan_context(unavailable_app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=unavailable_app), base_url="http://127.0.0.1",
        ) as client:
            response = await client.get(current, headers=owner)
            assert response.status_code == 502
            assert "WWW-Authenticate" not in response.headers
            assert response.json()["code"] == "UPSTREAM_UNAVAILABLE"

    asyncio.run(scenario())
