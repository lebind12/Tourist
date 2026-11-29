local issued = {}
for index = 2, #ARGV do
    local sequence = ARGV[index]
    if redis.call('HGET', KEYS[5], sequence) == 'bot' then
        local expiry = admit(KEYS, {sequence, ARGV[1]})
        if expiry > 0 then
            table.insert(issued, {tonumber(sequence), expiry})
        end
    end
end
return issued
