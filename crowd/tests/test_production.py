import asyncio
import json
import time
import uuid
from pathlib import Path

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from tourist_crowd.api import RunManager, create_app
from tourist_crowd.config import load


def test_production_configuration_uses_named_in_cluster_services(monkeypatch):
    monkeypatch.setenv("CROWD_PROFILE", "production")
    monkeypatch.setenv("CROWD_STATE_FILE", "/var/lib/tourist-crowd/state/run.json")
    monkeypatch.delenv("CROWD_JWKS_URL", raising=False)
    with pytest.raises(ValueError, match="CROWD_JWKS_URL"):
        load()
    monkeypatch.setenv("CROWD_JWKS_URL", "http://booking-app:8080/member/.well-known/jwks.json")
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

        def upstream(request):
            requests.append(request)
            assert request.url.host == "booking-app"
            assert "Authorization" not in request.headers
            return httpx.Response(200, json={"keys": [jwk]})

        now = int(time.time())

        def headers(*, signing_key=key, key_id="issuer-1", **overrides):
            claims = {
                "iss": "tourist-member", "aud": "support-admin", "sub": str(uuid.uuid4()),
                "jti": str(uuid.uuid4()), "iat": now, "exp": now + 900, "role": "DEMO",
            } | overrides
            token = jwt.encode(claims, signing_key, algorithm="ES256", headers={"kid": key_id})
            return {"Authorization": f"Bearer {token}"}

        async def generate(_limits):
            await asyncio.Future()

        access = ProductionAccess(
            "http://booking-app:8080/member/.well-known/jwks.json",
            transport=httpx.MockTransport(upstream),
        )
        manager = RunManager(generate, state_file=tmp_path / "run.json")
        app = create_app(manager, production=access)
        current = "/admin/traffic/runs/current"
        runs = "/admin/traffic/runs"
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1",
        ) as client:
            assert (await client.get("/ready")).status_code == 200
            assert (await client.get(current)).status_code == 401
            assert (await client.get("/admin/queue")).status_code == 404
            assert not requests
            for credential in (
                {"Authorization": "Bearer test-queue-service"}, headers(aud="member"), headers(role="MEMBER"),
                headers(exp=now - 1), headers(signing_key=ec.generate_private_key(ec.SECP256R1())),
                headers(key_id="unknown"), headers(sub="bad"), headers(jti="bad"), headers(iat=now + 45),
                headers(exp=now + 901), headers(iat=None), headers(exp=None),
            ):
                assert (await client.get(current, headers=credential)).status_code == 401
            demo, owner = headers(), headers(role="OWNER")
            assert (await client.get(current, headers=demo)).status_code == 200
            assert (await client.get(current, headers=headers(iat=now + 29))).status_code == 200
            assert (await client.get(current, headers=headers(iat=now - 899, exp=now + 1))).status_code == 200
            for path in ("/admin/queue", "/admin/queue/", "/admin/traffic/other", "/internal/queue/state", current + "/"):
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
            "http://booking-app:8080/member/.well-known/jwks.json",
            transport=httpx.MockTransport(lambda _request: httpx.Response(503)),
        )
        unavailable_app = create_app(manager, production=unavailable_access)
        async with unavailable_app.router.lifespan_context(unavailable_app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=unavailable_app), base_url="http://127.0.0.1",
        ) as client:
            response = await client.get(current, headers=owner)
            assert response.status_code == 503
            assert "WWW-Authenticate" not in response.headers
            assert response.json()["code"] == "UPSTREAM_UNAVAILABLE"

    asyncio.run(scenario())


def test_signing_key_rotation_cache_and_recovery():
    from tourist_crowd.access import AdminRole, ProductionAccess, UpstreamUnavailable

    async def scenario():
        clock = 0.0
        count = 0
        outage = False
        keys = {}

        def token(kid):
            private = ec.generate_private_key(ec.SECP256R1())
            keys[kid] = jwt.algorithms.ECAlgorithm.to_jwk(private.public_key(), as_dict=True) | {"kid": kid}
            now = int(time.time())
            return jwt.encode(
                {"iss": "tourist-member", "aud": "support-admin", "sub": str(uuid.uuid4()),
                 "jti": str(uuid.uuid4()), "iat": now, "exp": now + 900, "role": "OWNER"},
                private, algorithm="ES256", headers={"kid": kid},
            )

        original = token("original")
        rotated = token("rotated")
        future = token("future")
        visible = ["original"]

        def upstream(_request):
            nonlocal count
            count += 1
            return httpx.Response(503) if outage else httpx.Response(200, json={"keys": [keys[kid] for kid in visible]})

        access = ProductionAccess(
            "http://booking-app:8080/member/.well-known/jwks.json",
            transport=httpx.MockTransport(upstream), monotonic=lambda: clock,
        )
        try:
            assert await access.role(original) == AdminRole.OWNER
            visible.append("rotated")
            assert await access.role(rotated) == AdminRole.OWNER
            assert count == 2
            assert await access.role(future) is None
            assert count == 2
            clock = 30
            outage = True
            with pytest.raises(UpstreamUnavailable):
                await access.role(future)
            assert await access.role(original) == AdminRole.OWNER
            clock = 34
            with pytest.raises(UpstreamUnavailable):
                await access.role(future)
            assert count == 3
            clock = 35
            outage = False
            visible.append("future")
            assert await access.role(future) == AdminRole.OWNER
            assert count == 4
            clock = 634
            assert await access.role(original) == AdminRole.OWNER
            assert count == 4
            clock = 635
            assert await access.role(original) == AdminRole.OWNER
            assert count == 5
            outage = True
            clock = 1234
            assert await access.role(original) == AdminRole.OWNER
            clock = 1235
            with pytest.raises(UpstreamUnavailable):
                await access.role(original)
            clock = 1240
            outage = False
            visible.remove("original")
            assert await access.role(rotated) == AdminRole.OWNER
            assert await access.role(original) is None
        finally:
            await access.close()

    asyncio.run(scenario())


def test_shared_admin_jwt_cases():
    from tourist_crowd.access import ProductionAccess

    fixtures = Path(__file__).resolve().parents[2] / "contracts/fixtures/admin-jwt.json"
    cases = json.loads(fixtures.read_text())

    async def scenario():
        key = ec.generate_private_key(ec.SECP256R1())
        jwk = jwt.algorithms.ECAlgorithm.to_jwk(key.public_key(), as_dict=True) | {"kid": "admin"}
        access = ProductionAccess(
            "http://booking-app:8080/member/.well-known/jwks.json",
            transport=httpx.MockTransport(lambda _request: httpx.Response(200, json={"keys": [jwk]})),
        )
        try:
            for case in cases:
                now = int(time.time())
                claims = {
                    "iss": "tourist-member", "aud": "support-admin", "role": "OWNER",
                    "sub": str(uuid.uuid4()), "jti": str(uuid.uuid4()),
                    "iat": now, "exp": now + 900, "display_name": "Owner",
                }
                for name, value in case["claims"].items():
                    if value is None:
                        claims.pop(name, None)
                    elif type(value) in (int, float):
                        claims[name] = now + value
                    else:
                        claims[name] = value
                token = jwt.encode(claims, key, algorithm="ES256", headers={"kid": "admin"})
                assert (await access.role(token) is not None) == case["accepted"], case["name"]
        finally:
            await access.close()

    asyncio.run(scenario())
