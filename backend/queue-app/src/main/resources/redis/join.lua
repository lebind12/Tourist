local tail, waitingBot, waitingActual, actors, stats, ticketIds, lifecycle = unpack(KEYS)
if redis.call('HGET', lifecycle, 'closed') == '1'
    or (ARGV[3] == '1' and redis.call('HEXISTS', lifecycle, 'observed_at') == 0) then
    return 0
end
local sequence = redis.call('INCR', tail)
redis.call('HSET', ticketIds, sequence, ARGV[2])
if ARGV[1] == 'bot' then
    redis.call('ZADD', waitingBot, sequence, sequence)
    redis.call('HSET', actors, sequence, 'bot')
    redis.call('HINCRBY', stats, 'simulatedArrivals', 1)
else
    redis.call('ZADD', waitingActual, sequence, sequence)
end
return sequence
