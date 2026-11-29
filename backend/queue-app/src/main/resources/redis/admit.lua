local pointerKey, pending, active, stats, ticketIds, actors = unpack(KEYS)
local sequence = ARGV[1]
local now = tonumber(ARGV[2])
local identity = redis.call('HGET', ticketIds, sequence) or redis.call('HGET', actors, sequence)
if identity ~= ARGV[3] then
    return -1
end
local pointer = tonumber(redis.call('GET', pointerKey) or 0)
if tonumber(sequence) > pointer then
    return 0
end
local deadline = tonumber(redis.call('ZSCORE', pending, sequence) or 0)
if deadline <= now then
    return -1
end
redis.call('ZREM', pending, sequence)
redis.call('ZADD', active, ARGV[4], sequence)
redis.call('HINCRBY', stats, 'issued', 1)
redis.call('HINCRBY', stats, 'issued:' .. math.floor(now / 60000), 1)
redis.call('HINCRBY', stats, 'second:' .. math.floor(now / 1000), 1)
return tonumber(ARGV[4])
