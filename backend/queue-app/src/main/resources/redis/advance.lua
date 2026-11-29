local tailKey, pointerKey, pendingKey, activeKey, lease, tick, waitingBot, waitingActual,
    actors, stats, recentExpired, ticketIds, lifecycle = unpack(KEYS)
if redis.call('HGET', lifecycle, 'deleted') == '1'
    or (ARGV[5] == '1' and redis.call('HEXISTS', lifecycle, 'observed_at') == 0) then
    return 0
end
local owner = redis.call('GET', lease)
if not owner then
    redis.call('SET', lease, ARGV[1], 'NX', 'PX', 2500)
elseif owner == ARGV[1] then
    redis.call('PEXPIRE', lease, 2500)
else
    return -1
end
if not redis.call('SET', tick, '1', 'NX', 'PX', 1000) then
    return -1
end

local now = tonumber(ARGV[2])
local minute = math.floor(now / 60000)
local second = math.floor(now / 1000)
local function expire(key)
    local sequences = redis.call('ZRANGEBYSCORE', key, '-inf', now)
    for _, sequence in ipairs(sequences) do
        local actor = redis.call('HGET', actors, sequence) or 'actual'
        redis.call('ZADD', recentExpired, now, sequence .. ':' .. actor)
        redis.call('HDEL', actors, sequence)
        redis.call('HDEL', ticketIds, sequence)
    end
    redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
    return #sequences
end
local expired = expire(pendingKey) + expire(activeKey)
if expired > 0 then
    redis.call('HINCRBY', stats, 'expired', expired)
    redis.call('HINCRBY', stats, 'expired:' .. minute, expired)
end
redis.call('ZREMRANGEBYSCORE', recentExpired, '-inf', now - 10000)
for _, field in ipairs(redis.call('HKEYS', stats)) do
    local kind, bucket = string.match(field, '^(%a+):(%d+)$')
    if kind == 'second' and tonumber(bucket) < second - 1
        or kind and kind ~= 'second' and tonumber(bucket) < minute - 9 then
        redis.call('HDEL', stats, field)
    end
end
if redis.call('HGET', lifecycle, 'closed') == '1' then
    return 0
end
local tail = tonumber(redis.call('GET', tailKey) or 0)
local pointer = tonumber(redis.call('GET', pointerKey) or 0)
local capacity = tonumber(redis.call('HGET', lifecycle, 'capacity') or ARGV[3])
local rate = tonumber(redis.call('HGET', lifecycle, 'rate') or ARGV[4])
local opensAt = tonumber(redis.call('HGET', lifecycle, 'opens_at') or 0)
local free = capacity - redis.call('ZCARD', pendingKey) - redis.call('ZCARD', activeKey)
local count = now < opensAt and 0 or math.max(0, math.min(free, rate, tail - pointer))
if count > 0 then
    local deadline = now + 10000
    for sequence = pointer + 1, pointer + count do
        redis.call('ZADD', pendingKey, deadline, tostring(sequence))
    end
    redis.call('INCRBY', pointerKey, count)
    redis.call('ZREMRANGEBYSCORE', waitingBot, '-inf', pointer + count)
    redis.call('ZREMRANGEBYSCORE', waitingActual, '-inf', pointer + count)
end
return count
