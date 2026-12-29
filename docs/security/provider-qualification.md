# 3.3f · Browser MLS provider qualification

29 December 2026 · baseline `25773e5` · **Recommendation for owner decision — neither yet for production.** Retain ts-mls 2.0.1 as the provisional synthetic reference. Seek independent review before adopting it. Keep native OpenMLS 0.10.0 as the independent interoperability peer. Do not adopt the Wasm build under the current browser policy. This internal comparison grants no release approval.

The [criteria and 45-minute time limit](provider-criteria.md) preceded upstream checks and all tests. Checks began at 11:45 UTC with a 12:30 UTC cutoff. The final dependency scan finished at 12:00 UTC, within the limit. [Reproduction instructions](../../experiments/provider-qualification/README.md) use disposable Linux containers and synthetic inputs only. Production messaging stays disabled. No application dependencies, routes, headers, migrations, CI workflow or existing tests changed.

## Scorecard

“Unverified” means evidence is missing or incomplete. A successful native test cannot substitute for an untested Wasm operation.

| Predeclared criterion | ts-mls 2.0.1 | OpenMLS 0.10.0 browser Wasm |
| --- | --- | --- |
| Target support | **Pass** for stated browser suitability and three tested engines. Vendor support commitment and other builds unverified. | **Fail.** Upstream builds the target but explicitly classifies it as unsupported. |
| Independent assurance | **Fail.** Upstream says no formal audit. Complete provider and integration coverage unverified. | **Fail.** Published core assessment excludes providers and client. Exact release and integration coverage unverified. |
| Browser behavior | **Pass** for the synthetic application-policy workload in all three engines, including join, bidirectional delivery, replay rejection, update and post-update delivery. | **Fail in all three.** Compilation blocked before KeyPackage generation. Subsequent browser operations unverified. |
| State and continuity | **Pass for tested synthetic cases** with the existing test witness. Production durability, complete optional MLS states and simultaneous rollback unverified. | **Unverified.** No working browser entry or approved durable store. |
| Browser-to-browser provider interoperability | **Unverified.** Both directions with native Rust passed. | **Unverified.** No browser Wasm peer could execute. |
| Maintenance and response | Recent releases and a published fix observed. **Unverified** patch ownership, response commitment and exercise. | **Fail for this toolchain.** Four RustSec findings in the CLI lock. Browser maintenance commitment, patch ownership and response exercise unverified. |
| Size ≤ 1 MiB gzip | **Pass for measured proxy** at 42,441 bytes. Production size unverified. | **Unverified** for equivalent functionality. KeyPackage-only proxy plus glue measured 241,427 bytes gzip. |
| Warm pair p95 < 100 ms | **Pass** for the isolated desktop workload. | **Unverified.** Compilation denied. No latency or memory comparison possible. |
| Clean Docker builds and tests < 20 minutes per host | **Unverified** across all hosts. Windows Docker subset passed. | **Fail** for the tested Windows Docker browser qualification. Multi-host portability unverified. |

## What ran

The existing [browser MLS matrix](../../frontend/prototype/browser.spec.ts), [coordination cases](../../frontend/e2e/checkpoint.spec.ts) and [security cases](../../frontend/e2e/security.spec.ts) passed **219/219 in 6.8 minutes** with one worker. Each of Chromium, Firefox and WebKit ran 30 MLS, 36 coordination and 7 security cases. No skips, retries or flaky results reported. This was a targeted run, not the full account/backend suite.

- Synthetic tests included vectors, singleton regressions, corrupted state, wrong bindings, quota and interrupted writes. The encrypted restart case closed a persistent browser context, reopened the same profile in a new process, exchanged frames with native OpenMLS, advanced the epoch and checked observed key, nonce and IV uniqueness. Other cases used real page closures, competing tabs and copied profiles. See [storage limitations](synthetic-storage.md) and [checkpoint rules](state-coordination.md).
- Native Rust and browser TypeScript each created a group, exchanged text and binary, added and removed members and rejected replay, tampering, wrong groups and removed-member traffic in both directions. The synthetic adapter uses test authentication. This establishes neither peer identity nor confidentiality against a modified former client.
- The standalone MLS suite uses its own isolated probe policy. The coordination suite uses the application policy on a test document. The new [qualification experiment](../../experiments/provider-qualification/qualification.spec.ts) used the real HTTPS status document with nonce-authorized probes added by the test runner, preserving the response policy. No certificate bypass or script permission was added.

