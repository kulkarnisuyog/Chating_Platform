# 3.3a · ts-mls qualification

Reviewed 25 December 2026. The [browser prototype](browser-prototype.md) pins [ts-mls 2.0.1](https://github.com/LukaJCB/ts-mls/releases/tag/v2.0.1). Its peer requirements also changed the exact direct hash dependency to 2.5.1 and the locked cipher dependency to 2.5.0. All three are MIT licensed. The production frontend still excludes the prototype.

## Advisory review

The [upstream Security tab](https://github.com/LukaJCB/ts-mls/security/advisories) listed ten published notices. The table records upstream severity and affected ranges. Only the first includes 2.0.0. None lists 2.0.1. The prototype lockfile also returned zero findings from npm audit. Repeat both checks on upgrades. The [maintainer's audit disclaimer](https://github.com/LukaJCB/ts-mls#%EF%B8%8F-security-disclaimer) still applies.

| Advisory | Severity | Published affected range | Review |
| --- | --- | --- | --- |
| [GHSA-83rg-h447-c4jg](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-83rg-h447-c4jg) | Low | 2.0.0 | Singleton membership changes can break exclusion. Upgrade to the stated fix, 2.0.1, and require the regressions below. |
| [GHSA-386x-2xph-xr38](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-386x-2xph-xr38) | Medium | ≤1.6.4 | Old epoch retention. Review retention explicitly before storage. |
| [GHSA-pc4r-xr77-xxp5](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-pc4r-xr77-xxp5) | Low | ≤2.0.0-rc.16 | Sender-data validation. Upstream lists rc.17 as patched. |
| [GHSA-27f2-8h9p-hrpr](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-27f2-8h9p-hrpr) | High | ≤1.6.4 | Forward secrecy and skipped-generation state. Keep the old line excluded. |
| [GHSA-hr67-mhgp-5mwr](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-hr67-mhgp-5mwr) | Low | ≤2.0.0-rc.16 | Consistency of received path and tree keys. Keep validation enabled. |
| [GHSA-54c3-pxm4-rw3c](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-54c3-pxm4-rw3c) | Low | ≤1.6.4 | Unmerged-leaf validation. The title also mentions main. Do not infer coverage of every tree shape from the declared range. |
| [GHSA-x6x3-8486-59pm](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-x6x3-8486-59pm) | Medium | <2.0.0 | Join availability and tree bounds. Resource limits still need review for real traffic. |
| [GHSA-36j9-xmwx-fgpm](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-36j9-xmwx-fgpm) | Low | <2.0.0 | Removed-member confidentiality. Keep two-direction exclusion tests. |
| [GHSA-w5j2-8wph-8rgw](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-w5j2-8wph-8rgw) | Low | 1.6.4 and 2.0.0-rc.16 | Commit recreation. Future durable retries must preserve the original submission. |
| [GHSA-gwp3-968w-m7gv](https://github.com/LukaJCB/ts-mls/security/advisories/GHSA-gwp3-968w-m7gv) | High | <1.6.4 | Single-removal path handling. Retain the separate three-member interoperability cases. |

## Browser evidence

Run the [offline browser commands](browser-prototype.md#run-the-experiment) with `-g singleton` appended to the Playwright command. The same [tests](../../frontend/prototype/singleton.ts) ran on both dependency sets before committing the upgraded lockfile. Each cell covers Chromium, Firefox and WebKit.

| Transition | 2.0.0 | 2.0.1 |
| --- | --- | --- |
| Two members, removal leaves the committer alone | 3 failed | 3 passed |
| External Commit replaces the sole member through resynchronization | 3 failed | 3 passed |
| Ordinary external join adds a second member | 3 passed | 3 passed |

The external cases differ in the resulting group size. The ordinary join is a positive control that requires the participants to agree on the next epoch. In the other two cases the departing client must process the actual Commit, report removal, remain at the prior epoch and lack the successor's epoch authenticator. An exception cannot satisfy those assertions.

Both old-version failures occurred at the independent sender-side check for use of fresh path output under [RFC 9420 §12.4.1](https://www.rfc-editor.org/rfc/rfc9420.html#section-12.4.1). The observer forwards provider calls unchanged, using object identity and the public label. It never exports secret bytes. Reassess this implementation-specific check if a provider starts copying buffers. A stale client rejecting a frame by itself would miss the regression.

These are implementation and interoperability checks with ephemeral synthetic clients. They do not prove secrecy against arbitrary modified clients or constitute a security audit. No persistent keys, real device bindings, server changes or chat features are authorized by this checkpoint.

## Independent review scope

Resistance to a modified removed client is **unverified**. Require independent review of post-removal confidentiality for both singleton removal and external resynchronization, including a former member that retains prior state and disregards normal client checks. Review the pinned provider and Frap-E integration together. Keep this open even when the conformance tests pass.

## 3.3b serialization gate — open

Before attempting persistence, an offline Node 24 probe in the prototype build image compared synthetic suite 1 states using `encode(clientStateEncoder, state)`, `decode(clientStateDecoder, bytes)` and strict deep equality. The initial group, add Commit, join, two sends, out-of-order receipt and subsequent receipt of the skipped message matched. The probe continued with the original state at each step. It did not test a resumed conversation.

After the recipient created an update Commit, the live `ratchetTree[2].leaf` had `groupId` and `leafIndex` properties absent from the decoded leaf. Re-encoding the decoded state still produced identical bytes. The [pinned leaf definitions](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/leafNode.ts) distinguish the signing context from the encoded leaf. This is a runtime shape difference. The test did not establish loss of private material or a protocol defect. Independently, clearing the encoded buffer changed the decoded state in the successful comparisons, so buffer ownership and safe disposal also need review.

No storage implementation was enabled. A successful byte comparison alone is insufficient evidence of restoration. Browser restart, message key and nonce continuity, account and device binding, and tamper rejection remain unverified. Same-origin injected script could read plaintext in memory, invoke cryptographic operations using accessible non-exportable keys, or alter or delete stored records. Local encryption alone cannot isolate secrets from a compromised application origin.
