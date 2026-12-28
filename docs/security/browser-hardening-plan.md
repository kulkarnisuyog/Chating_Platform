# 3.2a browser hardening plan

The [3.2a.1 local HTTPS implementation](../development-https.md) follows 3.2b. The application policy is implemented in 3.2a.2. The [3.2a.3 security tests](#security-tests-32a3) exercise the current account application. The [browser gates](threat-model.md#mandatory-before-33) remain mandatory before 3.3.

## First review — prove trust in CI

Start with a tiny static HTTPS endpoint in an isolated Docker network and the pinned Linux Playwright image. Use a fresh temporary trust store and browser profile for each run. Generate a disposable test hierarchy at runtime on the runner. Give Nginx only its server certificate chain and leaf key. Give the browsers only the public root. Keep all keys out of build contexts, images, logs, traces and artifacts. Discard test trust and runtime secrets on exit, including failure.

1. Establish the negative control in each engine. A clean browser must reject the untrusted endpoint before any HTTP request reaches it.
2. **Chromium** — initialize the temporary user's [NSS shared database](https://chromium.googlesource.com/chromium/src/+/main/docs/linux/cert_management.md) with NSS certutil. Import the root for TLS server trust only. Select the database actually used by the pinned Chromium version and launch as the same user.
3. **Firefox** — create a dedicated temporary profile, initialize its NSS database, import the root there with certutil and launch a persistent Playwright context with that profile. Do not rely on Chromium's database or implicit OS trust.
4. **WebKit** — install the public root into the disposable Linux test container's system CA bundle using update-ca-certificates before starting Playwright WebKit. Confirm the pinned WebKit network process picks up that bundle. This is a hypothesis to prove with the actual binary.
5. Restart each engine after trust changes. Require real navigation, a known response, a secure context and successful same-origin fetch. Repeat against another untrusted chain, an expired leaf and a mismatched hostname. Remove the root, restart with fresh profiles and prove rejection again. No intercepted navigation, certificate exceptions, insecure flags or ignored errors. Stop if an engine cannot enforce the policy.

Run this proof before modifying the application. It covers Linux browser engines. Test real host trust separately on clean Windows, macOS and Linux machines.

## Certificate policy and constraints

A trusted root can sit outside normal [RFC 5280 path validation](https://www.rfc-editor.org/rfc/rfc5280.html#section-6.1.1). Relying solely on root extensions would leave inconsistent protection across clients.

- Generate a dedicated local root and a constrained issuing CA. Trust only the public root. Sign exactly one issuing CA, then destroy the temporary root signing key before installing trust. Never retain an unconstrained signer. Put the same restrictions on the root as defense in depth. Never trust the issuer directly.
- Require a critical nameConstraints extension on the issuer with permitted DNS subtree localhost, IPv4 127.0.0.1/32 and IPv6 ::1/128. Explicitly exclude .localhost descendants. Require CA path length zero on the issuer. Restrict the signing template to TLS server authentication and the three exact SANs. Reject wildcards, alternate name forms and extra names. Verify the encoded extensions before trust. The retained issuer key stays encrypted on the host.
- Prove constraint enforcement independently of the signing template. In isolated tests only, issue otherwise valid leaves under an equivalent constrained issuer with one permitted localhost SAN plus a disallowed SAN. Test an unrelated DNS name, sub.localhost, another loopback IPv4 address and a non-loopback IPv6 address separately. Connect to localhost so hostname matching succeeds. Compare each rejection with the same SANs under a disposable unconstrained control hierarchy that must succeed. Never install that control root on a developer machine. Require positive navigation for each of the three allowed names, including IPv6. Treat unsupported constraint enforcement as a blocker.
- Use a two-year CA lifetime and 90-day leaves. Renew within 14 days of expiry with issuer unlock when required. Replace the hierarchy and repeat the trust prompt on CA expiry or compromise. Uninstall only the recorded root fingerprint from the stores actually modified, confirm removal and offer separate cleanup of generated keys. Preserve unrelated trust, data volumes and configuration.

## Developer setup and key access

Keep the existing setup scripts for PowerShell 5.1 and 7 and POSIX shells. Resolve paths using each user's OS application data location outside the checkout. Use the same digest-pinned OpenSSL container (Apache-2.0) on each host. Generate signing keys only in protected temporary memory. Persist only the encrypted issuer, leaf key and public certificates outside the repository. Use NSS utilities where required (MPL-2.0 with package notices). Document any distro prerequisites and prompts. No host Rust, Node or Python. Preserve existing environment files and configurable ports.

- Show the root fingerprint, intended stores, lifetime, impact and removal command before changing trust. Prefer user trust stores. Ask explicitly before privileged OS changes. Verify Windows certificate store, macOS Keychain, Linux trust bundle and any separate browser profiles. Record only public identifiers for rollback.
- **Declined prompt** — exit nonzero without starting or replacing services. Roll back any partial trust changes made by this invocation, report anything that needs manual removal and show how to retry. Never downgrade to HTTP.
- **Non-interactive setup** — reuse only a valid, already trusted and verified configuration. If trust, privileged changes or issuer unlock are required, exit nonzero with instructions. CI uses the separate isolated proof path, never unattended host trust. If an existing installation uses HTTP, explain the origin change and require explicit migration.
- **Linux** — create a host directory owned by the invoking user with mode 0700 and a server key with mode 0600. Bind-mount only the leaf key and public chain read-only, outside all image builds. In standard rootful Docker, the Nginx root master opens the static key during startup and reload before handing off to unprivileged workers. Workers need no key file access. Test master startup, worker and unrelated host-user denial, renewal and reload. Recreate the container when rotating a single-file bind mount so it sees the new inode. For rootless Docker verify the mapped master UID can read the owner-only file. If user namespace remapping prevents access, use a narrowly scoped ACL for the mapped master UID or stop with guidance. Never broaden group or world permissions. Nginx never receives the issuer key. Use equivalent owner-only ACLs on Windows.
- Validate HTTPS readiness, strict origin checks and Secure host-only session cookies even with development mock OTP. Verify the mock provider remains disabled outside development. Keep the application on one canonical HTTPS origin and isolate interactive API documentation. Preserve current ingress isolation and spoofed-header tests.

## Enforced browser policy (3.2a.2)

The [Next.js proxy](../../frontend/src/proxy.ts) generates a 192-bit nonce per request, replaces any incoming nonce and policy headers and passes the CSP to both the renderer and the response. The root layout forces dynamic rendering. This costs server work on each navigation. Nginx sends no-store for everything except Next.js static assets and applies a closed fallback policy to responses without an application CSP. No nonce-bearing page should be shared or reused.

Scripts start from the fresh nonce. Strict dynamic loading delegates trust to those scripts for lazy chunks. The [Trusted Types policy](../../frontend/src/instrumentation-client.ts) accepts only the script URL setter with a relative JavaScript filename in the local Next.js chunk directory. It does not convert raw HTML or script text. The pinned Turbopack runtime needs the original relative path for chunk registration. Recheck this boundary on framework upgrades. The policy also restricts styles, images, fonts, connections and forms, forbids framing, base changes, workers and objects, and denies other resource types by default.

The [application gateway](../../infrastructure/nginx/nginx.conf) sets nosniff, no-referrer, frame denial, same-origin opener and resource policies and permission restrictions. Camera, microphone, geolocation, payment, USB and display capture are disabled where supported. Local HSTS remains off. The separate development documentation host does not receive the application policy.

### Browser evidence

Both test scripts start a disposable issuer and TLS gateway. The issuer uses private tmpfs, deletes the root after signing and discards the issuer key after issuing the leaf. Only Nginx gets the leaf key. The test client imports the public root into its own Linux CA bundle and Chromium NSS database, uses Firefox certificate installation policy for temporary profiles and supplies the public root to Node. No host stores are changed. Native Windows trust installation, removal and native browser trust remain untested.

The [Playwright checks](../../frontend/e2e/security.spec.ts) cover four cases in every engine.

- Real page hydration with fresh nonces, no CSP violations on normal loads, no referrer disclosure on the readiness call and headers on HTML, health, API and error responses.
- A controlled HTML fixture retaining real response headers with one authorized probe script. It exercises blocked inline and external scripts, event handlers, string compilation, styles, outbound fetches, forms, frames, images, URL base changes and worker or Trusted Types restrictions. Test-only content stays outside the app.
- A second reachable HTTPS origin that can load a control frame but receives an explicit frame-ancestors refusal from the application. Browser reads of credentialed and opaque cross-origin API responses fail.
- Matched JavaScript and plain-text responses to test MIME enforcement and a cross-origin popup that cannot access its opener.

These tests check the permissions header, not physical device prompts. The existing account tests also verify client navigation without an unexpected document reload. Plain HTTP is limited to the unsupported-context case. The constrained CA proof remains separate.

## Development hot reload

This follow-up to 3.2a.2 uses a separate Compose overlay and Next.js dev target. Both development services require `APP_ENV=development`. The policy also requires Next development mode and the dev target's `FRAPE_HMR=1`. Ordinary setup runs a standalone production build even with the mock OTP provider enabled.

Fast Refresh evaluates modules, injects style elements and assigns development chunk URLs. The dev policy permits `unsafe-eval` for scripts and `unsafe-inline` only for style elements, and omits Trusted Types sink enforcement. Nonces, strict-dynamic, the policy name restriction, blocked script and style attributes and same-origin connections remain in place. Nginx upgrades only the exact `/_next/hmr` path with a matching HTTPS Origin. The default gateway returns 404 there.

The [live edit proof](../../infrastructure/tls/test/hmr.cjs) opens three browsers on HTTPS, edits one temporary source copy, checks for WSS frames, the changed heading and surviving window state, and rejects CSP violations, page errors and cross-origin access. The [production suite](../../frontend/e2e/security.spec.ts) separately checks every current page for forbidden CSP keywords, requires Trusted Types enforcement and checks the gateway denial.

## Security tests (3.2a.3)

Run `.\test.ps1` or `./test.sh` in the repository root. The [account boundary tests](../../frontend/e2e/boundaries.spec.ts) and [policy tests](../../frontend/e2e/security.spec.ts) use the production frontend build, disposable accounts and certificate-verified HTTPS in Chromium, Firefox and WebKit. The separate [trust proof](../../infrastructure/tls/test/proof.sh) uses isolated browser trust stores. No application key material is needed.

| Threat | Evidence required by the tests |
| --- | --- |
| Wrong server identity or expired leaf | The same DNS-only certificate works at localhost and fails at 127.0.0.1. An expired localhost leaf fails. Neither rejected connection may reach HTTP. Existing trust removal and restricted SAN controls still run. |
| Stored markup becomes active | Save markup as a display name, bio and device label. Reload the profile, search from a different account and open the public profile. Require literal text and no injected element or executable link. |
| Script policy bypass or persistent worker | Check the real default Trusted Types policy where supported, including a permitted detached local chunk URL and refused HTML, script text, other URLs and new policies. Require service worker registration on a separate HTTPS control origin, then a policy-specific rejection on the application origin. |
| Credential disclosure or cross-origin rotation | Check the host-only Secure, HttpOnly, Strict refresh cookie, refusal of wrong-origin and missing-CSRF refreshes, successful rotation and logout deletion. Inspect authenticated response caching, nonce freshness, request destinations, current history state, browser console and page errors. Compare secrets in memory and report boolean results. |
| Private data reappears after logout or account switch | Leave a profile, change sessions in another tab, then use Back and Forward. Check the displayed identity and observe the old document at pageshow if restored. Inspect session storage, local storage, IndexedDB, Cache Storage and worker registrations. |
| Storage cannot commit a pending operation | Simulate a quota error on the pending refresh write. Require no API dispatch, no unlocked session and the prior committed coordination state. Existing tests cover unavailable storage, interrupted refresh, concurrent tabs and delayed responses. |
| Request or profile data logged | Store a synthetic canary and check browser diagnostics, request URLs and the gateway, web and API container logs. Require a known API route in the captured logs as a positive control. Never print the collected logs. |

### Storage boundary and open work

An unlocked active session can read its profile and use its in-memory access token. Local storage retains an installation ID and coordination metadata. IndexedDB stores the matching coordination record. Logout removes the refresh cookie but retains the installation ID and a signed-out generation. These records must never contain messaging keys or decrypted history.

- Back and Forward exercise real navigation. Engines choose whether to use BFCache. This does not prove that every native browser restores a frozen document or that a compositor never shows a stale frame. Empty Cache Storage and no registrations apply to fresh test profiles. CSP cannot prevent arbitrary trusted code from calling the Cache API.
- The quota failure is injected. Physical disk exhaustion, browser eviction, hostile extensions, prior worker compromise and device forensics remain outside the tests. The canary covers the observed paths, not external telemetry, backups, crash dumps or future message bodies.
- Native Windows trust installation, removal and browser trust remain untested. Clean-machine host trust, declined prompts, unattended setup, renewal and removal need platform testing across Windows, macOS and Linux. Production TLS redirects, HSTS rollout, WSS, release provenance and dependency review still require deployment evidence.
- The [3.3b experiment](synthetic-storage.md) persists synthetic state only in disposable test profiles. [3.3c](device-identities.md) adds a separate encrypted signing identity to IndexedDB on explicit enrollment. Authentication coordination records remain free of keys. No live messaging state may advance before rollback and writer coordination are addressed.
