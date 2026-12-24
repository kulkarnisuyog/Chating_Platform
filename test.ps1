param([switch]$HotReload)
$ErrorActionPreference = 'Stop'
$project = "relay-test-$([guid]::NewGuid().ToString('N'))"
function Invoke-RelayTestCompose {
    $overlay = @()
    if ($HotReload) { $overlay = @('-f', 'compose.test-hmr.yaml') }
    docker compose -p $project -f compose.test.yaml @overlay @args
    if ($LASTEXITCODE) { throw "Test command failed with exit code $LASTEXITCODE" }
}

Push-Location -LiteralPath $PSScriptRoot
$previousPassword = $env:RELAY_TEST_PASSWORD
try {
    $env:RELAY_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
    if ($HotReload) {
        try {
            Invoke-RelayTestCompose build browser-api browser-web gateway gateway-tls browsers
            Invoke-RelayTestCompose up -d --wait test-db test-cache
            Invoke-RelayTestCompose up -d --wait browser-web
            Invoke-RelayTestCompose run -T --rm --no-deps browsers
        } finally {
            Invoke-RelayTestCompose down
        }
        exit 0
    }
    Invoke-RelayTestCompose build api web browser-api browser-web gateway browsers tls-proof gateway-tls
    try {
        Invoke-RelayTestCompose run -T --rm --no-deps tls-proof
        Invoke-RelayTestCompose up -d --wait test-db test-cache
        Invoke-RelayTestCompose run -T --rm --no-deps api
        Invoke-RelayTestCompose run -T --rm --no-deps web sh -c 'npm test && npm run typecheck'
        Invoke-RelayTestCompose up -d --wait browser-web
        Invoke-RelayTestCompose run -T --rm --no-deps browsers
        # Keep raw logs out of the terminal and CI artifacts, even on failure.
        $logs = Invoke-RelayTestCompose logs --no-color browser-api browser-web gateway
        if (!($logs -match '/api/v1/users/me')) { throw 'Missing API log control' }
        if ($logs -match 'FrapeBoundaryCanary') { throw 'Profile data reached service logs' }
        Write-Output 'Service log privacy check passed'
    } finally {
        Invoke-RelayTestCompose down
    }
} finally {
    $env:RELAY_TEST_PASSWORD = $previousPassword
    Pop-Location
}
exit 0
