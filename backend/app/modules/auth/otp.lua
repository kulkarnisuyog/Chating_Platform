-- Each invocation is one atomic state transition on the single Redis instance.
-- Result: 0 on success, -1 for invalid credentials, positive retry delay otherwise.
local challenge, cooldown, phone_requests, daily, ip_requests, phone_fail, ip_fail = unpack(KEYS)
local action, id, digest, event = unpack(ARGV)
local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
local window = 900
local day = 86400

local function wait_for(key, seconds, limit)
    redis.call('ZREMRANGEBYSCORE', key, '-inf', now - seconds * 1000)
    if redis.call('ZCARD', key) < limit then return 0 end
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    return math.ceil((oldest[2] + seconds * 1000 - now) / 1000)
end

local function record(key, seconds)
    redis.call('ZADD', key, now, event)
    redis.call('EXPIRE', key, seconds)
end

local function blocked(key)
    return math.max(0, math.ceil(redis.call('PTTL', key .. ':blocked') / 1000))
end

local function failed(key, limit)
    redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window * 1000)
    record(key, window)
    if redis.call('ZCARD', key) >= limit then
        redis.call('SET', key .. ':blocked', '1', 'EX', window)
        return window
    end
    return 0
end

local delay = math.max(blocked(phone_fail), blocked(ip_fail))
if delay > 0 then return delay end

if action == 'issue' then
    delay = math.max(0, math.ceil(redis.call('PTTL', cooldown) / 1000),
        wait_for(phone_requests, window, tonumber(ARGV[8])),
        wait_for(daily, day, tonumber(ARGV[9])),
        wait_for(ip_requests, window, tonumber(ARGV[10])))
    if delay > 0 then return delay end
    record(phone_requests, window)
    record(daily, day)
    record(ip_requests, window)
    redis.call('SET', cooldown, '1', 'EX', ARGV[6])
    redis.call('HSET', challenge, 'id', id, 'digest', digest, 'attempts', 0)
    redis.call('EXPIRE', challenge, ARGV[5])
    return 0
end

local current = redis.call('HGET', challenge, 'id')
if current == id and redis.call('HGET', challenge, 'digest') == digest then
    redis.call('DEL', challenge)
    return 0
end

-- Unknown or superseded challenges cost the caller an IP attempt only.
-- They cannot exhaust an unrelated phone's allowance.
delay = failed(ip_fail, tonumber(ARGV[12]))
if current == id then
    delay = math.max(delay, failed(phone_fail, tonumber(ARGV[11])))
    if redis.call('HINCRBY', challenge, 'attempts', 1) >= tonumber(ARGV[7]) then
        redis.call('DEL', challenge)
    end
end
if delay > 0 then return delay end
return -1
