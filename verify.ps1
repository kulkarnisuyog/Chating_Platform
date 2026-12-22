$ErrorActionPreference = 'Stop'

function Test-RelayHealth([int]$Expected) {
    docker compose @options exec -T api python check_health.py $Expected
    if ($LASTEXITCODE) { throw "Health check failed (expected readiness $Expected)" }
}

try {
    Push-Location -LiteralPath $PSScriptRoot
    $options = @()
    if (Test-Path -LiteralPath .env.development) {
        $options = @('--env-file', '.env.development', '--env-file', '.env')
    }
    try {
        Test-RelayHealth 200
        docker compose @options stop redis
        if ($LASTEXITCODE) { throw 'Redis stop failed' }
        Test-RelayHealth 503
    } finally {
        docker compose @options start --wait redis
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
