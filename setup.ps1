param([switch]$InitializeDevelopment, [switch]$Isolated)

$ErrorActionPreference = 'Stop'

function New-RelaySecret {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

Push-Location -LiteralPath $PSScriptRoot
try {
    if (!(Test-Path -LiteralPath .env)) {
        $template = Get-Content -Raw -LiteralPath .env.example
        foreach ($key in 'POSTGRES_PASSWORD','JWT_SIGNING_SECRET','OTP_SECRET') {
            $template = $template.Replace("$key=", "$key=$(New-RelaySecret)")
        }
        New-Item -Path .env -ItemType File -Value $template | Out-Null
    } elseif ($InitializeDevelopment -and !(Test-Path -LiteralPath .env.development)) {
        $existing = Get-Content -LiteralPath .env
        if (($existing -match '^\s*APP_ENV\s*=') -and !($existing -match '^APP_ENV=development$')) {
            throw 'Development initialization requires APP_ENV=development or an absent APP_ENV.'
        }
        $additions = foreach ($key in 'APP_ENV','OTP_PROVIDER','JWT_SIGNING_SECRET','OTP_SECRET') {
            if (!($existing -match "^\s*(export\s+)?$key\s*=")) {
                switch ($key) {
                    APP_ENV { 'APP_ENV=development' }
                    OTP_PROVIDER { 'OTP_PROVIDER=mock' }
                    default { "$key=$(New-RelaySecret)" }
                }
            }
        }
        if ($additions) {
            New-Item -Path .env.development -ItemType File -Value ($additions -join "`n") | Out-Null
        }
    }
    $options = @()
    if (Test-Path -LiteralPath .env.development) {
        $options = @('--env-file', '.env.development', '--env-file', '.env')
    }
    # Compose 2.38.2 opens required service env files during config, too.
    if ($Isolated) {
        & "$PSScriptRoot/certificates.ps1" isolated
    } else {
        & "$PSScriptRoot/certificates.ps1" setup
    }
    $config = docker compose @options config --format json | Out-String | ConvertFrom-Json
    if ($LASTEXITCODE) { throw 'Invalid Compose configuration.' }
    $port = $config.services.nginx.ports[0].published
    $docs = $config.services.nginx.ports[1].published
    if ($config.services.api.environment.WEB_ORIGIN -cne "https://localhost:$port") {
        throw 'Remove the local WEB_ORIGIN override or use https://localhost:<WEB_HOST_PORT>.'
    }
    $tls = if ($env:FRAPE_TLS_DIR) { $env:FRAPE_TLS_DIR } else { Join-Path $HOME '.frape/tls' }
    $previousChain = $env:FRAPE_CHAIN_ID
    try {
        $env:FRAPE_CHAIN_ID = (Get-FileHash -LiteralPath (Join-Path $tls 'server/chain.crt')).Hash
        docker compose @options up -d --build --wait --wait-timeout 180
    } finally { $env:FRAPE_CHAIN_ID = $previousChain }
    if ($LASTEXITCODE) { throw 'Compose startup failed. See README troubleshooting.' }
    docker compose @options ps
    if ($LASTEXITCODE) { throw 'Could not list services' }
    Write-Output "Frap-E https://localhost:$port/  API docs https://127.0.0.1:$docs/docs"
} finally {
    Pop-Location
}
exit 0
