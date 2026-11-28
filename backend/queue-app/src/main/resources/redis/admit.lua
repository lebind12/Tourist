local sequence = tonumber(ARGV[1])
local now = tonumber(ARGV[2])
local pointer = tonumber(redis.call('GET', KEYS[1]) or 0)
if sequence > pointer then
    return 0
end
local deadline = tonumber(redis.call('ZSCORE', KEYS[2], ARGV[1]) or 0)
if deadline <= now then
    return -1
end
redis.call('ZREM', KEYS[2], ARGV[1])
local expiresAt = math.floor(now / 1000) * 1000 + 600000
redis.call('ZADD', KEYS[3], expiresAt, ARGV[1])
redis.call('HINCRBY', KEYS[4], 'issued', 1)
redis.call('HINCRBY', KEYS[4], 'issued:' .. math.floor(now / 60000), 1)
redis.call('HINCRBY', KEYS[4], 'second:' .. math.floor(now / 1000), 1)
return expiresAt
