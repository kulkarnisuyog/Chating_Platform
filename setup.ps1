param([switch]$InitializeDevelopment)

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
    } elseif ($InitializeDevelopment) {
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
        if ($additions) { Add-Content -LiteralPath .env -Value (@('') + $additions) -Encoding ASCII }
    }
    docker compose up -d --build --wait --wait-timeout 180
    if ($LASTEXITCODE) { throw 'Compose startup failed. See README troubleshooting.' }
    docker compose ps
    if ($LASTEXITCODE) { throw 'Could not list services' }
} finally {
    Pop-Location
}
exit 0
