param(
    [ValidateSet('setup','isolated','status','renew','uninstall')]
    [string]$Action = 'status'
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Use certificates.sh on macOS or Linux.' }
$base = if ($env:FRAPE_TLS_DIR) { $env:FRAPE_TLS_DIR } else { Join-Path $HOME '.frape/tls' }
$base = [IO.Path]::GetFullPath($base)
if ($base.StartsWith("$PSScriptRoot\", [StringComparison]::OrdinalIgnoreCase) -or $base -eq $PSScriptRoot) {
    throw 'Certificate storage must be outside the repository.'
}
$root = Join-Path $base 'root.crt'
$tool = Join-Path $PSScriptRoot 'infrastructure/tls'
$image = (Get-Content -Raw -LiteralPath (Join-Path $tool 'image')).Trim()

function Invoke-FrapeIssuer([string]$Operation) {
    $interactive = @()
    if ($Operation -in 'init','renew') {
        if ([Console]::IsInputRedirected) { throw 'Certificate creation or renewal requires a terminal.' }
        $interactive = @('-it')
    }
    docker run --rm @interactive --read-only --network none --memory 128m --memory-swap 128m `
        --ulimit core=0 --tmpfs /work:rw,noexec,nosuid,nodev,mode=0700 `
        --mount "type=bind,src=$tool,dst=/tool,readonly" --mount "type=bind,src=$base,dst=/out" `
        --entrypoint sh $image /tool/issue.sh $Operation
    if ($LASTEXITCODE) { throw "Certificate $Operation failed. Check Docker and certificate expiry." }
}

if ($Action -eq 'isolated' -and !$env:FRAPE_TLS_DIR) { throw 'Set FRAPE_TLS_DIR to a new isolated test directory.' }
if (!(Test-Path -LiteralPath $base)) {
    if ($Action -notin 'setup','isolated') { throw 'No existing certificate directory.' }
    New-Item -ItemType Directory -Path $base | Out-Null
    $acl = Get-Acl -LiteralPath $base
    $acl.SetAccessRuleProtection($true,$false)
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    Set-Acl -LiteralPath $base -AclObject $acl
}
$folder = Get-Item -LiteralPath $base
if (!$folder.PSIsContainer) { throw 'Expected a TLS directory.' }
if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing a linked certificate directory.' }
if (Test-Path -LiteralPath $root -PathType Container) {
    throw 'TLS setup failed: root.crt is a directory. Expected a certificate file. Inspect the TLS directory before retrying.'
}
if ($Action -eq 'setup' -and !(Test-Path -LiteralPath $root) -and (Get-ChildItem -Force -LiteralPath $base)) {
    throw 'TLS setup failed: root.crt is missing from a nonempty directory. Inspect the existing files before retrying.'
}
$acl = Get-Acl -LiteralPath $base
if (!$acl.AreAccessRulesProtected -or ($acl.Access | Where-Object {
    $_.AccessControlType -eq 'Allow' -and
    $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
})) { throw 'Use an owner-only certificate directory.' }
if ($Action -eq 'isolated') {
    Invoke-FrapeIssuer isolated
    return
}
if ($Action -eq 'renew') { Invoke-FrapeIssuer renew; return }
if ($Action -ne 'uninstall') {
    if ($Action -eq 'setup' -and !(Test-Path -LiteralPath $root)) {
        Invoke-FrapeIssuer init
    } elseif ($Action -eq 'setup') { Invoke-FrapeIssuer prepare }
    else { Invoke-FrapeIssuer status }
}
$cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($root)
$store = [Security.Cryptography.X509Certificates.X509Store]::new('Root','CurrentUser')
try {
    $store.Open('ReadOnly')
    $trusted = $store.Certificates.Contains($cert)
    $remove = $Action -eq 'uninstall'
    Write-Output "Windows CurrentUser Root trust for $($cert.Subject) ($($cert.Thumbprint)): $trusted"
    if ($Action -eq 'status' -or ($remove -ne $trusted)) { return }
    if ([Console]::IsInputRedirected) { throw 'Trust changes require explicit interactive approval.' }
    $verb = if ($remove) { 'REMOVE' } else { 'TRUST' }
    Write-Output "Expires $($cert.NotAfter). Trust affects this Windows user. Undo with .\certificates.ps1 uninstall."
    if ((Read-Host "Type $verb to change this exact CA in CurrentUser Root") -cne $verb) {
        throw 'Trust change declined. No services started.'
    }
    $store.Close()
    $store.Open('ReadWrite')
    if ($remove) { $store.Remove($cert) } else { $store.Add($cert) }
    if ($store.Certificates.Contains($cert) -eq $remove) { throw 'Trust change could not be verified.' }
} finally { $store.Close(); $cert.Dispose() }
