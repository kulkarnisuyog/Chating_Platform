$ErrorActionPreference = 'Stop'

function Test-RelayHealth([int]$Expected) {
    docker compose exec -T api python check_health.py $Expected
    if ($LASTEXITCODE) { throw "Health check failed (expected readiness $Expected)" }
}

try {
    Push-Location -LiteralPath $PSScriptRoot
    try {
        Test-RelayHealth 200
        docker compose stop redis
        if ($LASTEXITCODE) { throw 'Redis stop failed' }
        Test-RelayHealth 503
    } finally {
        docker compose start --wait redis
        if ($LASTEXITCODE) { throw 'Redis restart failed' }
    }
    Test-RelayHealth 200
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    Pop-Location
}
exit 0
