local version, known = unpack(KEYS)
local observation = tonumber(ARGV[1])
local latest = tonumber(redis.call('GET', version) or 0)
if observation < latest then
    return {-1}
end
if ARGV[2] == 'forget' then
    if observation == latest then
        redis.call('SREM', known, ARGV[3])
    end
    return {}
end

if #ARGV == 2 and redis.call('SCARD', known) > 0 then
    return {-2}
end
redis.call('SET', version, ARGV[1])
local present = {}
for index = 3, #ARGV do
    local event = ARGV[index]
    present[event] = true
    redis.call('SADD', known, event)
end
local deleted = {}
for _, event in ipairs(redis.call('SMEMBERS', known)) do
    if not present[event] then
        table.insert(deleted, event)
    end
end
return deleted
