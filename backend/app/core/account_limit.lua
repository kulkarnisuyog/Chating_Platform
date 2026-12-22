-- ARGV: unique request ID, then (seconds, allowance) pairs, longest window last.
local key = KEYS[1]
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
local ttl = tonumber(ARGV[#ARGV - 1])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - ttl * 1000)
local delay = 0
for i = 2, #ARGV, 2 do
    local window = tonumber(ARGV[i]) * 1000
    local rank = tonumber(ARGV[i + 1]) - 1
    local event = redis.call('ZREVRANGE', key, rank, rank, 'WITHSCORES')
    if event[2] then
        delay = math.max(delay, math.ceil((event[2] + window - now) / 1000))
    end
end
if delay == 0 then
    redis.call('ZADD', key, now, ARGV[1])
    redis.call('EXPIRE', key, ttl)
end
return delay
