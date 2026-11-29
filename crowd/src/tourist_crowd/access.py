import asyncio
import json
import re
import time
from enum import StrEnum
from uuid import UUID

import httpx
import jwt

COMPACT = re.compile(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")


class AdminRole(StrEnum):
    DEMO = "DEMO"
    OWNER = "OWNER"


class UpstreamUnavailable(Exception):
    pass


class ProductionAccess:
    def __init__(self, jwks_url: str, *, transport=None, monotonic=time.monotonic):
        self._jwks_url = jwks_url
        self._jwks = httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=3, transport=transport)
        self._monotonic = monotonic
        self._keys: dict[str, jwt.PyJWK] = {}
        self._expires_at = 0.0
        self._next_unknown_refresh = 0.0
        self._retry_at = 0.0
        self._lock = asyncio.Lock()

    async def role(self, token: str) -> AdminRole | None:
        if not token or len(token) > 8192 or not COMPACT.fullmatch(token):
            return None
        try:
            header = jwt.get_unverified_header(token)
            kid = header.get("kid")
            if header.get("alg") != "ES256" or not isinstance(kid, str) or not kid.strip():
                return None
            key = await self._key(kid)
            if key is None:
                return None
            claims = jwt.decode(
                token, key, algorithms=["ES256"], issuer="tourist-member", audience="support-admin",
                options={"require": ["exp", "iat", "sub", "jti", "role"], "verify_iat": False},
            )
            issued_at, expires_at = claims["iat"], claims["exp"]
            if (type(issued_at) is not int or type(expires_at) is not int
                    or ("nbf" in claims and type(claims["nbf"]) is not int)
                    or issued_at > time.time() + 30 or not 0 < expires_at - issued_at <= 900):
                return None
            if any(str(UUID(claims[name])) != claims[name].lower() for name in ("sub", "jti")):
                return None
            return AdminRole(claims["role"])
        except (jwt.InvalidTokenError, ValueError, TypeError, AttributeError, OverflowError):
            return None

    async def _key(self, kid: str) -> jwt.PyJWK | None:
        if self._monotonic() < self._expires_at and kid in self._keys:
            return self._keys[kid]
        async with self._lock:
            now = self._monotonic()
            fresh = now < self._expires_at
            if fresh and kid in self._keys:
                return self._keys[kid]
            if now < self._retry_at:
                raise UpstreamUnavailable
            if fresh and now < self._next_unknown_refresh:
                return None
            try:
                self._keys = await self._fetch_keys()
            except (httpx.HTTPError, TimeoutError, ValueError, TypeError, jwt.PyJWTError) as failure:
                self._retry_at = self._monotonic() + 5
                raise UpstreamUnavailable from failure
            refreshed_at = self._monotonic()
            self._expires_at = refreshed_at + 600
            self._retry_at = 0.0
            self._next_unknown_refresh = refreshed_at + 30 if fresh or kid not in self._keys else 0.0
            return self._keys.get(kid)

    async def _fetch_keys(self) -> dict[str, jwt.PyJWK]:
        data = bytearray()
        async with asyncio.timeout(3), self._jwks.stream("GET", self._jwks_url) as response:
            if response.status_code != 200:
                raise ValueError("Unexpected JWKS response status")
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
            if not isinstance(kid, str) or not kid.strip() or kid in keys:
                raise ValueError("Invalid JWKS key ID")
            x, y = row.get("x"), row.get("y")
            if not isinstance(x, str) or not isinstance(y, str):
                raise TypeError("Invalid JWKS key coordinates")
            keys[kid] = jwt.PyJWK.from_dict({"kty": "EC", "crv": "P-256", "x": x, "y": y}, algorithm="ES256")
        if not keys:
            raise ValueError("No ES256 verification keys in JWKS")
        return keys

    async def close(self) -> None:
        await self._jwks.aclose()
