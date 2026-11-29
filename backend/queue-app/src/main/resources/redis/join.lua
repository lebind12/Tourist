local sequence = redis.call('INCR', KEYS[1])
if ARGV[1] == 'bot' then
    redis.call('ZADD', KEYS[2], sequence, sequence)
    redis.call('HSET', KEYS[3], sequence, 'bot')
    redis.call('HINCRBY', KEYS[4], 'simulatedArrivals', 1)
end
return sequence
