# 3.3f qualification protocol

Recorded before testing on 29 December 2026, baseline `25773e5`. **Time limit of 45 minutes wall time** from starting upstream checks, including builds and experiments. Stop earlier on a definitive incompatibility for that path. At cutoff record remaining checks as **unverified**. Documentation and cleanup may follow. No automatic provider selection or production changes.

Use only isolated synthetic MLS 1.0 suite 1 clients, the locked browser tests and disposable Docker builds. Check registry versions and published upstream advisory ranges first. Do not switch releases, weaken CSP or certificate validation, or introduce production bindings. A blocked Wasm execution under the existing application policy fails the browser gate. Never substitute native results. Record direct evidence separately from historical results.

| Gate | Pass condition for each candidate |
| --- | --- |
| Supported target | Upstream explicitly supports the selected browser or Wasm target. A compile-only CI target fails. Record supported engines separately. |
| Independent assurance | Public or supplied independent assessment mapped to the exact release, crypto, storage, binding and integration with remediation evidence. Explicit exclusion or no audit fails. Unknown details remain unverified. Independent review required before release. |
| Browser behavior | Chromium, Firefox and WebKit each load under the enforced application script policy and complete synthetic join, send, receive, update and rejection tests. Check policy on an actual production-like HTTPS page. |
| State | Complete encrypted round trip after reload and closed-process restart in every engine, continued exchange and Commit, rejection of damaged and misbound state, crash and rollback cases without observed reuse. No reconstruction of missing fields. |
| Interoperability | Both browser implementations create groups in turn, exchange text and binary both ways, process membership changes and reject replay, tampering, wrong groups and removed members both ways. Record partial native-peer coverage separately. |
| Maintenance | Current stable release, release activity within 12 months, public disclosure channel and documented fixes for affected lines, no outstanding applicable published blocker. Require a named patch owner and a demonstrated response plan before adoption. Unknown response times and transitive exposure remain unverified. |
| Size | At most 1 MiB gzip for an optimized browser entry including required glue and runtime, excluding test runners. Record raw bytes. A lab bundle is a proxy only. |
| Performance | For a warmed two-member group, at least 30 sequential send and receive pairs per engine. Nearest-rank p95 below 100 ms per pair with delivery verified. Record cold setup separately. This provisional desktop budget excludes network and durable storage. |
| Build portability | Clean Docker-only build and test in under 20 minutes on each of Windows, macOS and Linux, using pinned tools, locked inputs and no host language toolchains. List architecture, cache and extra setup. Missing hosts or cold timings remain unverified. |

Fail a gate on a demonstrated violation. Missing evidence cannot count as a pass. Record partial measurements even when another gate fails. Recommend neither for production if any required gate fails or remains unverified. No production messaging, state migrations, reviewer contact or 3.3g implementation.
