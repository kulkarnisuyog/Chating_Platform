# Frap-E local HTTPS (3.2a.1)

Use [setup](../README.md#quick-start) from a trusted checkout. The application listens at [localhost](https://localhost:3000/). [API documentation](https://127.0.0.1:8443/docs) has a separate loopback host and port and exposes only the documentation and schema. The docs gateway strips cookies and Authorization. Browser cookies do not isolate ports. Avoid running untrusted applications on localhost.

## First use

1. Start Docker with Linux containers. Use an interactive terminal. On Windows use PowerShell 5.1 or 7. On macOS use the system security and openssl tools. Linux requires openssl, sudo and the distribution CA tools (ca-certificates with update-ca-certificates or update-ca-trust). The pinned signing tool runs in Docker.
2. Keep the original Compose project name and database settings. An existing HTTP WEB_ORIGIN override must be removed or changed explicitly to the HTTPS localhost origin with the configured port. Setup preserves existing environment files. Use unprivileged ports and avoid the default HTTPS port 443, which browsers omit from Origin.
3. Run `./setup.sh` or `.\setup.ps1`. Choose and confirm a strong issuer passphrase when prompted. Frap-E never saves this passphrase. OpenSSL reads it at the interactive prompt to encrypt or unlock the intermediate key in `issuer.enc`. Save it in your password manager. The local utility prints the public root fingerprint, intended trust store and expiry. Verify those details. Type `TRUST` only if you agree to trust this root. The OS may also require confirmation. A declined prompt stops startup. It leaves generated certificates available for another attempt.
4. Restart the browser. Check the application, status and documentation URLs. A move from HTTP creates a new browser origin. Sign in again. HTTPS uses a Secure, HttpOnly, SameSite=Strict host-only refresh cookie. Mock OTP still requires explicit development mode.
5. If the browser reports an untrusted issuer, stop. Check the hostname, date, fingerprint and browser store. Firefox or Chromium installations using independent stores may need a manual import of **only root.crt** in browser certificate settings under Authorities. Confirm the same fingerprint before authorizing web trust. Remove that entry separately when uninstalling. Never import issuer.crt as a trust anchor or accept a certificate exception.

The Windows script uses CurrentUser Root. macOS uses the login keychain for SSL. Linux changes the system CA directory for all users only after approval. On managed or shared machines consult the administrator first. Non-interactive normal setup requires existing trusted certificates, no signing or unlock prompt and no trust changes. Isolated CI setup uses a fresh private directory via the FRAPE_TLS_DIR process environment and `--isolated` or `-Isolated`. It never installs host trust and leaves no renewable issuer. Do not use isolated mode as an interactive browser setup.

## Startup checks

Run setup before starting Compose directly, including on upgrades. Setup verifies the certificate chain and server key, then publishes a copy of the public root at `public/root.crt`. The API receives only the read-only public directory. Nginx also receives the read-only server directory. Neither service mounts the CA workspace. The original `root.crt` remains the certificate used for host trust.

Both directories contain an empty `run-setup-first.env` file. Compose must open these required files before sending bind mounts to Docker. Leave them empty and private. Docker Desktop on Windows can create missing bind sources even with `create_host_path: false`. Directory mounts also prevent a missing certificate filename from becoming a host directory. The services check the files at startup. A failed check requires inspecting the installation before retrying. Do not delete the CA or its trust record as a troubleshooting shortcut.

The [mount regression test](../infrastructure/tls/test/mounts.ps1) uses temporary fixtures and a unique project. Run `powershell.exe -NoProfile -File infrastructure/tls/test/mounts.ps1` on Windows. Linux CI runs it with PowerShell 7. It checks direct Compose startup with and without hot reload, missing directories, and missing or directory-valued certificate and key files.

## Keys and renewal

The default storage directory is `.frape/tls` under the current user's home, outside the checkout. Override FRAPE_TLS_DIR in the shell, consistently for all commands, if a separate hierarchy is needed. Choose an unused path outside any build context. Protect this location from backups, other users and synchronization. POSIX setup expects owner mode 0700 and Windows setup creates an owner-only ACL. Use a local trusted Docker daemon.

| Operation | PowerShell | macOS / Linux |
| --- | --- | --- |
| Check chain, fingerprint and expiry | `.\certificates.ps1 status` | `./certificates.sh status` |
| Renew the leaf | `.\certificates.ps1 renew` | `./certificates.sh renew` |
| Remove trust | `.\certificates.ps1 uninstall` | `./certificates.sh uninstall` |

The 90-day leaf needs renewal when 14 days or less remain. Setup stops and requests renewal. Unlock the encrypted issuer with the renewal command, then rerun setup. The changed chain causes Compose to recreate the gateway. No data volume needs to be removed.

For uninstall, stop services, verify the fingerprint and type `REMOVE`. Uninstall preserves files. After confirming removal from every affected trust store, remove only the dedicated generated certificate directory if retiring it. Check other checkouts that share the same root first. If the passphrase is lost, the CA approaches its two-year expiry, or a key might be compromised, uninstall, retire the directory and repeat first use with a fresh hierarchy.

### Windows removal from a new PowerShell window

Open PowerShell 5.1 or 7 as the same Windows user in the repository root. Restore any custom `FRAPE_TLS_DIR` and Compose project override used at setup first. Leave the certificate files in place. These commands read the public certificate again so they work independently of the installation window.

```powershell
$ErrorActionPreference = 'Stop'
$base = if ($env:FRAPE_TLS_DIR) { $env:FRAPE_TLS_DIR } else { Join-Path $HOME '.frape/tls' }
$path = (Resolve-Path -LiteralPath (Join-Path $base 'root.crt')).ProviderPath
$root = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($path)
$thumbprint = $root.Thumbprint
$root.Dispose()
Write-Output "Expected root thumbprint $thumbprint"
$options = @()
if (Test-Path -LiteralPath '.env.development') {
    $options = @('--env-file', '.env.development', '--env-file', '.env')
}
docker compose @options stop
if ($LASTEXITCODE) { throw 'Compose stop failed' }
.\certificates.ps1 uninstall
Test-Path -LiteralPath "Cert:\CurrentUser\Root\$thumbprint"
```

At the prompt, compare the displayed thumbprint with the one recorded at installation. Type `REMOVE` only if they match. The final command must print `False`. Restart browsers and separately remove any trust you manually added to browser-specific stores. Interactive Windows removal and native browser verification remain untested.

## Isolation and verification

- A digest-pinned [OpenSSL](https://openssl-library.org/source/license/index.html) container (3.5.10, Apache-2.0) replaces the proposed host Smallstep download. It uses a read-only filesystem, no network, disabled core dumps and a private tmpfs. Signing stops if the tool cannot establish tmpfs and swap protection. On an incompatible rootless or cgroup setup, fix memory and swap controls before retrying.
- The temporary root signs a single constrained issuer. Immediately afterward the tool unlinks the root private key and checks the remaining key against the root public key. A trap handles error exits. Container teardown discards scratch space. The encrypted issuer is needed only for local renewal. A strong passphrase protects a stolen copy of the issuer file against immediate signing use, though offline guessing is possible. It does not protect the separate server key, an unlocked process or a compromised host. Isolated browser tests discard the issuer and have no developer passphrase. The root public certificate, issuer public certificate, encrypted issuer and server directory are the only normal outputs. No private key enters a build context or image. These checks cover application files, without promising forensic erasure from a compromised host or VM snapshot.
- The root and issuer restrict DNS to localhost with descendants excluded and IPs to 127.0.0.1/32 and ::1/128. The issuer has a critical constraint and cannot create a further CA. Checking an intermediate matters because a trusted root can sit outside [path validation](https://www.rfc-editor.org/rfc/rfc5280.html#section-6.1.1).
- Nginx gets the server directory read-only beneath its protected root home. The UID 0 master uses a 0600 copy in private tmpfs to normalize Docker Desktop permission differences. UID 101 workers must be unable to read either path. Only the public root is supplied to health clients. Rootless Docker maps container root to the daemon owner. A different host owner or user-namespace mapping can prevent access. Use the same Docker user for certificate generation and startup. Stop on permission errors. Do not grant world read access or add privileged capabilities.
- The [CI lifecycle check](../infrastructure/tls/test/lifecycle.sh) verifies issuer encryption, renewal, the exported file list and absence of any remaining root private key. The [browser proof](../infrastructure/tls/test/proof.sh) uses disposable Linux stores for Chromium NSS, Firefox profile NSS and WebKit system trust. Each engine rejects untrusted and removed roots, accepts all three allowed names and rejects four disallowed SANs while matching controls succeed. No developer trust changes occur. Only this disposable control test generates an unrestricted hierarchy.
- The account and session browser tests use the [HTTPS gateway with enforced security headers](security/browser-hardening-plan.md#enforced-browser-policy-32a2). Only the insecure-context test visits an unpublished HTTP listener. The dedicated ingress check exercises real HTTPS login, refresh rotation, wrong origins and forwarding headers. The regular verification scripts validate Nginx key access, TLS, docs and Redis recovery.

Local results covered Docker Desktop on Windows, isolated PowerShell 5.1 and 7 setup, Linux container browser trust, non-root signing, rotation and HTTPS verification. Native Windows trust prompts, macOS and Linux host setup, host browser stores, rootless Docker and ARM hardware still need platform testing. This is local development infrastructure. Interactive Windows trust installation and removal and native Windows browser trust remain untested. Production certificates remain outside this checkpoint.