### Separate browser qualification — 3 passed, 3 failed, exit 1

The [TypeScript benchmark](../../experiments/provider-qualification/bench.ts) measured two synthetic members in one page. Cold setup covers client creation, invitation and join after loading the script. After five warm-ups, 30 alternating 128-byte send/receive pairs were timed with the browser clock and checked byte for byte. Timings exclude the comparison, network, persistence and independent identity checks. Median is the lower middle observation, p95 the 29th sorted sample. One run per engine, with other Docker work in progress. Do not generalize to mobile, native installations or throughput under load.

| Linux Playwright engine | TS setup ms | TS median ms | TS p95 ms | Wasm qualification |
| --- | ---: | ---: | ---: | --- |
| Chromium 161.0.8219.4 | 19.8 | 0.4 | 1.0 | CompileError, enforced script-src / wasm-eval event |
| Firefox 162.0.1 | 106 | 4 | 9 | CompileError, enforced script-src / wasm-eval event |
| WebKit 27.2 | 260 | 4 | 5 | Policy-related CompileError. Matching event unverified after a five-second wait. |

The three failures were the `qualification wasm` cases. All fetched the glue and module. Chromium and Firefox failed the required successful-generation assertion. WebKit failed the diagnostic event assertion after the compile rejection. The three TS cases passed. The [current CSP](../../frontend/src/proxy.ts) excludes Wasm evaluation. These results establish an integration blocker, not an MLS protocol defect. The investigation stopped that path at the policy gate. No permissive fallback, substituted target or retry. Consider reopening only after separate support, binding and CSP risk review.

### Build measurements

Host was Windows with Docker Desktop Engine 29.8.0, Compose 5.5.1 and Linux x86-64 containers. Docker supplied Rust 1.100.1, wasm32-unknown-unknown, wasm-bindgen CLI 0.2.130, Node 24, esbuild 0.28.2 and Playwright 1.66.1. No host language toolchain required.

| Payload | Raw bytes | Gzip level 9 bytes |
| --- | ---: | ---: |
| Minified adapter, TS provider and benchmark | 154,289 | 42,441 |
| Optimized OpenMLS KeyPackage Wasm | 860,914 | 239,671 |
| Generated JS glue | 5,950 | 1,756 |

These are unequal workloads. The TS probe exercises a group. The [Rust compile probe](../../experiments/provider-qualification/package.rs) links real key generation and returns only a serialized length. It cannot measure a full messaging build. A Node module check confirmed the export was present. That check did not exercise its browser imports.

Rebuilding the isolated images took 134.9 seconds. Native peer 36.2 s, TS stage 36.6 s, shared browser runner 1.9 s, Wasm with CLI 56.3 s and lab packaging 3.9 s. Provider stages used no build cache on this timed rebuild. Base layers and the shared runner were available locally. The rebuilt probes had identical measured sizes. The six browser cases took 14 seconds on the initial builds. These are separate measurements, not a timed fresh-machine installation. Clean Windows, macOS, native Linux host and ARM64 runs are **unverified**. The previous Linux CI predates this lab.

The TS path uses the existing npm lock and browser bundler. Wasm adds a Rust target download, target-specific dependency selection, a [lock delta](../../experiments/provider-qualification/wasm.lock.patch), a matching CLI build and an extra JS/Wasm loading boundary. Maintain these together. The shared native test peer is required for cross-checking even when TS is selected.

## Release, advisory and assurance evidence

Checked 29 December 2026 before qualification. Both requested pins were the stable registry versions returned. No newer stable release appeared in those checks. Public feeds are moving records. **No matching advisory is evidence only about the published ranges checked, never evidence of safety.**

### ts-mls

