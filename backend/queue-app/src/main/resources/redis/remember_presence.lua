local sequence = ARGV[1]
if redis.call('HGET', KEYS[1], sequence) ~= ARGV[2] then
    return 0
end
redis.call('HSET', KEYS[2], sequence, ARGV[3])
return 1
