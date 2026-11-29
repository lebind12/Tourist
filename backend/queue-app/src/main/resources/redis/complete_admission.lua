local active, receipt, ticketIds, actors = unpack(KEYS)
local sequence, expectedReceipt = unpack(ARGV)
if redis.call('GET', receipt) ~= expectedReceipt then
    return 0
end
local removed = redis.call('ZREM', active, sequence)
if removed == 1 then
    redis.call('DEL', receipt)
    redis.call('HDEL', ticketIds, sequence)
    redis.call('HDEL', actors, sequence)
end
return removed
