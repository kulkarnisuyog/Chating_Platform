# Frap-E browser MLS experiment (3.2)

This page describes the original in-memory tests. The same test command now also runs the [3.3b synthetic storage experiment](synthetic-storage.md) in separate browser profiles. Only that experiment uses IndexedDB for MLS state.

The experiment demonstrates a two-way exchange between two synthetic clients in one browser context. There is no messaging endpoint, account binding, relay or persistent chat. Frap-E still supports accounts and sessions only.

## Run the experiment

Use the usual test script or run these commands from the repository root in PowerShell 5.1 or 7, macOS or Linux with Docker in Linux container mode.

```sh
docker build -f frontend/Dockerfile.browser -t frape-mls-tests frontend
docker run --rm --network none --shm-size 1g -e GIO_USE_NETWORK_MONITOR=base frape-mls-tests ./node_modules/.bin/playwright test mls.spec.ts
```

The build needs registry and raw GitHub access on a cold cache. A missing download or digest mismatch fails the build. The tests run offline. Playwright serves an intercepted loopback page and one script with caching disabled. The page blocks network connections via CSP. The WebKit network monitor setting is confined to the test runner.

The [interface](../../frontend/prototype/client.ts) exchanges encoded public packages, invitations and messages. The [adapter](../../frontend/prototype/adapter.ts) owns all client state and uses suite 1 (X25519, AES-128-GCM, SHA-256, Ed25519). There is one group per client and a single writer. The only Commit takes effect locally because there is no competing writer. Distributed ordering remains open.

Each test creates a new browser context. Clients generate keys in memory, clear consumed buffers, wipe private package arrays and release state on disposal. No private state is serialized or sent to Playwright. JavaScript cannot guarantee erasure of all runtime copies. Tests check local and session storage and enumerate IndexedDB databases where supported. Tracing, screenshots and video are disabled.

The normal frontend Docker context excludes the whole prototype. Only [Dockerfile.browser](../../frontend/Dockerfile.browser) builds the isolated package and copies the bundle and test into the Playwright image. The application manifest and lockfile are unchanged.

## Dependency review

[ts-mls](https://github.com/LukaJCB/ts-mls) is pinned to 2.0.1 following the [3.3a advisory review](ts-mls-review.md). The [separate lockfile](../../frontend/prototype/package-lock.json) records registry URLs and SHA-512 integrity values for all 54 resolved packages, including platform alternatives. This updates the candidate snapshot in the 3.1 decision. Upstream still cautions that the library has no formal audit. The prototype uses its unsafe test authentication service. A malicious directory could substitute keys. No human identity or device ownership is verified.

| Packages | Licence | Role |
| --- | --- | --- |
| ts-mls 2.0.1, @hpke/core 1.10.1, @hpke/common 1.13.0 | MIT | MLS and HPKE |
| @noble/ciphers 2.5.0, @noble/hashes 2.5.1 | MIT | Peer dependencies. The browser bundler needs the hash imports even though npm marks that peer optional. |
| esbuild 0.28.2 and platform binaries | MIT | Browser bundling |
| TypeScript 7.1.2 and platform binaries | Apache-2.0 | Build-time type checking |

The lock contains 32 MIT and 22 Apache-2.0 entries. Installation disables lifecycle scripts. npm audit reported zero known vulnerabilities at review time. This does not establish cryptographic safety. Retain applicable copyright, licence and NOTICE files if redistributing tools or bundles. Review again before any production decision.

## Evidence and limits

The [MLS working group fixtures](https://github.com/mlswg/mls-implementations/tree/66e31c515528f7e69c4ad440fcedb733f4b0bf33/test-vectors) supplement [RFC 9420](https://www.rfc-editor.org/rfc/rfc9420.html). The [build step](../../frontend/prototype/vectors.mjs) pins a revision and both file digests. It reads source JSON in memory and emits only selected public wire fields. The private fixture inputs never enter the bundle or a file on disk.

- In each engine, 300 messages rows provide 2,100 frames. Check version, wire format and byte-exact decoding and re-encoding. Independently compare the library's KeyPackageRef with the recipient reference in a suite 1 Welcome fixture.
- Exercise a fresh join, Unicode message and reply. Reject a Welcome addressed to another member, delivery to a different active group, a truncated frame, modified ciphertext and a duplicate. Confirm valid delivery still works after rejection.
- One isolated Docker run measured 12 ms in Chromium, 21 ms in Firefox and 32 ms in WebKit for key creation through reply and disposal. These single observations exclude loading, networking and storage. They are not performance targets.

Coverage in 3.2 was partial. Both clients shared one implementation. The subsequent [3.2b experiment](openmls-interop.md) adds an independent live peer. Full vector coverage, cross-device transport, identity verification, crash recovery and independent security review remain open. A successful exchange cannot justify a product encryption claim.

## 3.2a HTTPS acceptance criteria

The [browser hardening plan and security tests](browser-hardening-plan.md#security-tests-32a3) track the evidence and remaining gaps after 3.2b. The prototype still uses temporary keys only.

1. Automate local HTTPS or publish tested, copyable setup and removal instructions for Windows PowerShell 5.1 and 7, macOS and Linux. Preserve the Git and Docker workflow, existing environment files and volumes. Document any host trust prompts, paths by platform, port conflicts and browser-specific trust stores.
2. Generate a per-developer local CA and a short-lived server certificate with the documented localhost DNS and loopback IP subject alternative names. Keep the CA private key outside the repository, images and containers. Mount only the server certificate and protected server key read-only into Nginx. Trust only the local public CA on the intended machine. Document expiry checks, renewal and removal of that specific trust entry.
3. Align the HTTPS origin and port with allowed hosts, CSRF checks and Secure cookies. Test sign-in and refresh with normal certificate verification, including rejection of untrusted certificates and wrong origins. Require trusted HTTPS without warning bypasses in all three engines. Test from clean clones on each supported platform.
4. Demonstrate the [remaining browser gates](threat-model.md#mandatory-before-33), including enforced CSP, navigation, injection rejection, cache and worker boundaries and the storage lifecycle design. Keep messaging keys ephemeral until this checkpoint passes and 3.3 receives separate approval.
