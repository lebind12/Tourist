local lifecycle, tail, pointer, pending, waitingBot, waitingActual, actors, ticketIds,
    active, stats, recentExpired, lease, tick, crowdTick = unpack(KEYS)
local observation = ARGV[1]
local closed = ARGV[2]
local deleted = ARGV[3]
local previous = redis.call('HGET', lifecycle, 'observed_at')
local wasClosed = redis.call('HGET', lifecycle, 'closed')
local wasDeleted = redis.call('HGET', lifecycle, 'deleted') or '0'
local transition = redis.call('HGET', lifecycle, 'transition')
if previous and tonumber(observation) <= tonumber(previous) then
    return wasClosed == closed and wasDeleted == deleted and tonumber(transition) or -1
end
if wasClosed ~= closed or wasDeleted ~= deleted then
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
local ttl
if deleted ~= wasDeleted then
    local retained = {tail, pointer, active, actors, ticketIds}
    if deleted == '1' then
        redis.call('DEL', stats, recentExpired, lease, tick, crowdTick)
        local latest = redis.call('ZREVRANGE', active, 0, 0, 'WITHSCORES')
        ttl = math.max(1000, tonumber(latest[2] or 0) - tonumber(ARGV[4]))
        for _, key in ipairs(retained) do
            redis.call('PEXPIRE', key, ttl)
        end
    else
        for _, key in ipairs(retained) do
            redis.call('PERSIST', key)
        end
        redis.call('PERSIST', lifecycle)
    end
end
redis.call('HSET', lifecycle, 'observed_at', observation, 'closed', closed, 'deleted', deleted,
    'transition', transition, 'capacity', ARGV[5], 'rate', ARGV[6], 'opens_at', ARGV[7])
if ttl then
    redis.call('PEXPIRE', lifecycle, ttl)
end
return tonumber(transition)
