# Frap-E MLS interoperability (3.2b)

This experiment precedes browser hardening. It tests the existing [ts-mls adapter](../../frontend/prototype/adapter.ts) against an independent [OpenMLS peer](../../frontend/prototype/openmls/src/main.rs) using MLS 1.0 suite 1, basic credentials, embedded ratchet trees and synthetic identities.

## Reproduce with Git and Docker

Run the standard test script from the project root. The browser image builds the peer with Cargo in a separate Rust stage. Only the test runner receives the executable. For the isolated matrix alone, these commands work in PowerShell and POSIX shells.

```sh
docker build -f frontend/Dockerfile.browser -t frape-interop-tests frontend
docker run --rm --network none --shm-size 1g -e GIO_USE_NETWORK_MONITOR=base frape-interop-tests ./node_modules/.bin/playwright test mls.spec.ts -g interop
```

Add `--project chromium`, `--project firefox` or `--project webkit` to isolate an engine. Select a single creator with `-g "interop creator OpenMLS"` or `-g "interop creator ts-mls"` in place of `-g interop`. Building needs registry and pinned vector access. No host Rust installation is required.

## What crosses the boundary

Each browser peer runs in its own page. Each Rust peer is a new child process with an in-memory provider. The [test driver](../../frontend/prototype/browser.spec.ts) forwards hex-encoded MLS frames between the two via Playwright and process pipes. Commands select fixed local test payloads. Each recipient compares the recovered bytes locally. Private keys, application plaintext and group state are never exported to the driver. No backend, account data, filesystem storage of keys or persistent browser profile is involved. Process and context teardown bound the lifetime of test state. Complete memory erasure cannot be guaranteed.

## Matrix and results

Each row passed in Chromium, Firefox and WebKit with networking disabled. Both rows are also part of the standard browser suite.

The full local test run under Windows PowerShell 5.1 with Linux containers exited successfully. All 94 backend tests, 6 frontend tests and 105 browser tests passed (35 per engine, 205 total). Type checks passed. The six new browser cases each contain multiple assertions. Native macOS and Linux host setups, ARM execution and remote CI were not exercised for this local checkpoint.

| Group creator A | Initial invitee B | Third member C | Rejection direction |
| --- | --- | --- | --- |
| OpenMLS | ts-mls | ts-mls | OpenMLS to ts-mls |
| ts-mls | OpenMLS | OpenMLS | ts-mls to OpenMLS |

1. A validates B's package and adds B. B joins from the Welcome. Exchange successive Unicode and binary payloads both ways, including zero bytes and non-UTF-8 data.
2. Deliver A's frame to an unrelated active group at the same epoch and sender index. Require rejection, acceptance by B and continuing valid exchange in the other group.
3. Modify the final ciphertext byte and require rejection. Deliver a valid frame once and require rejection of an exact replay. Verify fresh valid exchanges after each rejection. A crash, timeout or generic exception fails the test.
4. B adds C to the two-member group. A processes the Commit and C joins via Welcome. Test both directions between A and C.
5. A removes C at the known third leaf. B applies the Commit. C retains its prior state and receives the new frame without cooperating in removal. Require C to reject that exact frame and B to recover the expected message. Verify replies. This checks exclusion from subsequent messages, not deletion of prior history or a proof of secrecy.

The two implementations alternate initiating and processing changes. The harness serializes commits and expects one successor. It does not test concurrent changes, real account bindings, independent identity verification, long-term storage, other suites, other providers, all RFC features or security against a malicious server. The synthetic ts-mls authentication service remains test-only. Interoperability is not an audit or approval for production encryption.

## Dependency review

- The [manifest](../../frontend/prototype/openmls/Cargo.toml) pins OpenMLS 0.10.0, openmls_basic_credential 0.7.0 and openmls_rust_crypto 0.7.0 (MIT). The [lockfile](../../frontend/prototype/openmls/Cargo.lock) covers 171 registry packages including alternative targets. The browser Dockerfile pins Rust 1.100.1 by image digest and uses `cargo build --locked`. Browser packages remain at the [3.2 pins](browser-prototype.md#dependency-review).
- Reviewed all licence expressions with locked Cargo metadata and the active graph with cargo-deny 0.22.3. MIT or Apache-2.0 is available for 161 entries, with Unicode-3.0 additionally required for unicode-ident. The other ten are five BSD-3-Clause, one ISC and four MPL-2.0 (hpke-rs, hpke-rs-crypto, hpke-rs-rust-crypto and hpke-rs-libcrux). The r-efi LGPL option is an alternative to MIT or Apache-2.0. Retain applicable notices and make MPL-covered source available if redistributing the helper or image. No third-party sources were modified.
- cargo-deny found no advisory errors for the active graph. cargo-audit 0.23.0 checked the entire lock against [RustSec snapshot 6c06395](https://github.com/RustSec/advisory-db/tree/6c06395c4661f1b5e775137d274fe4a5b7bab578). No known vulnerabilities were reported. One maintenance warning remains, [RUSTSEC-2026-0173](https://rustsec.org/advisories/RUSTSEC-2026-0173.html) for proc-macro-error2 2.0.1. There was no fixed upgrade. The path runs through libcrux-intrinsics, its cfg(hax) dependency core-models, hax-lib and hax-lib-macros. Reverse dependency checks found no active path on either x86_64 or aarch64 Linux GNU. Recheck on upgrades and target changes.
- The production frontend excludes the entire prototype directory. A local production build was checked for the peer executable, prototype directory, ts-mls package and probe bundle markers. Backend and gateway builds have separate contexts. No production deployment changes.

Repeat both directions on version changes. If interoperability fails, preserve the failing creator, browser, phase and pinned revisions. Stop before persistence, reproduce with the focused command and investigate without bypassing validation.
