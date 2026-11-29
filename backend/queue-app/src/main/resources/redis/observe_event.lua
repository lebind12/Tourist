local lifecycle, tail, pointer, pending, waitingBot, waitingActual, actors, ticketIds = unpack(KEYS)
local observation = ARGV[1]
local closed = ARGV[2]
local previous = redis.call('HGET', lifecycle, 'observed_at')
local wasClosed = redis.call('HGET', lifecycle, 'closed')
local transition = redis.call('HGET', lifecycle, 'transition')
if previous and tonumber(observation) <= tonumber(previous) then
    return wasClosed == closed and tonumber(transition) or -1
end
if wasClosed ~= closed then
    transition = observation
    if closed == '1' then
        for _, key in ipairs({waitingBot, waitingActual, pending}) do
            for _, sequence in ipairs(redis.call('ZRANGE', key, 0, -1)) do
                redis.call('HDEL', actors, sequence)
                redis.call('HDEL', ticketIds, sequence)
            end
            redis.call('DEL', key)
        end
        local last = redis.call('GET', tail) or '0'
        if tonumber(last) > tonumber(redis.call('GET', pointer) or '0') then
            redis.call('SET', pointer, last)
        end
    end
end
redis.call('HSET', lifecycle, 'observed_at', observation, 'closed', closed, 'transition', transition)
return tonumber(transition)
