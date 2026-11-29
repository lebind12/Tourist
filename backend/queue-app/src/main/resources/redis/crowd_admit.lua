local issued = {}
for index = 3, #ARGV do
    local sequence = ARGV[index]
    if redis.call('HGET', KEYS[6], sequence) == 'bot' then
        local identity = redis.call('HGET', KEYS[5], sequence) or 'bot'
        local expiry = admit(KEYS, {sequence, ARGV[1], identity, ARGV[2]})
        if expiry > 0 then
            table.insert(issued, {tonumber(sequence), expiry, identity})
        end
    end
end
return issued
