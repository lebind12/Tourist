from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from jwt.algorithms import ECAlgorithm

from tourist_support.auth import JwksVerifier


@pytest.mark.asyncio
async def test_jwks_es256_skew_audience_and_unknown_kid_cooldown():
    private = ec.generate_private_key(ec.SECP256R1())
    public = ECAlgorithm.to_jwk(private.public_key(), as_dict=True) | {"kid": "real"}
    now = datetime.now(UTC)
    claims = {
        "iss": "tourist-member", "aud": ["member", "lodging"], "sub": str(uuid4()), "jti": str(uuid4()),
        "exp": now - timedelta(seconds=29), "iat": now - timedelta(minutes=1),
    }
    calls = []

    def jwks(req):
        calls.append(str(req.url))
        assert req.url.host == "issuer.invalid"
        return httpx.Response(200, json={"keys": [public]})

    def token(data=None, kid="real"):
        return jwt.encode(claims | (data or {}), private, algorithm="ES256",
                          headers={"kid": kid, "jku": "https://ignored.invalid"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(jwks)) as client:
        verify = JwksVerifier(client, "https://issuer.invalid/member/.well-known/jwks.json")
        assert (await verify(token())).id == UUID(claims["sub"])
        assert await verify(token({"aud": ["transport"]})) is None
        assert await verify(token({"iss": "different"})) is None
        assert await verify(token({"exp": now - timedelta(seconds=31)})) is None
        assert await verify(jwt.encode(claims, "other" * 8, algorithm="HS256", headers={"kid": "real"})) is None
        for _ in range(4):
            assert await verify(token(kid="unknown")) is None
        assert len(calls) == 2
