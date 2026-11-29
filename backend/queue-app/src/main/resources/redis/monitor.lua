local tailKey, pointerKey, pendingKey, activeKey, waitingBot, waitingActual, actors, stats, recentExpired, lifecycle = unpack(KEYS)
local now = tonumber(ARGV[1])
local tail = tonumber(redis.call('GET', tailKey) or 0)
local pointer = tonumber(redis.call('GET', pointerKey) or 0)
local live = '(' .. tostring(now)
local closed = (redis.call('HGET', lifecycle, 'closed') or ARGV[2]) == '1'

local function marker(sequence)
    return redis.call('HGET', actors, sequence) or 'actual'
end

local waiting = {}
local seen = {}
local function appendWaiting(sequences)
    for _, sequence in ipairs(sequences) do
        if not seen[sequence] then
            seen[sequence] = true
            table.insert(waiting, {sequence, 0, marker(sequence)})
        end
    end
end
if not closed then
    appendWaiting(redis.call('ZRANGE', waitingActual, 0, 31))
    appendWaiting(redis.call('ZREVRANGE', waitingActual, 0, 31))
end

local function liveSamples(key)
    local samples = {}
    local entries = redis.call('ZREVRANGEBYSCORE', key, '+inf', live, 'WITHSCORES', 'LIMIT', 0, 64)
    for index = 1, #entries, 2 do
        local sequence = entries[index]
        table.insert(samples, {sequence, entries[index + 1], marker(sequence)})
    end
    return samples
end

local expired = {}
local entries = redis.call('ZREVRANGEBYSCORE', recentExpired, '+inf', now - 10000, 'WITHSCORES', 'LIMIT', 0, 40)
for index = 1, #entries, 2 do
    local sequence, actor = string.match(entries[index], '^([^:]+):(.+)$')
    table.insert(expired, {sequence, entries[index + 1], actor})
end

local function stat(field)
    return tonumber(redis.call('HGET', stats, field) or 0)
end
local trend = {}
local minute = math.floor(now / 60000)
for bucket = minute - 9, minute do
    table.insert(trend, {stat('issued:' .. bucket), stat('expired:' .. bucket)})
end

return {
    tail, closed and tail or pointer, closed and 0 or redis.call('ZCARD', waitingBot),
    closed and 0 or redis.call('ZCOUNT', pendingKey, live, '+inf'), redis.call('ZCOUNT', activeKey, live, '+inf'),
    stat('simulatedArrivals'), stat('issued'), stat('expired'), stat('second:' .. (math.floor(now / 1000) - 1)),
    waiting, closed and {} or liveSamples(pendingKey), liveSamples(activeKey), expired, trend
}
