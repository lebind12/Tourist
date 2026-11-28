local owner = redis.call('GET', KEYS[5])
if not owner then
    redis.call('SET', KEYS[5], ARGV[1], 'NX', 'PX', 2500)
elseif owner == ARGV[1] then
    redis.call('PEXPIRE', KEYS[5], 2500)
else
    return -1
end
if not redis.call('SET', KEYS[6], '1', 'NX', 'PX', 1000) then
    return -1
end

local now = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now)
redis.call('ZREMRANGEBYSCORE', KEYS[4], '-inf', now)
local free = tonumber(ARGV[3]) - redis.call('ZCARD', KEYS[3]) - redis.call('ZCARD', KEYS[4])
local tail = tonumber(redis.call('GET', KEYS[1]) or 0)
local pointer = tonumber(redis.call('GET', KEYS[2]) or 0)
local count = math.max(0, math.min(free, tonumber(ARGV[4]), tail - pointer))
if count > 0 then
    local deadline = now + 10000
    for sequence = pointer + 1, pointer + count do
        redis.call('ZADD', KEYS[3], deadline, tostring(sequence))
    end
    redis.call('INCRBY', KEYS[2], count)
end
return count
