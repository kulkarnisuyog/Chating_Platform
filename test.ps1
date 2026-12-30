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
$previousAuthority = $env:RELAY_AUTHORITY_PASSWORD
try {
    $env:RELAY_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
    $env:RELAY_AUTHORITY_PASSWORD = [guid]::NewGuid().ToString('N')
    Invoke-RelayTestCompose build authority
    Invoke-RelayTestCompose up -d --wait authority-db
    Invoke-RelayTestCompose run -T --rm --no-deps authority python -m checkpoints.durable provision
    Invoke-RelayTestCompose up -d --wait authority
    Invoke-RelayTestCompose exec -T authority python -m checkpoints.durable seed
    Invoke-RelayTestCompose stop authority authority-db
    Invoke-RelayTestCompose up -d --force-recreate --wait authority-db
    Invoke-RelayTestCompose up -d --force-recreate --wait authority
    Invoke-RelayTestCompose exec -T authority python -m checkpoints.durable verify
    if ($HotReload) {
        Invoke-RelayTestCompose build browser-api browser-web gateway gateway-tls browsers
        Invoke-RelayTestCompose up -d --wait test-db test-cache
        Invoke-RelayTestCompose up -d --wait browser-web
        Invoke-RelayTestCompose run -T --rm --no-deps browsers
        exit 0
    }
    Invoke-RelayTestCompose build api web browser-api browser-web gateway browsers tls-proof gateway-tls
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
    try { Invoke-RelayTestCompose down -v } finally {
        $env:RELAY_AUTHORITY_PASSWORD = $previousAuthority
        $env:RELAY_TEST_PASSWORD = $previousPassword
        Pop-Location
    }
}
exit 0
