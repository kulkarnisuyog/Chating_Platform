$ErrorActionPreference = 'Stop'

function Test-RelayHealth([int]$Expected) {
    docker compose @options exec -T api python check_health.py $Expected
    if ($LASTEXITCODE) { throw "Health check failed (expected readiness $Expected)" }
}

function Restore-RelayRedis {
    docker compose @options start redis
    if ($LASTEXITCODE) { throw 'Redis restart failed' }
    $redisId = docker compose @options ps -q redis
    if ($LASTEXITCODE -or !$redisId) { throw 'Redis container unavailable' }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ($timer.Elapsed.TotalSeconds -lt 60) {
        $health = docker inspect --format '{{.State.Health.Status}}' $redisId
        if ($LASTEXITCODE) { throw 'Could not inspect Redis health' }
        if ($health -eq 'healthy') {
            docker compose @options exec -T api python check_health.py 200
            if ($LASTEXITCODE -eq 0) { return }
        }
        Start-Sleep -Seconds 1
    }
    throw 'Timed out after 60s waiting for healthy Redis and HTTP 200 readiness.'
}

$result = 0
Push-Location -LiteralPath $PSScriptRoot
try {
    $options = @()
    if (Test-Path -LiteralPath .env.development) {
        $options = @('--env-file', '.env.development', '--env-file', '.env')
    }
    try {
        docker compose @options exec -T nginx sh -ec 'test $(stat -c %a /run/frape-key/leaf.key) = 600; nginx -t; curl -fsS --cacert /run/frape-ca/root.crt https://127.0.0.1:8443/docs >/dev/null'
        if ($LASTEXITCODE) { throw 'HTTPS key, configuration or docs check failed' }
        docker compose @options exec -T -u nginx nginx sh -ec 'test ! -r /run/frape-key/leaf.key; test ! -r /root/frape-server/leaf.key'
        if ($LASTEXITCODE) { throw 'The worker can access the TLS key' }
        Test-RelayHealth 200
        docker compose @options stop redis
        if ($LASTEXITCODE) { throw 'Redis stop failed' }
        Test-RelayHealth 503
    } catch {
        $result = if ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }
        [Console]::Error.WriteLine($_.Exception.Message)
    } finally {
        try {
            Restore-RelayRedis
        } catch {
            [Console]::Error.WriteLine("Redis recovery failed: $($_.Exception.Message)")
            if ($result -eq 0) { $result = 1 }
        }
    }
} finally {
    Pop-Location
}
exit $result
