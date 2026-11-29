local tail, waiting, actors, stats, tick, ticketIds = unpack(KEYS)
local count = math.min(tonumber(ARGV[1]), 1500 - redis.call('ZCARD', waiting))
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
