import os
from hashlib import sha256
from ipaddress import ip_address

from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff
from redis.exceptions import RedisError

RATE_KEY_PREFIX = "tourist:project-rag:rate:"
REQUESTS_PER_WINDOW = 20
WINDOW_SECONDS = 60

# Set the first request's expiry and count subsequent requests atomically.
TAKE_REQUEST = """
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
    redis.call('SET', KEYS[1], 1, 'EX', ARGV[2])
    return 0
end
if tonumber(redis.call('GET', KEYS[1])) >= tonumber(ARGV[1]) then
    return math.max(math.ceil(ttl / 1000), 1)
end
redis.call('INCR', KEYS[1])
return 0
"""


class RateLimitUnavailable(Exception):
    pass


class RateLimitExceeded(Exception):
    def __init__(self, retry_after: int):
        self.retry_after = retry_after
        super().__init__("Project RAG request limit exceeded")


async def enforce_rate_limit(host: str) -> None:
    url = os.environ.get("PROJECT_RAG_REDIS_URL")
    if not url:
        raise RateLimitUnavailable

    try:
        address = ip_address(host)
        # Treat an IPv4-mapped address as the same client as its IPv4 address.
        host = str(getattr(address, "ipv4_mapped", None) or address)
    except ValueError:
        host = "unknown"
    key = RATE_KEY_PREFIX + sha256(host.encode()).hexdigest()

    try:
        async with Redis.from_url(
            url,
            socket_connect_timeout=2,
            socket_timeout=2,
            retry=Retry(NoBackoff(), 0),
        ) as redis:
            retry_after = await redis.eval(
                TAKE_REQUEST, 1, key, REQUESTS_PER_WINDOW, WINDOW_SECONDS
            )
    except (RedisError, OSError, ValueError) as exc:
        raise RateLimitUnavailable from exc
    if retry_after:
        raise RateLimitExceeded(retry_after)
