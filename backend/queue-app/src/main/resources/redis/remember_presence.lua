local sequence = ARGV[1]
local pointer = tonumber(redis.call('GET', KEYS[1]) or 0)
if tonumber(sequence) > pointer then
    redis.call('ZADD', KEYS[4], sequence, sequence)
elseif not redis.call('ZSCORE', KEYS[2], sequence) and not redis.call('ZSCORE', KEYS[3], sequence) then
    return 0
end
redis.call('HSET', KEYS[5], sequence, ARGV[2])
return 1
