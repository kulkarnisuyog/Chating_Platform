$ErrorActionPreference = 'Stop'

function Test-RelayEndpoint([string]$Url, [int]$Expected) {
    # Keep HTTP errors observable: 503 is expected during the Redis outage.
    $response = @(curl.exe --disable --silent --show-error --noproxy '*' --max-time 8 `
        --dump-header - --output NUL --write-out '%{http_code}' $Url)
    if ($LASTEXITCODE -ne 0) { throw "curl.exe failed for $Url (exit $LASTEXITCODE)" }
    $status = $response[-1]
    Write-Output "$Url $status"
    if ($status -ne "$Expected" -or !($response -match '^X-Request-ID:\s*\S+')) {
        throw "Expected $Expected and a request ID from $Url"
    }
}

function Test-RelayHealth([int]$Expected) {
    Test-RelayEndpoint 'http://127.0.0.1:8000/health/live' 200
    Test-RelayEndpoint 'http://127.0.0.1:8000/health/ready' $Expected
    Test-RelayEndpoint 'http://127.0.0.1:3000/health/ready' $Expected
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
