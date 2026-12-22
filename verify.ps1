$ErrorActionPreference = 'Stop'

function Test-RelayEndpoint([string]$Url, [int]$Expected) {
    $response = Invoke-WebRequest -Uri $Url -SkipHttpErrorCheck -TimeoutSec 8 -NoProxy
    Write-Output "$Url $($response.StatusCode) $($response.Content)"
    if ($response.StatusCode -ne $Expected -or !$response.Headers['X-Request-ID']) {
        throw "Expected $Expected and a request ID from $Url"
    }
}

function Test-RelayHealth([int]$Expected) {
    Test-RelayEndpoint 'http://127.0.0.1:8000/health/live' 200
    Test-RelayEndpoint 'http://127.0.0.1:8000/health/ready' $Expected
    Test-RelayEndpoint 'http://127.0.0.1:3000/health/ready' $Expected
}

Test-RelayHealth 200
try {
    docker compose stop redis
    if ($LASTEXITCODE) { throw 'Redis stop failed' }
    Test-RelayHealth 503
} finally {
    docker compose start --wait redis
    if ($LASTEXITCODE) { throw 'Redis restart failed' }
}
Test-RelayHealth 200
