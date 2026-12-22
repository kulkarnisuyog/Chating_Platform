$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (!(Test-Path -LiteralPath .env)) {
        $password = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
        $template = Get-Content -Raw -LiteralPath .env.example
        $content = $template.Replace('POSTGRES_PASSWORD=', "POSTGRES_PASSWORD=$password")
        New-Item -Path .env -ItemType File -Value $content | Out-Null
    }
    docker compose up -d --build --wait --wait-timeout 180
    if ($LASTEXITCODE) { throw 'Compose startup failed. See README troubleshooting.' }
    docker compose ps
    if ($LASTEXITCODE) { throw 'Could not list services' }
} finally {
    Pop-Location
}
exit 0
