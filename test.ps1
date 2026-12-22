$ErrorActionPreference = 'Stop'
function Invoke-RelayTestCompose {
    docker compose -f compose.yaml -f compose.test.yaml @args
    if ($LASTEXITCODE) { throw "Test command failed with exit code $LASTEXITCODE" }
}

Push-Location -LiteralPath $PSScriptRoot
try {
    Invoke-RelayTestCompose build api web
    Invoke-RelayTestCompose run -T --rm --no-deps api
    Invoke-RelayTestCompose run -T --rm --no-deps web sh -c 'npm test && npm run typecheck'
} finally {
    Pop-Location
}
exit 0
