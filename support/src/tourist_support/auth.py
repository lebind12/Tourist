import asyncio
import json
import time
from dataclasses import dataclass, field
from uuid import UUID

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric.ec import EllipticCurvePublicKey
from jwt.algorithms import ECAlgorithm


@dataclass(frozen=True)
class Member:
    id: UUID
    token: str = field(repr=False)
    role: str | None = None
    display_name: str | None = None


def bearer(headers) -> str:
    values = headers.getlist("authorization")
    if len(values) == 1:
        parts = values[0].split()
        if len(parts) == 2 and parts[0].lower() == "bearer":
            return parts[1]
    return ""


class JwksVerifier:
    def __init__(self, client: httpx.AsyncClient, url: str, audience: str = "member"):
        self.client = client
        self.url = url
        self.audience = audience
        self._keys: dict[str, EllipticCurvePublicKey] = {}
        self._next_refresh = 0.0
        self._next_unknown = 0.0
        self._lock = asyncio.Lock()

    async def __call__(self, token: str) -> Member | None:
        return await self.verify_audience(token, audience=self.audience)

    async def verify_audience(self, token: str, *, audience: str) -> Member | None:
        if not token or len(token) > 8192 or token.count(".") != 2:
            return None
        try:
            header = jwt.get_unverified_header(token)
            kid = header.get("kid")
            if header.get("alg") != "ES256" or not isinstance(kid, str) or not kid:
                return None
            await self._refresh(kid)
            key = self._keys.get(kid)
            if key is None:
                return None
            claims = jwt.decode(
                token, key=key, algorithms=["ES256"], issuer="tourist-member",
                audience=audience, leeway=30,
                options={"require": ["iss", "aud", "sub", "exp", "iat", "jti"]},
            )
            UUID(claims["jti"])
            role, display_name = claims.get("role"), claims.get("display_name")
            if audience == "support-admin" and (
                role not in ("OWNER", "DEMO") or not isinstance(display_name, str)
                or not display_name.strip() or len(display_name) > 40
            ):
                return None
            return Member(UUID(claims["sub"]), token, role, display_name)
        except (jwt.InvalidTokenError, ValueError, TypeError, AttributeError):
            return None

    async def warm(self) -> None:
        await self._refresh(None)

    async def _refresh(self, kid: str | None):
        if self._lock.locked() and self._keys:
            return
        async with self._lock:
            now = time.monotonic()
            periodic = now >= self._next_refresh
            unknown = kid is not None and kid not in self._keys and now >= self._next_unknown
            if not periodic and not unknown:
                return
            self._next_refresh = now + 600
            if unknown and not periodic:
                self._next_unknown = now + 60

            try:
                async with asyncio.timeout(5), self.client.stream(
                    "GET", self.url, follow_redirects=False,
                ) as response:
                    response.raise_for_status()
                    payload = bytearray()
                    async for chunk in response.aiter_bytes():
                        payload.extend(chunk)
                        if len(payload) > 65536:
                            return
                keys = {}
                for row in json.loads(payload)["keys"]:
                    kid_value = row.get("kid")
                    if (
                        not isinstance(kid_value, str) or not kid_value or row.get("kty") != "EC"
                        or row.get("crv") != "P-256" or "d" in row
                        or row.get("use") not in (None, "sig")
                        or row.get("alg") not in (None, "ES256")
                    ):
                        continue
                    if kid_value in keys:
                        return
                    try:
                        keys[kid_value] = ECAlgorithm.from_jwk(row)
                    except (jwt.PyJWTError, ValueError):
                        continue
                self._keys = keys
                if kid is not None and kid not in keys:
                    self._next_unknown = now + 60
            except (httpx.HTTPError, TimeoutError, ValueError, KeyError, AttributeError, TypeError):
                if unknown:
                    self._next_unknown = now + 60
