local pointerKey, pending, active, stats, ticketIds, actors, lifecycle, receipt = unpack(KEYS)
local sequence = ARGV[1]
local now = tonumber(ARGV[2])
local identity = redis.call('HGET', ticketIds, sequence) or redis.call('HGET', actors, sequence)
if identity ~= ARGV[3] then
    return {-1}
end
local activeUntil = tonumber(redis.call('ZSCORE', active, sequence) or 0)
if activeUntil > now then
    local issued = redis.call('GET', receipt)
    return issued and {activeUntil, issued} or {-1}
end
if (redis.call('HGET', lifecycle, 'closed') or ARGV[6]) == '1' then
    return {-1}
end
local pointer = tonumber(redis.call('GET', pointerKey) or 0)
if tonumber(sequence) > pointer then
    return {0}
end
local deadline = tonumber(redis.call('ZSCORE', pending, sequence) or 0)
if deadline <= now then
    return {-1}
end
if ARGV[5] == '' then
    return {1}
end
local expiresAt = tonumber(ARGV[4])
if expiresAt <= now then
    return {-1}
end
redis.call('ZREM', pending, sequence)
redis.call('ZADD', active, expiresAt, sequence)
redis.call('SET', receipt, ARGV[5], 'PX', expiresAt - now)
redis.call('HINCRBY', stats, 'issued', 1)
redis.call('HINCRBY', stats, 'issued:' .. math.floor(now / 60000), 1)
redis.call('HINCRBY', stats, 'second:' .. math.floor(now / 1000), 1)
return {expiresAt, ARGV[5]}