- [npm latest](https://registry.npmjs.org/ts-mls/latest) and [v2.0.1](https://github.com/LukaJCB/ts-mls/releases/tag/v2.0.1) agreed. The [versioned README](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/README.md) describes browser use and explicitly reports no formal audit.
- Checked all ten [published advisory records](https://api.github.com/repos/LukaJCB/ts-mls/security-advisories?per_page=100) against 2.0.1. None lists the pin. The [earlier review](ts-mls-review.md) contains the ranges. The [singleton advisory](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-83rg-h447-c4jg) names 2.0.1 as the fix for 2.0.0. The fixed release and public notice appeared on 24 December 2026 UTC. Time from confidential report to fix is **unverified**.
- `npm audit --omit=dev` in the isolated prototype stage reported zero runtime findings. Full npm audits of both the prototype and browser runner also reported zero findings. The [lock](../../frontend/prototype/package-lock.json) includes @hpke/core 1.10.1, @hpke/common 1.13.0, @noble/ciphers 2.5.0 and @noble/hashes 2.5.1. Independent coverage of the exact combination with Web Crypto, IndexedDB, identity checks, memory lifecycle and the final application is **unverified**.

### OpenMLS

- [crates.io](https://crates.io/api/v1/crates/openmls) returned [0.10.0](https://crates.io/crates/openmls/0.10.0), published 22 December 2026. The [GitHub release list](https://github.com/openmls/openmls/releases) still showed 0.9.0 first. The [upstream target matrix](https://github.com/openmls/openmls#unsupported-but-built-on-ci) explicitly excludes support for wasm32-unknown-unknown despite compiling it in CI.
- None of seven [published records](https://api.github.com/repos/openmls/openmls/security-advisories?per_page=100) included 0.10.0. The two most recent notices, [GHSA-94v4-rg25-x625](https://github.com/openmls/openmls/security/advisories/GHSA-94v4-rg25-x625) and [GHSA-p276-g3f3-wwgh](https://github.com/openmls/openmls/security/advisories/GHSA-p276-g3f3-wwgh), identify 0.8.3 and 0.9.2 as fixes. [0.9.2](https://crates.io/crates/openmls/0.9.2) and the notices were published on 22 October 2026. Private response times are **unverified**.
- [SRLabs §3, table 2](https://blog.openmls.tech/SRL-OpenMLS_security_assurance_assessment.pdf) covers core, traits and basic credential. It excludes crypto and storage providers and the client and delivery examples. The [maintainers’ publication](https://blog.phoenixrd.com/openmls-independent-security-audit/) reported seven of eight fixes merged and one low-severity finding pending at publication. Final disposition against this pin, independent reassessment of 0.10.0, OpenMLS RustCrypto 0.7.0, memory storage 0.7.0, durable storage, JS entropy and Wasm bindings are **unverified**.
- cargo-audit 0.23.0 scanned the experiment's Wasm lock against 1,698 RustSec advisories, covering 173 dependencies. No vulnerability finding, one maintenance warning for [proc-macro-error2 2.0.1](https://rustsec.org/advisories/RUSTSEC-2026-0173.html). Reverse dependency inspection for the selected Wasm target found no active path. The js feature adds web-time 1.1.0 (MIT or Apache-2.0) and activates already locked dependencies.
- The separately locked [wasm-bindgen CLI 0.2.130](https://crates.io/crates/wasm-bindgen-cli/0.2.130) uses yanked [serde](https://crates.io/api/v1/crates/serde/1.0.229), [serde_core](https://crates.io/api/v1/crates/serde_core/1.0.229) and [serde_derive](https://crates.io/api/v1/crates/serde_derive/1.0.229) 1.0.229. The provider lock uses 1.0.230. Rust warned about future compatibility of CLI dependencies buf_redux 0.8.4 and multipart 0.18.0. Review the build chain even though the CLI executable is absent from the browser.

**Build tool audit failed.** A separate cargo-audit 0.23.0 check of the CLI's 254-dependency lock exited 1. Repeating with complete diagnostic capture also exited 1. Four vulnerability records and nine warnings were reported. The CLI's Linux normal/build graph includes both flagged versions.

| Build dependency | Findings | Minimum version addressing these records |
| --- | --- | --- |
| serde_json 1.0.154 | [RUSTSEC-2026-0650](https://rustsec.org/advisories/RUSTSEC-2026-0650.html), [0649](https://rustsec.org/advisories/RUSTSEC-2026-0649.html), [0659](https://rustsec.org/advisories/RUSTSEC-2026-0659.html) | 1.0.157 |
| url 2.5.8 | [RUSTSEC-2026-0592](https://rustsec.org/advisories/RUSTSEC-2026-0592.html) | 2.5.9 |

Warnings comprised five unmaintained packages (buf_redux, chrono, multipart, safemem and twoway) and four yanked entries (pin-project-lite and the three Serde packages above). The separate Wasm provider lock contains serde_json 1.0.157 and no url crate. Whether affected code paths run while generating these bindings is **unverified**. Do not attribute these findings to OpenMLS itself or distribute the toolchain as approved. Require a reviewed replacement or patched reproducible toolchain, matching glue versions and a clean reassessment before reconsideration. No dependencies were upgraded to make a check pass.

### Rechecking the scans

Use the [lab tags](../../experiments/provider-qualification/README.md) and disposable containers. The CLI scan is expected to return nonzero for this snapshot. The advisory databases can change. No independent build provenance or complete third-party licensing audit was performed.

```sh
docker run --rm frape-33f-mls npm audit --omit=dev
docker run --rm frape-33f-mls npm audit
docker run --rm frape-33f-browsers npm audit
docker run --rm frape-33f-wasm-web sh -ec 'cargo install cargo-audit --version "=0.23.0" --locked --quiet; cargo audit'
docker build --target cli -t frape-33f-cli -f experiments/provider-qualification/Dockerfile.wasm experiments/provider-qualification
docker run --rm frape-33f-cli sh -ec 'cargo install cargo-audit --version "=0.23.0" --locked --quiet; cargo audit --file /usr/local/cargo/registry/src/*/wasm-bindgen-cli-0.2.130/Cargo.lock'
```

## Decisions and handoff for a future 3.3g

These are requirements to settle in a future review. No authority design or implementation starts here.

- **Online advancement is provisional.** Identify which actions pause while offline, while the witness is unreachable or while another tab holds a transition. Distinguish “waiting for connection”, “delivery unknown” and “rejoin required”. Never present a pending submission as sent, delivered or read. Explain availability and possible permanent loss before opt-in.
- **Likely triggers.** Include a lost authorization reply, page or process exit after authorization, interrupted receive or Commit, quota or eviction, corruption, restored profile, revoked or lost device, database restore, inconsistent witness and disputed group changes. Distinguish transient connectivity loss from missing evidence. Never re-execute ARMED, including for identical inbound bytes.
- **Recovery and rejoin.** Define who may reconcile the exact staged successor or matching receipt, who authorizes permanent retirement and how a fresh authenticated membership is requested and approved. A timeout, new login or server assertion alone cannot make an old parent reusable. Include rejection, offline contacts and no remaining trusted approver.
- **History.** Explain what previously retained local content remains readable, what is lost and how gaps are displayed. A fresh member gets no prior history by default. No secret-state cloning, automatic transfer, escrow or support override.
- **Drafts and unsent messages.** Decide draft retention and expiry, cancellation and user consent. Separate never-dispatched drafts from uncertain delivery. Reconcile existing receipts first. Only identical persisted ciphertext may be redelivered for the same operation when authorized. Never silently regenerate or send an uncertain message after rejoin. Warn about possible duplicates before explicit new submission.
- **Verification policy.** Optional by default with persistent unverified status and explicit key-change warnings. No silent inheritance after replacement or trust loss. Any mode labelled sensitive requires independent verification of the current devices and must block while trust is unresolved. No silent downgrade. This owner decision supersedes any suggestion of mandatory verification for every ordinary conversation.

## Release decision requested

Decide whether to keep the current browser reference for synthetic work and defer selection until the [independent assessment](independent-review-scope.md). Before adoption, name a patch owner, rehearse advisory triage and revocation, address toolchain findings, verify all supported hosts and complete independent review and retesting. Neither the successful TS checks nor the native OpenMLS results authorize live messaging. No external work or spending is authorized.

## Change inventory

- `docs/security/` contains three new documents, `provider-criteria.md`, `provider-qualification.md` and `independent-review-scope.md`. The existing `production-readiness.md` links to the new review.
- `experiments/provider-qualification/` contains only the opt-in lab. Build inputs are `.gitattributes`, `Dockerfile.lab`, `Dockerfile.wasm`, `wasm.lock.patch` and `compose.yaml`. Probes are `bench.ts`, `package.rs` and `qualification.spec.ts`. `README.md` describes reproduction.
- The benchmark and Playwright spec passed strict TypeScript checks. Browser runs and dependency scan outcomes are recorded above. No full application suite, native OS browser matrix or production integration test was run in this checkpoint.
