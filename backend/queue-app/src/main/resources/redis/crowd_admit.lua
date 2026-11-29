local results = {}
local exchangeKeys = {unpack(KEYS, 1, 7)}
for index = 4, #ARGV, 3 do
    local sequence = ARGV[index]
    local identity = ARGV[index + 1]
    local result = {-1}
    if redis.call('HGET', KEYS[6], sequence) == 'bot'
        and redis.call('HGET', KEYS[5], sequence) == identity then
        exchangeKeys[8] = KEYS[8 + (index - 4) / 3]
        result = admit(exchangeKeys, {sequence, ARGV[1], identity, ARGV[2], ARGV[index + 2], ARGV[3]})
    end
    table.insert(results, result)
end
return results
