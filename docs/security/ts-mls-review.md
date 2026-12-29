# 3.3a · ts-mls qualification

See the [3.3e provider comparison](production-readiness.md#implementation-choice) for the updated advisory check and external review requirements.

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

## 3.3b initial serialization finding

Before attempting persistence, an offline Node 24 probe in the prototype build image compared synthetic suite 1 states using `encode(clientStateEncoder, state)`, `decode(clientStateDecoder, bytes)` and strict deep equality. The initial group, add Commit, join, two sends, out-of-order receipt and subsequent receipt of the skipped message matched. The probe continued with the original state at each step. It did not test a resumed conversation.

After the recipient created an update Commit, the live `ratchetTree[2].leaf` had `groupId` and `leafIndex` properties absent from the decoded leaf. Re-encoding the decoded state still produced identical bytes. The [pinned leaf definitions](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/leafNode.ts) distinguish the signing context from the encoded leaf. This is a runtime shape difference. The test did not establish loss of private material or a protocol defect. Independently, clearing the encoded buffer changed the decoded state in the successful comparisons, so buffer ownership and safe disposal also need review.

No storage implementation was enabled. A successful byte comparison alone is insufficient evidence of restoration. Browser restart, message key and nonce continuity, account and device binding, and tamper rejection remain unverified. Same-origin injected script could read plaintext in memory, invoke cryptographic operations using accessible non-exportable keys, or alter or delete stored records. Local encryption alone cannot isolate secrets from a compromised application origin.

## 3.3b investigation decision

The subsequent [encrypted storage experiment](synthetic-storage.md) covers reload, process restart and interrupted writes for synthetic single-writer clients.

**Go for the pinned codec on the tested in-memory paths.** Use its output unchanged. Keep persistence gated on separate approval and tests. Repeat this review on a codec upgrade.

### Why the two properties disappear

[RFC 9420 §7.2](https://www.rfc-editor.org/rfc/rfc9420.html#section-7.2) places the group ID and leaf index in the signature input (`LeafNodeTBS`) for update and commit leaves. The encoded `LeafNode` omits both. [Section 7.3](https://www.rfc-editor.org/rfc/rfc9420.html#section-7.3) requires validation in context. The RFC does not specify the library's private state format.

I traced the references in the installed ts-mls 2.0.1 JavaScript and type declarations. No later protocol operation was found to require either property from a stored leaf.

- [Update path creation](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/updatePath.ts) supplies the group context ID and sender index. In [leafNode.ts](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/leafNode.ts), `signLeafNodeCommit` spreads the signing input into its result. This leaves two extra properties on the live object. The stored leaf type uses `LeafNodeInfoOmitted`, and its encoder and decoder omit that context.
- [Tree validation](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/validation.ts) derives the index from the node position. [Update validation](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/validationTreeContext.ts) uses the sender index. [Structural validation](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/validationStructural.ts) passes that index and `groupContext.groupId` to `verifyLeafNodeSignature`. The library's `toTbs` supplies them to the signature encoder separately. [Tree hashing](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/treeHash.ts) also encodes the index separately from the leaf.

### Memory ownership

[The variable-length decoder](https://github.com/LukaJCB/ts-mls/blob/v2.0.1/src/codec/variableLength.ts) uses `subarray`. A recursive identity check over objects, arrays and Map entries in synthetic create, add, join, send, out-of-order receive and update states found the following byte views sharing the serialized input. No observed view had independent storage.

| Container | Aliased fields when populated |
| --- | --- |
| Client | `signaturePrivateKey`, `confirmationTag`, `privatePath.privateKeys` entries, `treeHashCache` entries |
| Group context | `groupId`, `treeHash`, `confirmedTranscriptHash` |
| Key schedule | `confirmationKey`, `epochAuthenticator`, `exporterSecret`, `externalSecret`, `initSecret`, `membershipKey`, `resumptionPsk`, `senderDataSecret` |
| Ratchet tree | Leaf credential identity, HPKE and signature public keys, signature and parent hash. Parent HPKE public key and parent hash |
| Secret tree | Intermediate nodes, application and handshake secrets, skipped application generation keys and nonces |
| Historical receiver entries | Group context bytes, leaf identity, public keys and signature, application and handshake secrets, `resumptionPsk` and `senderDataSecret` |

Treat any untested optional byte fields as potentially shared too. Give the decoder an exclusive, exact-sized allocation and retain it while any live state references its bytes. Never clear or recycle it just because decoding finished. If the input must be cleared immediately, use `structuredClone(decoded)` without a transfer list, verify independent storage, then clear the input and discard the original decoded graph. A shallow copy still shares bytes. Cloning copies the whole backing store, so avoid pooled buffers. Even a small surviving view can retain the whole allocation across transitions. Disposal in the probe clears tracked buffers only after retiring the client. JavaScript cannot guarantee erasure of every runtime copy.

### Evidence and boundaries

The [browser tests](../../frontend/prototype/browser.spec.ts) run a synthetic ts-mls member at leaf 1 with two OpenMLS peers. The [probe](../../frontend/prototype/roundtrip.ts) checks that both properties disappear, checks backing-store identities and compares re-encoded bytes. It continues with the decoder result directly or an independent clone after zeroing the input. Neither path patches the state.

Each mode resumes immediately after a local update Commit and separately after advancing both ratchets with a skipped message outstanding. The latter accepts the skipped message and rejects an already received frame. Both exchange text and binary messages, issue another update Commit, add a third member (local and peer-issued additions across the two cases), exchange messages with it, remove it and confirm continued delivery only to the remaining peer in this test.

The isolated Linux Playwright run of `mls.spec.ts` passed 45/45, including four restoration cases per engine in Chromium, Firefox and WebKit. No browser restart, durable storage, rollback protection, cross-tab concurrency or exhaustive coverage of optional proposals and extensions was exercised. The replay check alone cannot prove key and nonce uniqueness.
