local tail, waiting, actors, stats, tick, ticketIds, lifecycle, pointerKey = unpack(KEYS)
if redis.call('HGET', lifecycle, 'closed') == '1'
    or (ARGV[4] == '1' and redis.call('HEXISTS', lifecycle, 'observed_at') == 0) then
    return {-1}
end
local tailSequence = tonumber(redis.call('GET', tail) or 0)
local pointer = tonumber(redis.call('GET', pointerKey) or 0)
local remaining = tonumber(ARGV[3]) - math.max(0, tailSequence - pointer)
local count = math.min(tonumber(ARGV[1]), remaining)
if count <= 0 or not redis.call('SET', tick, '1', 'NX', 'PX', 1000) then
    return {}
end

local last = redis.call('INCRBY', tail, count)
local first = last - count + 1
local tickets = {}
for sequence = first, last do
    local identity = ARGV[2] .. ':' .. sequence
    redis.call('ZADD', waiting, sequence, sequence)
    redis.call('HSET', actors, sequence, 'bot')
    redis.call('HSET', ticketIds, sequence, identity)
    table.insert(tickets, {sequence, identity})
end
redis.call('HINCRBY', stats, 'simulatedArrivals', count)
return tickets
