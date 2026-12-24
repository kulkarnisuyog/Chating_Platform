$ErrorActionPreference = 'Stop'
$project = "relay-test-$([guid]::NewGuid().ToString('N'))"
function Invoke-RelayTestCompose {
    docker compose -p $project -f compose.test.yaml @args
    if ($LASTEXITCODE) { throw "Test command failed with exit code $LASTEXITCODE" }
}

Push-Location -LiteralPath $PSScriptRoot
$previousPassword = $env:RELAY_TEST_PASSWORD
try {
    $env:RELAY_TEST_PASSWORD = [guid]::NewGuid().ToString('N')
    Invoke-RelayTestCompose build api web browser-api browser-web gateway browsers tls-proof gateway-tls
    try {
        Invoke-RelayTestCompose run -T --rm --no-deps tls-proof
        Invoke-RelayTestCompose up -d --wait test-db test-cache
        Invoke-RelayTestCompose run -T --rm --no-deps api
        Invoke-RelayTestCompose run -T --rm --no-deps web sh -c 'npm test && npm run typecheck'
        Invoke-RelayTestCompose up -d --wait browser-web
        Invoke-RelayTestCompose run -T --rm --no-deps browsers
    } finally {
        Invoke-RelayTestCompose down
    }
} finally {
    $env:RELAY_TEST_PASSWORD = $previousPassword
    Pop-Location
}
exit 0
