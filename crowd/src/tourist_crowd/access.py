import asyncio
import json
import time
from enum import StrEnum
from uuid import UUID

import httpx
import jwt

from .generator import INTERNAL_PATH, QueueClient


class AdminRole(StrEnum):
    DEMO = "DEMO"
    OWNER = "OWNER"


class UpstreamUnavailable(Exception):
    pass


class ProductionAccess:
    def __init__(self, jwks_url: str, queue_origin: str, queue_token: str, *, transport=None):
        self._jwks_url = jwks_url
        self._jwks = httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=3, transport=transport)
        self._queue = QueueClient.connect(queue_origin, queue_token, transport=transport)
        self._keys: dict[str, jwt.PyJWK] = {}
        self._expires_at = 0.0
        self._next_fetch = 0.0
        self._fetch_failed = False
        self._lock = asyncio.Lock()

    async def role(self, token: str) -> AdminRole | None:
        if not token or len(token) > 8192 or token.count(".") != 2 or any(char.isspace() for char in token):
            return None
        try:
            header = jwt.get_unverified_header(token)
            kid = header.get("kid")
            if header.get("alg") != "ES256" or not isinstance(kid, str) or not kid:
                return None
            key = await self._key(kid)
            if key is None:
                return None
            claims = jwt.decode(
                token, key, algorithms=["ES256"], issuer="tourist-member", audience="support-admin",
                options={"require": ["exp", "iat", "sub", "jti", "role", "display_name"]},
            )
            issued_at = claims["iat"]
            if type(issued_at) is not int or time.time() - issued_at >= 900:
                return None
            if any(str(UUID(claims[name])) != claims[name].lower() for name in ("sub", "jti")):
                return None
            display = claims["display_name"]
            if not isinstance(display, str) or not display.strip() or len(display) > 40:
                return None
            return AdminRole(claims["role"])
        except (jwt.InvalidTokenError, ValueError, TypeError, AttributeError):
            return None

    async def _key(self, kid: str) -> jwt.PyJWK | None:
        if time.monotonic() < self._expires_at and kid in self._keys:
            return self._keys[kid]
        async with self._lock:
            now = time.monotonic()
            if now < self._expires_at and kid in self._keys:
                return self._keys[kid]
            if now < self._next_fetch:
                if self._fetch_failed or now >= self._expires_at:
                    raise UpstreamUnavailable
                return None
            self._next_fetch = now + 10
            try:
                self._keys = await self._fetch_keys()
            except (httpx.HTTPError, TimeoutError, ValueError, TypeError, jwt.PyJWTError) as failure:
                self._fetch_failed = True
                raise UpstreamUnavailable from failure
            self._fetch_failed = False
            self._expires_at = time.monotonic() + 300
            return self._keys.get(kid)

    async def _fetch_keys(self) -> dict[str, jwt.PyJWK]:
        data = bytearray()
        async with asyncio.timeout(3), self._jwks.stream("GET", self._jwks_url) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes():
                data.extend(chunk)
                if len(data) > 65536:
                    raise ValueError("JWKS response is too large")
        payload = json.loads(data)
        rows = payload.get("keys") if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            raise TypeError("Invalid JWKS response")
        keys = {}
        for row in rows:
            if (not isinstance(row, dict) or row.get("kty") != "EC" or row.get("crv") != "P-256"
                    or row.get("alg") not in (None, "ES256") or row.get("use") not in (None, "sig")
                    or "d" in row):
                continue
            kid = row.get("kid")
            if not isinstance(kid, str) or not kid or kid in keys:
                raise ValueError("Invalid JWKS key ID")
            keys[kid] = jwt.PyJWK.from_dict(row, algorithm="ES256")
        if not keys:
            raise ValueError("No ES256 verification keys in JWKS")
        return keys

    async def monitor(self, query: bytes) -> dict | None:
        try:
            async with asyncio.timeout(3):
                response = await self._queue.get(httpx.URL(INTERNAL_PATH + "/monitor", query=query or None))
                if response.status_code == 503:
                    problem = response.json()
                    if isinstance(problem, dict) and problem.get("code") == "QUEUE_CATALOG_UNAVAILABLE":
                        return None
                body = response.raise_for_status().json()
            if not isinstance(body, dict):
                raise TypeError("Invalid queue monitor response")
            return body
        except (httpx.HTTPError, TimeoutError, ValueError, TypeError) as failure:
            raise UpstreamUnavailable from failure

    async def close(self) -> None:
        try:
            await self._jwks.aclose()
        finally:
            await self._queue.aclose()
