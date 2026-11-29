local results = {}
local now = tonumber(ARGV[1])
local pointer = tonumber(redis.call('GET', KEYS[1]) or 0)
for index = 3, #ARGV, 3 do
    local sequence = ARGV[index]
    local identity = ARGV[index + 1]
    local result = 0
    if redis.call('HGET', KEYS[6], sequence) == 'bot'
        and redis.call('HGET', KEYS[5], sequence) == identity then
        if ARGV[index + 2] == '1' then
            if tonumber(ARGV[2]) > now and admit(KEYS, {sequence, ARGV[1], identity, ARGV[2]}) > 0 then
                result = 1
            end
        elseif tonumber(sequence) <= pointer and tonumber(redis.call('ZSCORE', KEYS[2], sequence) or 0) > now then
            result = 2
        end
    end
    table.insert(results, result)
end
return results
