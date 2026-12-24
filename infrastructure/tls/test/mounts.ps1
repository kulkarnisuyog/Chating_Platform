# Run in a separate PowerShell process. No application ports or real TLS material.
$ErrorActionPreference = 'Stop'
$project = "frape-mounts-$([guid]::NewGuid().ToString('N'))"
$scratch = Join-Path ([IO.Path]::GetTempPath()) $project
$env:FRAPE_TLS_DIR = Join-Path $scratch 'missing'
$env:APP_ENV = 'development'
$env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString('N')
$env:JWT_SIGNING_SECRET = [guid]::NewGuid().ToString('N')
$env:OTP_SECRET = [guid]::NewGuid().ToString('N')
$stack = @('compose','-p',$project,'--env-file','.env.example','-f','compose.yaml')

function Assert-TlsFailure([string[]]$Command, [string]$Pattern) {
    $ErrorActionPreference = 'Continue' # Windows PowerShell wraps native stderr in ErrorRecord
    $output = docker @Command 2>&1 | Out-String
    if (!$LASTEXITCODE -or $output -notmatch $Pattern) {
        throw "Expected failure matching $Pattern. Exit $LASTEXITCODE. $output"
    }
}

Push-Location (Join-Path $PSScriptRoot '../../..')
New-Item -ItemType Directory -Path $scratch | Out-Null
try {
    foreach ($mode in 'normal','hmr') {
        $options = $stack
        if ($mode -eq 'hmr') { $options += @('-f','compose.hmr.yaml') }
        Assert-TlsFailure ($options + @('up','-d','--no-build','--no-deps','api')) 'run-setup-first\.env'
        if (Test-Path -LiteralPath $env:FRAPE_TLS_DIR) { throw "Compose up created TLS path in $mode" }
        Write-Output "$mode up rejected missing TLS without creating the TLS directory"
        foreach ($service in 'api','nginx') {
            Assert-TlsFailure ($options + @('run','--rm','-T','--no-deps',$service)) 'run-setup-first\.env'
            if (Test-Path -LiteralPath $env:FRAPE_TLS_DIR) { throw "Created TLS path in $mode $service" }
            Write-Output "$mode $service rejected missing mount without creating the TLS directory"
        }
    }
    $env:FRAPE_TLS_DIR = Join-Path $scratch 'invalid'
    $root = Join-Path $env:FRAPE_TLS_DIR 'root.crt'
    $server = Join-Path $env:FRAPE_TLS_DIR 'server'
    $public = Join-Path $env:FRAPE_TLS_DIR 'public'
    New-Item -ItemType Directory -Path $root,$public | Out-Null
    New-Item -ItemType File -Path (Join-Path $public 'run-setup-first.env') | Out-Null
    Assert-TlsFailure ($stack + @('run','--rm','-T','--no-deps','nginx')) 'run-setup-first\.env'
    if (Test-Path -LiteralPath $server) { throw 'Created missing server directory' }
    New-Item -ItemType Directory -Path $server | Out-Null
    New-Item -ItemType File -Path (Join-Path $server 'run-setup-first.env') | Out-Null
    docker @stack build api nginx
    if ($LASTEXITCODE) { throw 'TLS test build failed' }
    $mounted = Join-Path $public 'root.crt'
    foreach ($service in 'api','nginx') {
        Assert-TlsFailure ($stack + @('run','--rm','-T','--no-deps',$service)) 'TLS startup failed:.*root\.crt'
        if (Test-Path -LiteralPath $mounted) { throw 'Missing root.crt was created' }
        Write-Output "$service rejected absent root.crt inside container"
    }
    New-Item -ItemType Directory -Path $mounted | Out-Null
    foreach ($service in 'api','nginx') {
        Assert-TlsFailure ($stack + @('run','--rm','-T','--no-deps',$service)) 'TLS startup failed:.*root\.crt'
        Write-Output "$service rejected root.crt directory at startup"
    }
    if ($env:OS -eq 'Windows_NT') {
        try { & ./certificates.ps1 status; throw 'Expected invalid root.crt' }
        catch { if ($_.Exception.Message -notmatch 'root\.crt is a directory') { throw } }
    } else {
        $diagnostic = sh ./certificates.sh status 2>&1 | Out-String
        if (!$LASTEXITCODE -or $diagnostic -notmatch 'root\.crt is a directory') { throw 'Expected invalid root.crt' }
    }
    [IO.Directory]::Delete($mounted)
    [IO.File]::WriteAllText($mounted, 'fixture')
    foreach ($name in 'chain.crt','leaf.key') {
        $file = Join-Path $server $name
        $run = $stack + @('run','--rm','-T','--no-deps','nginx')
        Assert-TlsFailure $run "TLS startup failed:.*$name"
        New-Item -ItemType Directory -Path $file | Out-Null
        Assert-TlsFailure $run "TLS startup failed:.*$name"
        [IO.Directory]::Delete($file)
        [IO.File]::WriteAllText($file, 'fixture')
        Write-Output "nginx rejected missing and directory-valued $name"
    }
} finally {
    docker @stack down --volumes
    $cleanupFailed = $LASTEXITCODE
    Pop-Location
    if ((Resolve-Path -LiteralPath $scratch).ProviderPath -eq $scratch -and
        !((Get-Item -LiteralPath $scratch).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $scratch -Recurse -Force
    }
    if ($cleanupFailed) { throw 'TLS test teardown failed' }
}
